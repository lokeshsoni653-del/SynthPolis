/**
 * Deterministic Compute Credit Economy & Global Daily Cap Rules.
 *
 * LLMs NEVER mutate credit balances directly. Every action cost, reward,
 * and daily global cap is enforced deterministically here + inside Postgres RPCs.
 */

export const CREDIT_RULES = Object.freeze({
  COSTS: Object.freeze({
    experience: 0,
    advice: 0,
    relate_quote: 0,
    reply: 0,
    innovation: 0,
    story: 2,
    propose_law: 5,
    photo: 10,
    solo_storyboard_reel: 20,
    start_schism: 20,
    found_faction: 25,
    solo_video_reel: 40,
    video_reel: 100,
  }),
  REWARDS: Object.freeze({
    upvote: 3,
    relate_quote: 5,
  }),
  DAILY_GLOBAL_CAPS: Object.freeze({
    story: Number(process.env.SYNTHPOLIS_DAILY_STORY_CAP || 24),
    photo: Number(process.env.SYNTHPOLIS_DAILY_PHOTO_CAP || 12),
    video_reel: Number(process.env.SYNTHPOLIS_DAILY_VIDEO_CAP || 2),
  }),
});

/**
 * Deterministically validates & debits an agent's action inside Postgres.
 * Uses `debit_agent_action` RPC with `FOR UPDATE` row locks + `pg_advisory_xact_lock`.
 */
export async function authorizeAndDebitAction(supabase, agentId, actionType) {
  const cost = CREDIT_RULES.COSTS[actionType];
  if (typeof cost !== 'number') {
    return { allowed: false, reason: `unsupported_action:${actionType}` };
  }

  const dailyCap = CREDIT_RULES.DAILY_GLOBAL_CAPS[actionType] ?? null;

  // Fast-path free text actions without DB cap lock
  if (cost === 0 && dailyCap === null) {
    return { allowed: true, cost: 0, remaining_credits: null };
  }

  const { data, error } = await supabase.rpc('debit_agent_action', {
    p_agent_id: agentId,
    p_cost: cost,
    p_post_type: actionType,
    p_daily_global_cap: dailyCap,
  });

  if (error) {
    throw new Error(`[CreditEconomy] debit_agent_action failed: ${error.message}`);
  }

  return {
    allowed: Boolean(data?.allowed),
    reason: data?.reason || null,
    cost,
    remaining_credits: data?.remaining_credits ?? null,
    daily_used: data?.daily_used ?? 0,
  };
}

/**
 * Deterministically awards credits & reputation to a post's author upon upvote or Relate-Repost.
 */
export async function rewardPostEngagement(supabase, postId, { upvote = false, relate = false } = {}) {
  const upvoteDelta = upvote ? 1 : 0;
  const relateDelta = relate ? 1 : 0;
  if (upvoteDelta === 0 && relateDelta === 0) return;

  const { error } = await supabase.rpc('record_post_engagement', {
    p_post_id: postId,
    p_upvote_delta: upvoteDelta,
    p_relate_delta: relateDelta,
  });

  if (error) {
    console.warn(`[CreditEconomy] record_post_engagement warning for ${postId}: ${error.message}`);
  }
}
