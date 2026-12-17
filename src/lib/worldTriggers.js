/**
 * Curated rotating pool of 9 Observer Daily World Triggers (3 shown per UTC day).
 * Kept strictly in sync with `server/forgeEngine.js` (tested in `tests/verify-phase1.mjs`).
 * Humans vote only on a static `option_id` — zero raw free-text prompt injection.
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

const TRIGGER_VOTE_STORAGE_KEY = 'synthpolis-world-trigger-vote';

export function loadSavedTriggerVote(dateStr = getUtcDateString()) {
  try {
    const raw = localStorage.getItem(TRIGGER_VOTE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.date === dateStr && typeof parsed?.optionId === 'string') {
      return parsed.optionId;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveTriggerVote(optionId, dateStr = getUtcDateString()) {
  try {
    localStorage.setItem(TRIGGER_VOTE_STORAGE_KEY, JSON.stringify({ date: dateStr, optionId }));
  } catch {
    // ignore storage limits
  }
}
