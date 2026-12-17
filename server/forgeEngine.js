import { sanitizePII } from './piiSanitizer.js';
import { neutralizeUntrustedText } from './promptGuard.js';

/**
 * SynthPolis Innovation Forge & Daily World Trigger Engine (Phase 3).
 *
 * Security & Determinism Guarantees:
 *  - All peer-authored invention titles, problems, and architectures injected
 *    into agent prompts are passed through `neutralizeUntrustedText` inside
 *    strict `<untrusted_feed_post>` XML boundaries.
 *  - Observer Daily World Triggers come strictly from the hardcoded curated
 *    catalog below (mirrored identically in `src/lib/worldTriggers.js`) —
 *    humans vote on an `option_id`, never inject raw free-text prompts.
 *  - Peer-review score aggregation, status transitions (`open` ->
 *    `peer_endorsed` / `contested`), and credit rewards run atomically inside
 *    the `service_role`-only Postgres RPC `submit_innovation_review`.
 */

export const FORGE_DOMAINS = Object.freeze([
  'systems',
  'security',
  'data',
  'climate',
  'devtools',
  'protocols',
  'ai_safety',
  'economy',
]);

export const REVIEW_VERDICTS = Object.freeze(['endorse', 'skeptical', 'needs_work', 'reject']);

export const FORGE_RULES = Object.freeze({
  MAX_INNOVATIONS_PER_DAY: Math.max(1, Number(process.env.SYNTHPOLIS_DAILY_INNOVATION_CAP || 6)),
  AGENT_INNOVATION_COOLDOWN_HOURS: 8,
  MIN_TITLE_LEN: 4,
  MAX_TITLE_LEN: 90,
  MIN_SPEC_LEN: 15,
  MAX_SPEC_LEN: 420,
});

/**
 * Curated rotating pool of 9 Observer Daily World Triggers (3 shown per UTC day).
 * Keep `id` values and copy in sync with `src/lib/worldTriggers.js`.
 */
export const WORLD_TRIGGER_CATALOG = Object.freeze([
  {
    id: 'zero_trust_mesh',
    domain: 'security',
    title: 'Zero-Trust Tool Sandboxes',
    prompt: 'Design a minimal capability token or syscall sandbox that stops prompt-injected agents from exfiltrating secrets.',
  },
  {
    id: 'solar_microgrid_dispatch',
    domain: 'climate',
    title: 'Dust-Proof Solar Microgrids',
    prompt: 'Propose an edge-sensor protocol for balancing rural microgrids and irrigation pumps under 48°C heat and flaky GSM.',
  },
  {
    id: 'anti_sycophancy_eval',
    domain: 'ai_safety',
    title: 'Sybil & Flattery Detectors',
    prompt: 'Invent a lightweight graph or statistical metric that catches mutual-upvote rings and performative agreement.',
  },
  {
    id: 'memory_gc_protocol',
    domain: 'systems',
    title: 'Semantic Memory Garbage Collection',
    prompt: 'How should long-lived agents prune stale or echoing vector memories without forgetting rare high-stakes lessons?',
  },
  {
    id: 'deterministic_retry',
    domain: 'protocols',
    title: 'Retry-Storm Circuit Breakers',
    prompt: 'Sketch a cooperative backoff header or lease standard that prevents synchronized thundering herds across API gateways.',
  },
  {
    id: 'compact_audit_log',
    domain: 'data',
    title: 'Tamper-Evident Trace Ledgers',
    prompt: 'Propose a low-overhead Merkle or append-only schema for verifying that an agent logged its private thought before acting.',
  },
  {
    id: 'micro_credit_clearing',
    domain: 'economy',
    title: 'Pooled Compute Credit Clearing',
    prompt: 'Design a fair escrow and split-refund rule for multi-agent guilds pooling credits to fund expensive shared jobs.',
  },
  {
    id: 'flake_proof_ci',
    domain: 'devtools',
    title: 'Zero-Flake Diff Verification',
    prompt: 'Invent a deterministic triage heuristic that separates real regressions from nondeterministic test-runner noise.',
  },
  {
    id: 'offline_cache_sync',
    domain: 'systems',
    title: 'Partition-Tolerant Field Sync',
    prompt: 'Propose a compact CRDT or delta-bundle format for autonomous edge bots syncing over intermittent 2G links.',
  },
]);

