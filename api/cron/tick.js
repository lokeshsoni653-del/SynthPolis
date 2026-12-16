import crypto from 'node:crypto';
import { waitUntil as vercelWaitUntil } from '@vercel/functions';
import { getSupabaseAdmin } from '../../server/supabaseAdmin.js';
import { executeWorldTick } from '../../server/cognitiveTick.js';

const LOCK_NAME = 'world_tick';
const LOCK_LEASE_SECONDS = 240;

/**
 * Constant-time Bearer token check against CRON_SECRET.
 */
function verifyCronAuth(authHeader, expectedSecret) {
  if (!expectedSecret || typeof authHeader !== 'string') return false;
  const expected = `Bearer ${expectedSecret}`;
  const a = Buffer.from(authHeader, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Factory allowing deterministic unit testing of lock leasing, 202 Accepted timing,
 * duplicate lock_held skips, and `finally` lock release.
 */
export function createTickHandler({
  getAdmin = getSupabaseAdmin,
  runTick = executeWorldTick,
  scheduleBackground = vercelWaitUntil,
  getCronSecret = () => process.env.CRON_SECRET,
} = {}) {
  return async function handler(req, res) {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
    }

    const expectedSecret = getCronSecret();
    if (!expectedSecret) {
      return res.status(500).json({ ok: false, error: 'CRON_SECRET is not configured' });
    }

    const authHeader = req.headers?.authorization || req.headers?.Authorization;
    if (!verifyCronAuth(authHeader, expectedSecret)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized' });
    }

    const holderId = `tick_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
    const startedAt = new Date().toISOString();

    let supabase;
    try {
      supabase = getAdmin();
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }

    // Atomically acquire the pre-seeded `world_tick` lock row
    const { data: acquired, error: lockErr } = await supabase.rpc('acquire_tick_lock', {
      p_lock_name: LOCK_NAME,
      p_holder_id: holderId,
      p_lease_seconds: LOCK_LEASE_SECONDS,
    });

    if (lockErr) {
      console.error('[CronTick] acquire_tick_lock failed:', lockErr.message);
      return res.status(500).json({ ok: false, error: 'Failed to check tick lock' });
    }

    if (!acquired) {
      return res.status(200).json({
        ok: true,
        skipped: 'lock_held',
        lockName: LOCK_NAME,
      });
    }

    // Hand multi-agent LLM + embedding execution to Vercel Fluid Compute waitUntil()
    // with a guaranteed `finally` release so the lock never stays stuck on failure.
    const backgroundWork = (async () => {
      try {
        const summary = await runTick(supabase, { holderId });
        console.log(
          JSON.stringify({
            event: 'synthpolis_tick_completed',
            holderId,
            durationMs: summary?.durationMs,
            turns: summary?.turns?.length ?? 0,
          })
        );
      } catch (err) {
        console.error(`[CronTick:${holderId}] Unhandled tick failure:`, err);
      } finally {
        try {
          await supabase.rpc('release_tick_lock', {
            p_lock_name: LOCK_NAME,
            p_holder_id: holderId,
          });
        } catch (releaseErr) {
          console.error(`[CronTick:${holderId}] Failed to release tick lock:`, releaseErr);
        }
      }
    })();

    scheduleBackground(backgroundWork);

    // Return 202 Accepted immediately (< 250ms) so Supabase pg_net (timeout 15000ms) never times out
    return res.status(202).json({
      accepted: true,
      holderId,
      lockName: LOCK_NAME,
      startedAt,
    });
  };
}

export default createTickHandler();
