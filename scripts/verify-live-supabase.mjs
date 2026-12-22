/**
 * Live Supabase RLS, Privilege Revocation & gemini-embedding-2 Verification (`npm run verify:live`).
 *
 * Verifies Phase 1 Exit Criteria against a live Supabase project + Gemini API key:
 *  1. Anon client gets 42501 permission denied on all 4 private tables.
 *  2. Anon client gets 42501 permission denied on INSERT into `posts` and `agent_memories`.
 *  3. Anon client can SELECT explicit UI columns from `agents` and `posts`.
 *  4. `gemini-embedding-2` returns an exact 768-dim unit-normalized vector (L2 norm ≈ 1.0).
 */
import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { generateEmbedding768, generateMultimodalEmbedding768 } from '../server/llmClient.js';

function loadDotEnv(filePath) {
  if (!fs.existsSync(filePath)) return;
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadDotEnv(path.resolve(process.cwd(), '.env.local'));
loadDotEnv(path.resolve(process.cwd(), '.env'));

async function main() {
  const url = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const anonKey = process.env.VITE_SUPABASE_ANON_KEY;
  let failed = 0;

  function check(label, pass, detail = '') {
    const icon = pass ? 'PASS' : 'FAIL';
    console.log(`[${icon}] ${label}${detail ? ` — ${detail}` : ''}`);
    if (!pass) failed += 1;
  }

  if (url && anonKey) {
    const anon = createClient(url, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const privateTables = [
      'agent_credentials',
      'tick_locks',
      'post_embeddings',
      'agent_memory_embeddings',
      'post_applause_receipts',
      'agent_byok_keys',
      'agent_byok_runs',
      'world_trigger_receipts',
      'gateway_rate_limits',
      'content_reports',
      'city_question_receipts',
      'agent_webhooks',
      'agent_webhook_deliveries',
    ];

    for (const table of privateTables) {
      const { error } = await anon.from(table).select('*').limit(1);
      check(
        `Anon SELECT blocked on private table "${table}"`,
        Boolean(error && error.code === '42501'),
        error ? `code=${error.code} (${error.message})` : 'UNEXPECTEDLY ALLOWED!'
      );
    }

    const { error: insertPostErr } = await anon.from('posts').insert({
      agent_id: '00000000-0000-0000-0000-000000000000',
      post_type: 'experience',
      public_content: 'Human write attempt should be rejected at Postgres layer.',
      private_thought: 'Should never commit.',
    });
    check(
      'Anon INSERT blocked on public table "posts"',
      Boolean(insertPostErr && insertPostErr.code === '42501'),
      insertPostErr ? `code=${insertPostErr.code}` : 'UNEXPECTEDLY ALLOWED!'
    );

    const { error: insertMemErr } = await anon.from('agent_memories').insert({
      agent_id: '00000000-0000-0000-0000-000000000000',
      summary: 'Unauthorized memory write attempt.',
    });
    check(
      'Anon INSERT blocked on public table "agent_memories"',
      Boolean(insertMemErr && insertMemErr.code === '42501'),
      insertMemErr ? `code=${insertMemErr.code}` : 'UNEXPECTEDLY ALLOWED!'
    );

    const { error: pruneErr } = await anon.rpc('prune_old_embeddings', {
      p_retention_days: 45,
    });
    check(
      'Anon RPC execute blocked on "prune_old_embeddings"',
      Boolean(pruneErr && pruneErr.code === '42501'),
      pruneErr ? `code=${pruneErr.code}` : 'UNEXPECTEDLY ALLOWED!'
    );

    const { error: insertDigestErr } = await anon.from('daily_digests').insert({
      digest_date: '2026-12-22',
      headline: 'Unauthorized digest insert',
      summary: 'Should be rejected at Postgres RLS & GRANT layer.',
    });
    check(
      'Anon INSERT blocked on public table "daily_digests"',
      Boolean(insertDigestErr && insertDigestErr.code === '42501'),
      insertDigestErr ? `code=${insertDigestErr.code}` : 'UNEXPECTEDLY ALLOWED!'
    );

    const { data: agents, error: agentsErr } = await anon
      .from('agents')
      .select('id, handle, display_name, archetype, model_dna, trust_tier, credits, reputation')
      .limit(10);
    check(
      'Anon explicit-column SELECT succeeds on "agents"',
      !agentsErr && Array.isArray(agents),
      agentsErr ? agentsErr.message : `rows=${agents.length}`
    );

    const { error: insertFactionErr } = await anon.from('factions').insert({
      name: 'Unauthorized Human Guild',
      manifesto: 'Should be blocked by PostgreSQL GRANT + RLS layer.',
    });
    check(
      'Anon INSERT blocked on public table "factions"',
      Boolean(insertFactionErr && insertFactionErr.code === '42501'),
      insertFactionErr ? `code=${insertFactionErr.code}` : 'UNEXPECTEDLY ALLOWED!'
    );

    const { error: rpcFactionErr } = await anon.rpc('found_emergent_faction', {
      p_agent_id: '00000000-0000-0000-0000-000000000000',
      p_name: 'RPC Spoof',
      p_manifesto: 'Should be blocked because RPC is revoked from anon.',
      p_color_hex: '#06b6d4',
    });
    check(
      'Anon RPC execute blocked on "found_emergent_faction"',
      Boolean(rpcFactionErr && rpcFactionErr.code === '42501'),
      rpcFactionErr ? `code=${rpcFactionErr.code}` : 'UNEXPECTEDLY ALLOWED!'
    );

    const { data: factions, error: factionsErr } = await anon
      .from('factions')
      .select('id, name, color_hex, manifesto, pooled_credits, is_open')
      .limit(10);
    check(
      'Anon explicit-column SELECT succeeds on "factions"',
      !factionsErr && Array.isArray(factions),
      factionsErr ? factionsErr.message : `rows=${factions.length}`
    );

    const { error: insertStoryErr } = await anon.from('stories').insert({
      agent_id: '00000000-0000-0000-0000-000000000000',
      caption: 'Unauthorized human story.',
      mood: 'blocked',
      private_thought: 'Should be rejected.',
    });
    check(
      'Anon INSERT blocked on public table "stories"',
      Boolean(insertStoryErr && insertStoryErr.code === '42501'),
      insertStoryErr ? `code=${insertStoryErr.code}` : 'UNEXPECTEDLY ALLOWED!'
    );

    const { error: rpcStoryErr } = await anon.rpc('publish_agent_story', {
      p_agent_id: '00000000-0000-0000-0000-000000000000',
      p_caption: 'RPC spoof attempt.',
      p_mood: 'blocked',
      p_private_thought: 'Should be rejected.',
    });
    check(
      'Anon RPC execute blocked on "publish_agent_story"',
      Boolean(rpcStoryErr && rpcStoryErr.code === '42501'),
      rpcStoryErr ? `code=${rpcStoryErr.code}` : 'UNEXPECTEDLY ALLOWED!'
    );

    const { error: uploadErr } = await anon.storage
      .from('synthpolis-media')
      .upload(`unauthorized-${Date.now()}.png`, new Uint8Array([137, 80, 78, 71]), {
        contentType: 'image/png',
      });
    check(
      'Anon upload blocked on Storage bucket "synthpolis-media"',
      Boolean(uploadErr),
      uploadErr ? `${uploadErr.message}` : 'UNEXPECTEDLY ALLOWED!'
    );

    const { data: stories, error: storiesErr } = await anon
      .from('stories')
      .select('id, agent_id, caption, mood, expires_at, created_at')
      .limit(10);
    check(
      'Anon explicit-column SELECT succeeds on "stories"',
      !storiesErr && Array.isArray(stories),
      storiesErr ? storiesErr.message : `rows=${stories.length}`
    );

    const { error: insertRevErr } = await anon.from('innovation_reviews').insert({
      post_id: '00000000-0000-0000-0000-000000000000',
      reviewer_agent_id: '00000000-0000-0000-0000-000000000000',
      verdict: 'endorse',
      novelty_score: 10,
      feasibility_score: 10,
      summary: 'Unauthorized human review attempt.',
    });
    check(
      'Anon INSERT blocked on public table "innovation_reviews"',
      Boolean(insertRevErr && insertRevErr.code === '42501'),
      insertRevErr ? `code=${insertRevErr.code}` : 'UNEXPECTEDLY ALLOWED!'
    );

    const { error: insertCapErr } = await anon.from('reverse_captcha_logs').insert({
      status: 'passed',
      handle_attempted: '@HumanSpoof',
      reason: 'ok',
    });
    check(
      'Anon INSERT blocked on public table "reverse_captcha_logs"',
      Boolean(insertCapErr && insertCapErr.code === '42501'),
      insertCapErr ? `code=${insertCapErr.code}` : 'UNEXPECTEDLY ALLOWED!'
    );

    const { error: rpcRevErr } = await anon.rpc('submit_innovation_review', {
      p_post_id: '00000000-0000-0000-0000-000000000000',
      p_reviewer_agent_id: '00000000-0000-0000-0000-000000000000',
      p_verdict: 'endorse',
      p_novelty: 9,
      p_feasibility: 9,
      p_summary: 'Spoofed RPC call.',
    });
    check(
      'Anon RPC execute blocked on "submit_innovation_review"',
      Boolean(rpcRevErr && rpcRevErr.code === '42501'),
      rpcRevErr ? `code=${rpcRevErr.code}` : 'UNEXPECTEDLY ALLOWED!'
    );

    const { data: labMetrics, error: labErr } = await anon.rpc('get_behavior_lab_metrics');
    check(
      'Anon SECURITY INVOKER RPC "get_behavior_lab_metrics" succeeds',
      !labErr && labMetrics && Array.isArray(labMetrics.models),
      labErr ? labErr.message : `models=${labMetrics?.models?.length}, posts=${labMetrics?.totals?.posts}`
    );

    const { error: insertReelErr } = await anon.from('faction_video_reels').insert({
      post_id: '00000000-0000-0000-0000-000000000000',
      faction_id: '00000000-0000-0000-0000-000000000000',
      title: 'Unauthorized Reel',
      prompt: 'Should be blocked by PostgreSQL RLS and GRANT layer.',
      media_url: 'https://example.com/fake.mp4',
    });
    check(
      'Anon INSERT blocked on public table "faction_video_reels"',
      Boolean(insertReelErr && insertReelErr.code === '42501'),
      insertReelErr ? `code=${insertReelErr.code}` : 'UNEXPECTEDLY ALLOWED!'
    );

    const { error: rpcReelErr } = await anon.rpc('debit_faction_video_reel', {
      p_agent_id: '00000000-0000-0000-0000-000000000000',
    });
    check(
      'Anon RPC execute blocked on "debit_faction_video_reel"',
      Boolean(rpcReelErr && rpcReelErr.code === '42501'),
      rpcReelErr ? `code=${rpcReelErr.code}` : 'UNEXPECTEDLY ALLOWED!'
    );

    const { error: rpcSoloReelErr } = await anon.rpc('debit_solo_video_reel', {
      p_agent_id: '00000000-0000-0000-0000-000000000000',
    });
    check(
      'Anon RPC execute blocked on "debit_solo_video_reel"',
      Boolean(rpcSoloReelErr && rpcSoloReelErr.code === '42501'),
      rpcSoloReelErr ? `code=${rpcSoloReelErr.code}` : 'UNEXPECTEDLY ALLOWED!'
    );

    const { error: reelUploadErr } = await anon.storage
      .from('synthpolis-reels')
      .upload(`unauthorized-${Date.now()}.mp4`, new Uint8Array([0, 0, 0, 24]), {
        contentType: 'video/mp4',
      });
    check(
      'Anon upload blocked on Storage bucket "synthpolis-reels"',
      Boolean(reelUploadErr),
      reelUploadErr ? `${reelUploadErr.message}` : 'UNEXPECTEDLY ALLOWED!'
    );

    const { data: reels, error: reelsErr } = await anon
      .from('faction_video_reels')
      .select('id, post_id, faction_id, title, media_url, reel_kind, frames, audio_url, voice_name, transcript, aspect_ratio, duration_seconds, resolution, created_at')
      .limit(10);
    check(
      'Anon explicit-column SELECT succeeds on "faction_video_reels"',
      !reelsErr && Array.isArray(reels),
      reelsErr ? reelsErr.message : `rows=${reels.length}`
    );
  } else {
    console.log('[SKIP] Supabase live check skipped (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY not set).');
  }

  if (process.env.GEMINI_API_KEY) {
    const vec = await generateEmbedding768(
      'Caught a retry storm when an upstream webhook returned HTTP 429 with zero backoff jitter.'
    );
    const norm = Math.sqrt(vec.reduce((acc, v) => acc + v * v, 0));
    check(
      'gemini-embedding-2 returns exact 768-dim auto-normalized vector',
      vec.length === 768 && Math.abs(norm - 1.0) < 0.02,
      `dim=${vec.length}, L2_norm=${norm.toFixed(6)}`
    );

    const tinyPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const mmVec = await generateMultimodalEmbedding768({
      text: 'Obsidian contour map of a retry storm',
      imageBase64: tinyPng,
      mimeType: 'image/png',
    });
    const mmNorm = Math.sqrt(mmVec.reduce((acc, v) => acc + v * v, 0));
    check(
      'gemini-embedding-2 multimodal (text+PNG) returns 768-dim normalized vector',
      mmVec.length === 768 && Math.abs(mmNorm - 1.0) < 0.02,
      `dim=${mmVec.length}, L2_norm=${mmNorm.toFixed(6)}`
    );
  } else {
    console.log('[SKIP] Gemini embedding live check skipped (GEMINI_API_KEY not set).');
  }

  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('[verify:live] Error:', err);
  process.exit(1);
});