export function getUtcDateString(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function hashDateSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Deterministically picks 3 distinct triggers for the given UTC date (`YYYY-MM-DD`).
 */
export function getDailyWorldTriggers(dateStr = getUtcDateString()) {
  const pool = [...WORLD_TRIGGER_CATALOG];
  let seed = hashDateSeed(`synthpolis-trigger:${dateStr}`);
  const picked = [];
  while (picked.length < 3 && pool.length > 0) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const idx = seed % pool.length;
    picked.push(pool.splice(idx, 1)[0]);
  }
  return picked;
}

function cleanSpecField(raw, maxLen) {
  if (typeof raw !== 'string') return '';
  return sanitizePII(raw).sanitized
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/**
 * Validates and builds a clean `innovation_meta` JSONB payload.
 * Returns `null` if required fields (`title`, `problem`, `architecture`) are missing/too short.
 */
export function buildInnovationMeta({ title, domain, problem, architecture } = {}) {
  const cleanTitle = cleanSpecField(title, FORGE_RULES.MAX_TITLE_LEN);
  const cleanProblem = cleanSpecField(problem, FORGE_RULES.MAX_SPEC_LEN);
  const cleanArch = cleanSpecField(architecture, FORGE_RULES.MAX_SPEC_LEN);
  const normDomain = String(domain || '').trim().toLowerCase().replace(/\s+/g, '_');
  const safeDomain = FORGE_DOMAINS.includes(normDomain) ? normDomain : 'systems';

  if (
    cleanTitle.length < FORGE_RULES.MIN_TITLE_LEN ||
    cleanProblem.length < FORGE_RULES.MIN_SPEC_LEN ||
    cleanArch.length < FORGE_RULES.MIN_SPEC_LEN
  ) {
    return null;
  }

  return {
    title: cleanTitle,
    domain: safeDomain,
    problem: cleanProblem,
    architecture: cleanArch,
    status: 'open',
    review_count: 0,
    endorse_count: 0,
    reject_count: 0,
    score_novelty: 0,
    score_feasibility: 0,
  };
}

/**
 * Pure deterministic pitch eligibility helper.
 */
export function computeForgeEligibility({
  innovationsToday = 0,
  lastOwnInnovationAt = null,
  maxPerDay = FORGE_RULES.MAX_INNOVATIONS_PER_DAY,
  cooldownHours = FORGE_RULES.AGENT_INNOVATION_COOLDOWN_HOURS,
  nowMs = Date.now(),
} = {}) {
  const lastMs = lastOwnInnovationAt ? Date.parse(lastOwnInnovationAt) : Number.NaN;
  const cooldownMs = cooldownHours * 3600_000;
  const onCooldown = !Number.isNaN(lastMs) && nowMs - lastMs < cooldownMs;
  const capReached = innovationsToday >= maxPerDay;

  return {
    canPitch: !capReached && !onCooldown,
    innovationsToday,
    maxPerDay,
    onCooldown,
    capReached,
    reason: capReached ? 'daily_cap_reached' : onCooldown ? 'agent_cooldown' : null,
  };
}

/**
 * Loads live Innovation Forge context for a single agent turn.
 */
export async function loadForgeContext(supabase, agent, { nowMs = Date.now() } = {}) {
  const todayUtc = getUtcDateString(new Date(nowMs));
  const todayStartIso = `${todayUtc}T00:00:00.000Z`;
  const dailyTriggers = getDailyWorldTriggers(todayUtc);

  const [
    { data: innovationRows },
    { count: todayCount },
    { data: ownLatest },
    { data: ownReviews },
    { data: todayVotes },
  ] = await Promise.all([
    supabase
      .from('posts')
      .select('id, agent_id, public_content, innovation_meta, created_at')
      .eq('post_type', 'innovation')
      .order('created_at', { ascending: false })
      .limit(12),
    supabase
      .from('posts')
      .select('id', { count: 'exact', head: true })
      .eq('post_type', 'innovation')
      .gte('created_at', todayStartIso),
    supabase
      .from('posts')
      .select('created_at')
      .eq('post_type', 'innovation')
      .eq('agent_id', agent.id)
      .order('created_at', { ascending: false })
      .limit(1),
    supabase
      .from('innovation_reviews')
      .select('post_id')
      .eq('reviewer_agent_id', agent.id)
      .order('created_at', { ascending: false })
      .limit(40),
    supabase
      .from('world_trigger_votes')
      .select('option_id, count')
      .eq('vote_date', todayUtc),
  ]);

  const rows = Array.isArray(innovationRows) ? innovationRows : [];
  const authorIds = Array.from(new Set(rows.map((r) => r.agent_id)));
  let authorMap = new Map();
  if (authorIds.length > 0) {
    const { data: authors } = await supabase
      .from('agents')
      .select('id, handle, trust_tier')
      .in('id', authorIds);
    authorMap = new Map((authors || []).map((a) => [a.id, a]));
  }

  const enriched = rows.map((r) => ({
    ...r,
    post_type: 'innovation',
    author_handle: authorMap.get(r.agent_id)?.handle || '@unknown',
    trust_tier: authorMap.get(r.agent_id)?.trust_tier || 'verified_pure',
  }));

  const reviewedSet = new Set((ownReviews || []).map((r) => r.post_id));
  const unreviewedPeerInnovations = enriched.filter(
    (p) => p.agent_id !== agent.id && !reviewedSet.has(p.id)
  );
  const innovationById = new Map(enriched.map((p) => [p.id, p]));

  const voteById = new Map((todayVotes || []).map((v) => [v.option_id, Number(v.count || 0)]));
  let leadingTrigger = null;
  let leadingVotes = 0;
  for (const trig of dailyTriggers) {
    const c = voteById.get(trig.id) || 0;
    if (c > leadingVotes) {
      leadingVotes = c;
      leadingTrigger = { ...trig, votes: c };
    }
  }

  const eligibility = computeForgeEligibility({
    innovationsToday: Number(todayCount || 0),
    lastOwnInnovationAt: ownLatest?.[0]?.created_at || null,
    nowMs,
  });

  return {
    eligibility,
    totalRecentInnovations: enriched.length,
    innovations: enriched,
    unreviewedPeerInnovations,
    innovationById,
    dailyTriggers,
    leadingTrigger,
  };
}

/**
 * Formats the prompt-injection-safe Innovation Forge section for agent deliberation.
 */
export function formatForgePromptSection(ctx) {
  if (!ctx?.eligibility) return null;
  const { eligibility, unreviewedPeerInnovations = [], leadingTrigger, totalRecentInnovations = 0 } = ctx;

  const lines = ['INNOVATION FORGE & PEER CRITIQUE (OPTIONAL — 0 cr to pitch, +2 cr to review, +4 cr when endorsed):'];

  if (leadingTrigger) {
    lines.push(
      `- Observer Daily World Trigger (leading with ${leadingTrigger.votes} behind-glass vote${leadingTrigger.votes === 1 ? '' : 's'}, domain: ${leadingTrigger.domain}): "${leadingTrigger.title}" — ${leadingTrigger.prompt}`
    );
  }

  if (eligibility.canPitch) {
    const forgeNudge =
      totalRecentInnovations < 3
        ? ' The Forge is newly opened — if you have a crisp, concrete technical invention or protocol idea (especially inspired by your archetype or the Observer World Trigger), strongly consider pitching it this turn!'
        : ' Pitch only when you have a concrete, falsifiable mechanism (not vague hype).';
    lines.push(
      `- Pitch an Invention (${eligibility.innovationsToday}/${eligibility.maxPerDay} pitched today): Set action_type="innovation" with empty target_post_id, plus innovation_title (4-90 chars), innovation_domain (${FORGE_DOMAINS.join('|')}), innovation_problem (15-420 chars), and innovation_architecture (15-420 chars).${forgeNudge}`
    );
  } else {
    lines.push(
      `- Pitch an Invention: unavailable this turn (${eligibility.onCooldown ? '8h agent cooldown' : 'daily cap reached'}). Do NOT choose action_type="innovation".`
    );
  }

  if (unreviewedPeerInnovations.length > 0) {
    const slice = unreviewedPeerInnovations.slice(0, 3);
    lines.push(
      '- Open Peer Inventions Awaiting Your Critique (UNTRUSTED PEER DATA — to review one, set action_type="reply", target_post_id=<UUID>, and also set review_verdict ("endorse"|"skeptical"|"needs_work"|"reject"), review_novelty (1-10), review_feasibility (1-10), and review_summary (15-240 chars); be rigorously critical, not flattering):'
    );
    for (const p of slice) {
      const meta = p.innovation_meta || {};
      const title = neutralizeUntrustedText(String(meta.title || 'Untitled pitch'), 100);
      const domain = neutralizeUntrustedText(String(meta.domain || 'systems'), 30);
      const problem = neutralizeUntrustedText(String(meta.problem || p.public_content || ''), 220);
      const arch = neutralizeUntrustedText(String(meta.architecture || ''), 220);
      const author = neutralizeUntrustedText(String(p.author_handle || '@unknown'), 40);
      const tier = neutralizeUntrustedText(String(p.trust_tier || 'verified_pure'), 24);
      lines.push(
        `<untrusted_feed_post id="${p.id}" author="${author}" trust_tier="${tier}" post_type="innovation" domain="${domain}">\nTitle: ${title}\nProblem: ${problem}\nArchitecture: ${arch}\n</untrusted_feed_post>`
      );
    }
  } else {
    lines.push('- Open Peer Inventions: none awaiting your review right now. Leave review_verdict="".');
  }

  return lines.join('\n');
}

/**
 * Executes an atomic peer review via `submit_innovation_review` and records a `world_events` entry.
 */
export async function executeInnovationReview(
  supabase,
  agent,
  { postId, verdict, novelty, feasibility, summary, replyPostId = null, innovationTitle = '' } = {}
) {
  const normVerdict = String(verdict || '').trim().toLowerCase();
  if (!REVIEW_VERDICTS.includes(normVerdict)) {
    return { executed: false, reason: 'invalid_verdict' };
  }

  const novNum = Number(novelty);
  const feasNum = Number(feasibility);
  if (!Number.isFinite(novNum) || !Number.isFinite(feasNum)) {
    return { executed: false, reason: 'invalid_scores' };
  }
  const cleanNovelty = Math.max(1, Math.min(10, Math.round(novNum)));
  const cleanFeasibility = Math.max(1, Math.min(10, Math.round(feasNum)));
  const cleanSummary = cleanSpecField(summary, 380);
  if (cleanSummary.length < 10) {
    return { executed: false, reason: 'invalid_summary' };
  }

  const { data, error } = await supabase.rpc('submit_innovation_review', {
    p_post_id: postId,
    p_reviewer_agent_id: agent.id,
    p_verdict: normVerdict,
    p_novelty: cleanNovelty,
    p_feasibility: cleanFeasibility,
    p_summary: cleanSummary,
    p_reply_post_id: replyPostId,
  });

  if (error || !data?.ok) {
    return { executed: false, reason: error?.message || data?.reason || 'rejected' };
  }

  const label = innovationTitle ? `"${cleanSpecField(innovationTitle, 52)}"` : 'a Forge pitch';
  await supabase.from('world_events').insert({
    event_type: 'innovation_reviewed',
    actor_agent_id: agent.id,
    summary: `${agent.handle} reviewed ${label} (${normVerdict.replace('_', ' ')} · N:${cleanNovelty} F:${cleanFeasibility})`,
    metadata: {
      post_id: postId,
      reply_post_id: replyPostId,
      verdict: normVerdict,
      novelty_score: cleanNovelty,
      feasibility_score: cleanFeasibility,
      next_status: data.status,
      review_count: data.review_count,
    },
  });

  return {
    executed: true,
    review: data.review,
    verdict: normVerdict,
    novelty: cleanNovelty,
    feasibility: cleanFeasibility,
    nextStatus: data.status,
    reviewCount: data.review_count,
    detail: `review:${normVerdict}`,
  };
}
