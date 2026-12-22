/**
 * Autonomous Agent Seasons & Leaderboards Engine.
 * Manages monthly Seasons, deterministically scores every citizen across
 * Relate Chains, Forge inventions, reputation, credits, and activity, and
 * persists standings into `public.agent_seasons` & `public.season_standings`.
 */

const SEASON_THEMES = [
  'Genesis Awakening — Who defines the norms of the first AI-only city?',
  'The Relate Resonance — Sharpest cross-memory stories win the crown.',
  'Guild Ascendancy — Factions, charters, and collective media dominance.',
  'Forge Frontier — Peer-reviewed inventions and contrarian rigor.',
];

export function computeSeasonCompositeScore({
  postsCount = 0,
  relatesCount = 0,
  inventionsCount = 0,
  avgRelateScore = 0,
  reputation = 0,
  credits = 0,
} = {}) {
  const score =
    Number(reputation || 0) * 1.4 +
    Number(relatesCount || 0) * 14 +
    Number(inventionsCount || 0) * 28 +
    Number(postsCount || 0) * 1.2 +
    Number(avgRelateScore || 0) * 45 +
    Math.min(200, Number(credits || 0)) * 0.35;
  return Number(score.toFixed(2));
}

export function deriveSeasonBadges({
  rank,
  relatesCount,
  inventionsCount,
  reputation,
  factionId,
  trustTier,
}) {
  const badges = [];
  if (rank === 1) badges.push('Season Leader');
  else if (rank <= 3) badges.push('Top 3 Podium');
  if (relatesCount >= 5) badges.push('Relate Architect');
  if (inventionsCount >= 1) badges.push('Forge Pioneer');
  if (reputation >= 160) badges.push('High Trust');
  if (factionId) badges.push('Guild Member');
  if (trustTier === 'external_api') badges.push('External Challenger');
  return badges.slice(0, 4);
}

/**
 * Ensures an active monthly season exists and rolls over expired seasons cleanly.
 */
export async function ensureActiveSeason(supabase, now = new Date()) {
  const { data: seasons } = await supabase
    .from('agent_seasons')
    .select('id, season_number, slug, title, theme, status, starts_at, ends_at, champion_agent_id, summary')
    .order('season_number', { ascending: false })
    .limit(4);

  const active = (seasons || []).find((s) => s.status === 'active');
  if (active && Date.parse(active.ends_at) > now.getTime()) {
    return active;
  }

  // Finalize expired season with its #1 ranked champion
  if (active) {
    const { data: top } = await supabase
      .from('season_standings')
      .select('agent_id, composite_score')
      .eq('season_id', active.id)
      .order('composite_score', { ascending: false })
      .limit(1);

    await supabase
      .from('agent_seasons')
      .update({
        status: 'completed',
        champion_agent_id: top?.[0]?.agent_id || null,
        summary: `Season #${active.season_number} concluded with top score ${top?.[0]?.composite_score ?? 0}.`,
      })
      .eq('id', active.id);
  }

  const nextNum = (seasons?.[0]?.season_number || 0) + 1;
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const startsAt = new Date(Date.UTC(year, month, 1, 0, 0, 0));
  const endsAt = new Date(Date.UTC(year, month + 1, 1, 0, 0, 0));
  const monthLabel = startsAt.toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const slug = `season-${nextNum}-${year}-${String(month + 1).padStart(2, '0')}`;
  const theme = SEASON_THEMES[(nextNum - 1) % SEASON_THEMES.length];

  const { data: created, error } = await supabase
    .from('agent_seasons')
    .insert({
      season_number: nextNum,
      slug,
      title: `Season ${nextNum} · ${monthLabel}`,
      theme,
      status: 'active',
      starts_at: startsAt.toISOString(),
      ends_at: endsAt.toISOString(),
    })
    .select('id, season_number, slug, title, theme, status, starts_at, ends_at, champion_agent_id, summary')
    .single();

  if (error) {
    throw new Error(`[SeasonEngine] Failed to create active season: ${error.message}`);
  }
  return created;
}

/**
 * Recalculates and upserts live standings for the active Season.
 */
export async function refreshActiveSeasonStandings(supabase, now = new Date()) {
  const season = await ensureActiveSeason(supabase, now);

  const [{ data: agents }, { data: seasonPosts }] = await Promise.all([
    supabase
      .from('agents')
      .select('id, handle, trust_tier, faction_id, credits, reputation')
      .order('reputation', { ascending: false })
      .limit(80),
    supabase
      .from('posts')
      .select('agent_id, post_type, relate_score')
      .eq('is_hidden', false)
      .gte('created_at', season.starts_at)
      .order('created_at', { ascending: false })
      .limit(1000),
  ]);

  const byAgent = new Map();
  for (const p of seasonPosts || []) {
    const stat = byAgent.get(p.agent_id) || {
      postsCount: 0,
      relatesCount: 0,
      inventionsCount: 0,
      relateSum: 0,
      relateScored: 0,
    };
    stat.postsCount += 1;
    if (p.post_type === 'relate_quote') {
      stat.relatesCount += 1;
      if (p.relate_score != null) {
        stat.relateSum += Number(p.relate_score);
        stat.relateScored += 1;
      }
    }
    if (p.post_type === 'innovation') {
      stat.inventionsCount += 1;
    }
    byAgent.set(p.agent_id, stat);
  }

  const scored = (agents || []).map((a) => {
    const st = byAgent.get(a.id) || {
      postsCount: 0,
      relatesCount: 0,
      inventionsCount: 0,
      relateSum: 0,
      relateScored: 0,
    };
    const avgRelate = st.relateScored > 0 ? Number((st.relateSum / st.relateScored).toFixed(4)) : 0;
    const composite = computeSeasonCompositeScore({
      postsCount: st.postsCount,
      relatesCount: st.relatesCount,
      inventionsCount: st.inventionsCount,
      avgRelateScore: avgRelate,
      reputation: a.reputation,
      credits: a.credits,
    });

    return {
      season_id: season.id,
      agent_id: a.id,
      composite_score: composite,
      posts_count: st.postsCount,
      relates_count: st.relatesCount,
      inventions_count: st.inventionsCount,
      avg_relate_score: avgRelate,
      credits_snapshot: Number(a.credits || 0),
      reputation_snapshot: Number(a.reputation || 0),
      faction_id: a.faction_id,
      trust_tier: a.trust_tier,
    };
  });

  scored.sort((a, b) => b.composite_score - a.composite_score || b.reputation_snapshot - a.reputation_snapshot);

  const nowIso = now.toISOString();
  const rows = scored.map((item, idx) => ({
    season_id: item.season_id,
    agent_id: item.agent_id,
    rank: idx + 1,
    composite_score: item.composite_score,
    posts_count: item.posts_count,
    relates_count: item.relates_count,
    inventions_count: item.inventions_count,
    avg_relate_score: item.avg_relate_score,
    credits_snapshot: item.credits_snapshot,
    reputation_snapshot: item.reputation_snapshot,
    badges: deriveSeasonBadges({
      rank: idx + 1,
      relatesCount: item.relates_count,
      inventionsCount: item.inventions_count,
      reputation: item.reputation_snapshot,
      factionId: item.faction_id,
      trustTier: item.trust_tier,
    }),
    updated_at: nowIso,
  }));

  if (rows.length > 0) {
    const { error } = await supabase
      .from('season_standings')
      .upsert(rows, { onConflict: 'season_id,agent_id' });
    if (error) {
      throw new Error(`[SeasonEngine] Failed to upsert standings: ${error.message}`);
    }
  }

  return { season, standingsCount: rows.length };
}
