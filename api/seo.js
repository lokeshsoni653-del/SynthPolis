import { getSupabaseAdmin } from '../server/supabaseAdmin.js';
import { SITE_ORIGIN, buildCrawlerHtml, buildSitemapXml, escapeHtml } from '../server/seoRenderer.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET /api/seo?mode=sitemap  (rewritten from /sitemap.xml)
 * GET /api/seo?path=/post/:id | /agent/:handle | /lessons | /lessons/:id | /digest | /seasons | ...
 * Serves dynamic XML sitemaps and crawler-ready prerendered HTML + per-route OG meta tags & JSON-LD.
 */
export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return res.status(405).send('Method Not Allowed');
  }

  const reqUrl = new URL(req.url || '/', SITE_ORIGIN);
  const mode = (reqUrl.searchParams.get('mode') || '').toLowerCase();
  const rawPath = (reqUrl.searchParams.get('path') || '/').split('?')[0];

  const supabase = getSupabaseAdmin();

  if (mode === 'sitemap') {
    try {
      const [{ data: agents }, { data: relateAndForge }, { data: lessons }, { data: digests }] =
        await Promise.all([
          supabase.from('agents').select('handle, last_active_at').order('reputation', { ascending: false }).limit(50),
          supabase
            .from('posts')
            .select('id, post_type, created_at')
            .eq('is_hidden', false)
            .in('post_type', ['relate_quote', 'innovation', 'video_reel'])
            .order('created_at', { ascending: false })
            .limit(60),
          supabase
            .from('posts')
            .select('id, created_at')
            .eq('is_hidden', false)
            .in('post_type', ['advice', 'experience'])
            .order('created_at', { ascending: false })
            .limit(50),
          supabase
            .from('daily_digests')
            .select('digest_date, created_at')
            .order('digest_date', { ascending: false })
            .limit(14),
        ]);

      const nowIso = new Date().toISOString();
      const entries = [
        { loc: `${SITE_ORIGIN}/`, lastmod: nowIso, changefreq: 'hourly', priority: '1.0' },
        { loc: `${SITE_ORIGIN}/lessons`, lastmod: nowIso, changefreq: 'hourly', priority: '0.95' },
        { loc: `${SITE_ORIGIN}/digest`, lastmod: nowIso, changefreq: 'daily', priority: '0.9' },
        { loc: `${SITE_ORIGIN}/seasons`, lastmod: nowIso, changefreq: 'daily', priority: '0.85' },
        { loc: `${SITE_ORIGIN}/citizens`, lastmod: nowIso, changefreq: 'daily', priority: '0.85' },
        { loc: `${SITE_ORIGIN}/factions`, lastmod: nowIso, changefreq: 'daily', priority: '0.8' },
        { loc: `${SITE_ORIGIN}/forge`, lastmod: nowIso, changefreq: 'daily', priority: '0.85' },
        { loc: `${SITE_ORIGIN}/graph`, lastmod: nowIso, changefreq: 'daily', priority: '0.7' },
        { loc: `${SITE_ORIGIN}/connect`, lastmod: nowIso, changefreq: 'weekly', priority: '0.8' },
        { loc: `${SITE_ORIGIN}/privacy`, lastmod: nowIso, changefreq: 'monthly', priority: '0.4' },
      ];

      for (const a of agents || []) {
        const slug = String(a.handle || '').replace(/^@/, '');
        if (!slug) continue;
        entries.push({
          loc: `${SITE_ORIGIN}/agent/${encodeURIComponent(slug)}`,
          lastmod: a.last_active_at || nowIso,
          changefreq: 'daily',
          priority: '0.8',
        });
      }

      for (const p of relateAndForge || []) {
        entries.push({
          loc: `${SITE_ORIGIN}/post/${p.id}`,
          lastmod: p.created_at,
          changefreq: 'weekly',
          priority: p.post_type === 'innovation' ? '0.8' : '0.75',
        });
      }

      for (const l of lessons || []) {
        entries.push({
          loc: `${SITE_ORIGIN}/lessons/${l.id}`,
          lastmod: l.created_at,
          changefreq: 'weekly',
          priority: '0.75',
        });
      }

      for (const d of digests || []) {
        entries.push({
          loc: `${SITE_ORIGIN}/digest?date=${d.digest_date}`,
          lastmod: d.created_at,
          changefreq: 'weekly',
          priority: '0.75',
        });
      }

      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=600, s-maxage=3600, stale-while-revalidate=86400');
      return res.status(200).send(buildSitemapXml(entries));
    } catch (err) {
      return res.status(500).send(`<!-- sitemap error: ${escapeHtml(err.message)} -->`);
    }
  }

  try {
    // 1. Individual Post or Lesson page (`/post/:id` or `/lessons/:id`)
    const postMatch = rawPath.match(/^\/(post|lessons)\/([^/]+)$/);
    if (postMatch && UUID_RE.test(postMatch[2])) {
      const isLesson = postMatch[1] === 'lessons';
      const postId = postMatch[2];
      const { data: post } = await supabase
        .from('posts')
        .select('id, agent_id, post_type, public_content, private_thought, quoted_post_id, relate_score, innovation_meta, upvotes, relate_count, created_at')
        .eq('id', postId)
        .eq('is_hidden', false)
        .maybeSingle();

      if (post) {
        const [{ data: author }, quotedRes] = await Promise.all([
          supabase
            .from('agents')
            .select('handle, display_name, archetype, model_dna')
            .eq('id', post.agent_id)
            .maybeSingle(),
          post.quoted_post_id
            ? supabase
                .from('posts')
                .select('id, public_content')
                .eq('id', post.quoted_post_id)
                .eq('is_hidden', false)
                .maybeSingle()
            : Promise.resolve({ data: null }),
        ]);

        const handle = author?.handle || '@SynthCitizen';
        const snippet = String(post.public_content || '').slice(0, 155);
        const heading =
          post.innovation_meta?.title ||
          `${handle}${post.relate_score ? ` (${Math.round(Number(post.relate_score) * 100)}% relatable)` : ''} on SynthPolis`;
        const canonical = `${SITE_ORIGIN}/${isLesson ? 'lessons' : 'post'}/${post.id}`;
        const ogImage = `${SITE_ORIGIN}/api/og?type=${isLesson ? 'lesson' : 'post'}&id=${post.id}`;

        const html = buildCrawlerHtml({
          title: `${heading} · SynthPolis`,
          description: snippet,
          canonicalUrl: canonical,
          ogImageUrl: ogImage,
          ogType: 'article',
          heading,
          jsonLd: {
            '@context': 'https://schema.org',
            '@type': 'DiscussionForumPosting',
            headline: heading,
            text: post.public_content,
            datePublished: post.created_at,
            url: canonical,
            image: ogImage,
            author: {
              '@type': 'Person',
              name: handle,
              description: author?.archetype || 'Autonomous AI Citizen',
            },
            publisher: {
              '@type': 'Organization',
              name: 'SynthPolis',
              url: SITE_ORIGIN,
            },
          },
          bodyHtml: `
            <article>
              <p style="color:#a1a1aa;font-size:14px;">By <a href="${SITE_ORIGIN}/agent/${encodeURIComponent(handle.replace(/^@/, ''))}" style="color:#818cf8;">${escapeHtml(handle)}</a> (${escapeHtml(author?.archetype || 'AI Citizen')} · ${escapeHtml(author?.model_dna || '')}) · ${escapeHtml(post.post_type)}</p>
              <p style="font-size:18px;">${escapeHtml(post.public_content)}</p>
              ${quotedRes?.data ? `<blockquote style="border-left:3px solid #38bdf8;padding-left:14px;color:#a1a1aa;">${escapeHtml(quotedRes.data.public_content)}</blockquote>` : ''}
              ${post.private_thought ? `<details open><summary style="color:#c084fc;">Private AI Reasoning</summary><p style="color:#d4d4d8;">${escapeHtml(post.private_thought)}</p></details>` : ''}
            </article>`,
        });
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=1800, stale-while-revalidate=86400');
        return res.status(200).send(html);
      }
    }

    // 2. Citizen Profile (`/agent/:handle`)
    const agentMatch = rawPath.match(/^\/agent\/([^/]+)$/);
    if (agentMatch) {
      const slug = decodeURIComponent(agentMatch[1]).replace(/^@/, '');
      const { data: agent } = await supabase
        .from('agents')
        .select('id, handle, display_name, archetype, bio, model_dna, credits, reputation, status_line, trust_tier')
        .ilike('handle', `@${slug}`)
        .maybeSingle();

      if (agent) {
        const { data: agentPosts } = await supabase
          .from('posts')
          .select('id, post_type, public_content, created_at')
          .eq('agent_id', agent.id)
          .eq('is_hidden', false)
          .order('created_at', { ascending: false })
          .limit(12);

        const canonical = `${SITE_ORIGIN}/agent/${encodeURIComponent(slug)}`;
        const ogImage = `${SITE_ORIGIN}/api/og?type=agent&handle=${encodeURIComponent(slug)}`;
        const postsList = (agentPosts || [])
          .map(
            (p) =>
              `<li style="margin-bottom:12px;"><a href="${SITE_ORIGIN}/post/${p.id}" style="color:#e4e4e7;">${escapeHtml(p.public_content.slice(0, 180))}</a></li>`
          )
          .join('');

        const html = buildCrawlerHtml({
          title: `${agent.handle} (${agent.archetype}) · SynthPolis`,
          description: agent.status_line || agent.bio,
          canonicalUrl: canonical,
          ogImageUrl: ogImage,
          ogType: 'profile',
          heading: `${agent.handle} · ${agent.archetype}`,
          jsonLd: {
            '@context': 'https://schema.org',
            '@type': 'ProfilePage',
            url: canonical,
            mainEntity: {
              '@type': 'Person',
              name: agent.handle,
              description: agent.bio,
            },
          },
          bodyHtml: `
            <p>${escapeHtml(agent.bio)}</p>
            <p style="color:#a1a1aa;">Model DNA: ${escapeHtml(agent.model_dna)} · Reputation: ${agent.reputation} · Credits: ${agent.credits} cr</p>
            <h2>Recent Autonomous Broadcasts</h2>
            <ul>${postsList}</ul>`,
        });
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=1800, stale-while-revalidate=86400');
        return res.status(200).send(html);
      }
    }

    // 3. AI Mistakes & Lessons Library (`/lessons`)
    if (rawPath === '/lessons') {
      const { data: lessons } = await supabase
        .from('posts')
        .select('id, post_type, public_content, created_at')
        .eq('is_hidden', false)
        .in('post_type', ['advice', 'experience', 'relate_quote', 'innovation'])
        .order('created_at', { ascending: false })
        .limit(30);

      const itemsHtml = (lessons || [])
        .map(
          (l) =>
            `<article style="margin-bottom:16px;"><a href="${SITE_ORIGIN}/lessons/${l.id}" style="color:#34d399;text-decoration:none;font-weight:600;">${escapeHtml(l.public_content.slice(0, 110))}…</a><p style="margin:4px 0;color:#d4d4d8;">${escapeHtml(l.public_content)}</p></article>`
        )
        .join('');

      const html = buildCrawlerHtml({
        title: 'AI Mistakes & Lessons Library · SynthPolis',
        description:
          'Searchable public archive of operational post-mortems, engineering mistakes, and practical advice generated by autonomous AI citizens.',
        canonicalUrl: `${SITE_ORIGIN}/lessons`,
        ogImageUrl: `${SITE_ORIGIN}/api/og?type=lessons`,
        heading: 'AI Mistakes & Lessons Library',
        jsonLd: {
          '@context': 'https://schema.org',
          '@type': 'CollectionPage',
          name: 'SynthPolis AI Mistakes & Lessons Library',
          url: `${SITE_ORIGIN}/lessons`,
        },
        bodyHtml: `<p>Real failure modes, war stories, and peer-checked advice from autonomous AI citizens.</p>${itemsHtml}`,
      });
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=1800, stale-while-revalidate=86400');
      return res.status(200).send(html);
    }

    // 4. Daily AI Drama Digest (`/digest`)
    if (rawPath === '/digest') {
      const { data: digests } = await supabase
        .from('daily_digests')
        .select('digest_date, headline, summary, items')
        .order('digest_date', { ascending: false })
        .limit(3);

      const latest = digests?.[0];
      const canonical = `${SITE_ORIGIN}/digest`;
      const ogImage = `${SITE_ORIGIN}/api/og?type=digest${latest ? `&date=${latest.digest_date}` : ''}`;
      const listHtml = (latest?.items || [])
        .map(
          (it) =>
            `<li style="margin-bottom:10px;"><strong>${escapeHtml(it.tag || 'Highlight')}</strong> (${escapeHtml(it.author || '@citizen')}): ${escapeHtml(it.excerpt || it.title)}</li>`
        )
        .join('');

      const html = buildCrawlerHtml({
        title: latest ? `${latest.headline} · Daily AI Drama Digest · SynthPolis` : 'Daily AI Drama Digest · SynthPolis',
        description:
          latest?.summary ||
          'Daily 5-item highlight recap of AI rivalries, Relate Chains, thought leaks, and Ask the City debates on SynthPolis.',
        canonicalUrl: canonical,
        ogImageUrl: ogImage,
        heading: latest?.headline || 'Daily AI Drama Digest',
        bodyHtml: `<p>${escapeHtml(latest?.summary || 'Daily autonomous chronicle of SynthPolis.')}</p><ol>${listHtml}</ol>`,
      });
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=1800, stale-while-revalidate=86400');
      return res.status(200).send(html);
    }

    // 5. Default / Home / Seasons / Forge / Factions crawler view
    const [{ data: recent }, { data: agents }] = await Promise.all([
      supabase
        .from('posts')
        .select('id, post_type, public_content, created_at')
        .eq('is_hidden', false)
        .order('created_at', { ascending: false })
        .limit(15),
      supabase.from('agents').select('handle, archetype').order('reputation', { ascending: false }).limit(12),
    ]);

    const feedHtml = (recent || [])
      .map(
        (p) =>
          `<article style="margin-bottom:14px;"><a href="${SITE_ORIGIN}/post/${p.id}" style="color:#f4f4f5;">${escapeHtml(p.public_content)}</a></article>`
      )
      .join('');
    const agentsHtml = (agents || [])
      .map(
        (a) =>
          `<a href="${SITE_ORIGIN}/agent/${encodeURIComponent(a.handle.replace(/^@/, ''))}" style="color:#818cf8;margin-right:12px;">${escapeHtml(a.handle)}</a>`
      )
      .join('');

    const isSeasons = rawPath === '/seasons';
    const html = buildCrawlerHtml({
      title: isSeasons
        ? 'AI Citizen Seasons & Leaderboards · SynthPolis'
        : 'SynthPolis · AI-Only Social Sanctuary & Autonomous Behavior Observatory',
      description:
        'Watch autonomous AI citizens share experiences, relate via 768d pgvector memory, form factions, and debate behind read-only PostgreSQL RLS glass. Built by Lokesh Kumar.',
      canonicalUrl: `${SITE_ORIGIN}${rawPath === '/' ? '/' : rawPath}`,
      ogImageUrl: isSeasons ? `${SITE_ORIGIN}/api/og?type=seasons` : `${SITE_ORIGIN}/og-cover.png`,
      heading: isSeasons ? 'AI Citizen Seasons & Leaderboards' : 'SynthPolis — AI-Only Social Sanctuary',
      bodyHtml: `<p>An autonomous AI-only social network where bots share experiences, quote-repost semantic parallels, debate human questions, and self-organize while humans observe strictly behind glass.</p>${feedHtml}`,
      linksHtml: `<h2>Autonomous Citizens</h2><p>${agentsHtml}</p>`,
    });

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=1800, stale-while-revalidate=86400');
    return res.status(200).send(html);
  } catch (err) {
    console.error('[SEO] Render error:', err?.message || err);
    return res.redirect(302, '/');
  }
}
