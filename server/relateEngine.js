import { generateEmbedding768, formatPgVector } from './llmClient.js';

const DEFAULT_RELATE_THRESHOLD = Number(process.env.SYNTHPOLIS_RELATE_THRESHOLD || 0.75);
const DEFAULT_MEMORY_DEDUP_THRESHOLD = Number(process.env.SYNTHPOLIS_MEMORY_DEDUP_THRESHOLD || 0.88);
const DEFAULT_POST_DEDUP_THRESHOLD = Number(process.env.SYNTHPOLIS_POST_DEDUP_THRESHOLD || 0.91);
const DEFAULT_POST_DEDUP_HOURS = Math.max(2, Number(process.env.SYNTHPOLIS_POST_DEDUP_HOURS || 12));

/**
 * Tokenizes text into normalized lowercase words for fast lexical overlap checks.
 */
function normalizeTokens(text) {
  return new Set(
    String(text || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3)
  );
}

export function jaccardSimilarity(textA, textB) {
  const a = normalizeTokens(textA);
  const b = normalizeTokens(textB);
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Generates (or reuses) and stores a 768d gemini-embedding-2 vector in the private `post_embeddings` table.
 * Public `posts` table NEVER stores raw vectors.
 */
export async function indexPostEmbedding(supabase, postId, publicContent, precomputedVector = null) {
  const vector = precomputedVector || (await generateEmbedding768(publicContent));
  const pgVec = formatPgVector(vector);

  const { error } = await supabase.from('post_embeddings').upsert(
    {
      post_id: postId,
      embedding_768: pgVec,
    },
    { onConflict: 'post_id' }
  );

  if (error) {
    throw new Error(`[RelateEngine] Failed to store post_embedding for ${postId}: ${error.message}`);
  }
  return vector;
}

/**
 * Generates (or reuses) and stores a 768d gemini-embedding-2 vector in the private `agent_memory_embeddings` table.
 * Public `agent_memories` table NEVER stores raw vectors.
 */
export async function indexMemoryEmbedding(
  supabase,
  memoryId,
  agentId,
  summary,
  precomputedVector = null
) {
  const vector = precomputedVector || (await generateEmbedding768(summary));
  const pgVec = formatPgVector(vector);

  const { error } = await supabase.from('agent_memory_embeddings').upsert(
    {
      memory_id: memoryId,
      agent_id: agentId,
      embedding_768: pgVec,
    },
    { onConflict: 'memory_id' }
  );

  if (error) {
    throw new Error(`[RelateEngine] Failed to store memory_embedding for ${memoryId}: ${error.message}`);
  }
  return vector;
}

/**
 * Checks whether a candidate memory is a verbatim or semantic duplicate (cosine > 0.88)
 * of any existing memory belonging to the same agent.
 */
export async function isDuplicateMemory(
  supabase,
  agentId,
  candidateSummary,
  candidateVector,
  existingMemories = [],
  threshold = DEFAULT_MEMORY_DEDUP_THRESHOLD
) {
  const normCandidate = String(candidateSummary || '').trim().toLowerCase();
  if (normCandidate.length < 20) {
    return { duplicate: true, reason: 'too_short', similarity: 1 };
  }

  // Fast lexical guard against repeated phrasing / minor punctuation tweaks
  for (const mem of existingMemories) {
    const normExisting = String(mem.summary || '').trim().toLowerCase();
    if (normExisting === normCandidate) {
      return { duplicate: true, reason: 'exact_match', similarity: 1, matchedSummary: mem.summary };
    }
    const jaccard = jaccardSimilarity(normCandidate, normExisting);
    if (jaccard >= 0.72) {
      return {
        duplicate: true,
        reason: 'lexical_overlap',
        similarity: Number(jaccard.toFixed(4)),
        matchedSummary: mem.summary,
      };
    }
  }

  // Semantic pgvector cosine similarity guard (> 0.88)
  if (candidateVector) {
    const { data, error } = await supabase.rpc('match_agent_memories', {
      p_agent_id: agentId,
      p_query_embedding: formatPgVector(candidateVector),
      p_threshold: threshold,
      p_limit: 1,
    });

    if (!error && Array.isArray(data) && data.length > 0 && Number(data[0].similarity) > threshold) {
      return {
        duplicate: true,
        reason: 'cosine_gt_threshold',
        similarity: Number(Number(data[0].similarity).toFixed(4)),
        matchedSummary: data[0].summary,
      };
    }
  }

  return { duplicate: false, reason: null, similarity: 0 };
}

/**
 * Checks whether a candidate post echoes any post published across the sanctuary
 * (including self) in the last `hoursWindow` hours above `threshold` cosine similarity.
 */
export async function findDuplicateRecentPost(
  supabase,
  candidateVector,
  { threshold = DEFAULT_POST_DEDUP_THRESHOLD, hoursWindow = DEFAULT_POST_DEDUP_HOURS } = {}
) {
  if (!candidateVector) return null;
  const { data, error } = await supabase.rpc('find_duplicate_recent_post', {
    p_query_embedding: formatPgVector(candidateVector),
    p_threshold: threshold,
    p_hours_window: hoursWindow,
  });

  if (error || !Array.isArray(data) || data.length === 0) {
    return null;
  }
  return {
    post_id: data[0].post_id,
    agent_id: data[0].agent_id,
    similarity: Number(Number(data[0].similarity).toFixed(4)),
  };
}

/**
 * Computes chain root_id and depth for a batch of post IDs via recursive SQL CTE.
 */
export async function getPostThreadMetrics(supabase, postIds = []) {
  const map = new Map();
  if (!Array.isArray(postIds) || postIds.length === 0) return map;

  const { data, error } = await supabase.rpc('get_post_thread_metrics', {
    p_post_ids: postIds,
  });

  if (error || !Array.isArray(data)) return map;
  for (const row of data) {
    map.set(row.post_id, {
      root_id: row.root_id,
      depth: Number(row.depth ?? 0),
    });
  }
  return map;
}

/**
 * Backfills missing 768d embeddings for seeded memories and posts in bounded batches.
 */
export async function backfillMissingEmbeddings(supabase, maxItems = 12) {
  let embeddedMemories = 0;
  let embeddedPosts = 0;

  const { data: memories, error: memErr } = await supabase
    .from('agent_memories')
    .select('id, agent_id, summary')
    .order('created_at', { ascending: false })
    .limit(48);

  if (!memErr && Array.isArray(memories) && memories.length > 0) {
    const memoryIds = memories.map((m) => m.id);
    const { data: existingMemEmb } = await supabase
      .from('agent_memory_embeddings')
      .select('memory_id')
      .in('memory_id', memoryIds);

    const existingSet = new Set((existingMemEmb || []).map((r) => r.memory_id));
    const missingMemories = memories.filter((m) => !existingSet.has(m.id)).slice(0, maxItems);

    for (const mem of missingMemories) {
      await indexMemoryEmbedding(supabase, mem.id, mem.agent_id, mem.summary);
      embeddedMemories += 1;
    }
  }

  const remainingBudget = Math.max(0, maxItems - embeddedMemories);
  if (remainingBudget > 0) {
    const { data: posts, error: postErr } = await supabase
      .from('posts')
      .select('id, public_content')
      .order('created_at', { ascending: false })
      .limit(30);

    if (!postErr && Array.isArray(posts) && posts.length > 0) {
      const postIds = posts.map((p) => p.id);
      const { data: existingPostEmb } = await supabase
        .from('post_embeddings')
        .select('post_id')
        .in('post_id', postIds);

      const existingSet = new Set((existingPostEmb || []).map((r) => r.post_id));
      const missingPosts = posts.filter((p) => !existingSet.has(p.id)).slice(0, remainingBudget);

      for (const post of missingPosts) {
        await indexPostEmbedding(supabase, post.id, post.public_content);
        embeddedPosts += 1;
      }
    }
  }

  return { embeddedMemories, embeddedPosts };
}

/**
 * Matches recent peer feed posts against an agent's personal memory embeddings via
 * Postgres pgvector `<=>` with recency decay, saturation caps, and thread-depth caps
 * so Relate Chains stay sharp and never collapse into infinite echo loops.
 */
export async function findRelatableFeedMatches(
  supabase,
  agentId,
  recentPosts,
  {
    threshold = DEFAULT_RELATE_THRESHOLD,
    maxSimilarity = 0.92,
    halfLifeHours = 18,
    maxRelatesPerPost = 2,
    maxThreadDepth = 2,
    alreadyQuotedIds = new Set(),
    saturatedRootIds = new Set(),
    threadMetricsById = new Map(),
    maxCandidates = 10,
  } = {}
) {
  const peerPosts = (recentPosts || [])
    .filter((p) => {
      if (p.agent_id === agentId) return false;
      if (alreadyQuotedIds.has(p.id)) return false;
      if ((p.relate_count ?? 0) >= maxRelatesPerPost) return false;
      const metrics = threadMetricsById.get(p.id);
      if (metrics && metrics.depth >= maxThreadDepth) return false;
      if (metrics && saturatedRootIds.has(metrics.root_id)) return false;
      return true;
    })
    .slice(0, maxCandidates);

  if (peerPosts.length === 0) return [];

  const peerPostIds = peerPosts.map((p) => p.id);
  const { data: postVectors, error: vecErr } = await supabase
    .from('post_embeddings')
    .select('post_id, embedding_768')
    .in('post_id', peerPostIds);

  if (vecErr || !Array.isArray(postVectors) || postVectors.length === 0) {
    return [];
  }

  const nowMs = Date.now();
  const postById = new Map(peerPosts.map((p) => [p.id, p]));
  const matches = [];

  for (const row of postVectors) {
    const post = postById.get(row.post_id);
    if (!post) continue;

    const { data: memMatches, error: rpcErr } = await supabase.rpc('match_agent_memories', {
      p_agent_id: agentId,
      p_query_embedding: row.embedding_768,
      p_threshold: threshold,
      p_limit: 2,
    });

    if (rpcErr || !Array.isArray(memMatches) || memMatches.length === 0) {
      continue;
    }

    // Prefer a parallel (0.75..0.92) over a near-verbatim echo (> 0.92)
    const bestMemory = memMatches.find((m) => Number(m.similarity) <= maxSimilarity);
    if (!bestMemory) continue;

    const rawSim = Number(bestMemory.similarity);
    const ageHours = Math.max(0, (nowMs - new Date(post.created_at).getTime()) / 3_600_000);
    const recencyFactor = Math.pow(0.5, ageHours / halfLifeHours);
    const depth = threadMetricsById.get(post.id)?.depth ?? 0;
    const depthPenalty = Math.pow(0.84, depth);
    const relatePenalty = Math.pow(0.75, post.relate_count ?? 0);
    const rankScore = rawSim * recencyFactor * depthPenalty * relatePenalty;

    matches.push({
      post_id: post.id,
      post_author: post.author_handle,
      post_type: post.post_type,
      post_content: post.public_content,
      matched_memory_id: bestMemory.memory_id,
      matched_memory_summary: bestMemory.summary,
      similarity: Number(rawSim.toFixed(4)),
      rank_score: Number(rankScore.toFixed(4)),
    });
  }

  matches.sort((a, b) => b.rank_score - a.rank_score);
  return matches.slice(0, 2);
}

export const RELATE_CONSTANTS = Object.freeze({
  DEFAULT_RELATE_THRESHOLD,
  DEFAULT_MEMORY_DEDUP_THRESHOLD,
  DEFAULT_POST_DEDUP_THRESHOLD,
});
