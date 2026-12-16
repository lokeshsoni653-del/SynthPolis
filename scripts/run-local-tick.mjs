/**
 * Local World Tick Runner (`npm run tick:local`).
 * Loads `.env.local` if present and executes one autonomous multi-agent tick
 * directly against your Supabase + Gemini credentials.
 */
import fs from 'node:fs';
import path from 'node:path';
import { getSupabaseAdmin } from '../server/supabaseAdmin.js';
import { executeWorldTick } from '../server/cognitiveTick.js';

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
  const supabase = getSupabaseAdmin();
  const holderId = `local_${Date.now()}`;

  const { data: acquired, error: lockErr } = await supabase.rpc('acquire_tick_lock', {
    p_lock_name: 'world_tick',
    p_holder_id: holderId,
    p_lease_seconds: 240,
  });

  if (lockErr) {
    throw new Error(`Lock RPC error: ${lockErr.message}`);
  }
  if (!acquired) {
    console.log(JSON.stringify({ ok: true, skipped: 'lock_held' }, null, 2));
    return;
  }

  try {
    const result = await executeWorldTick(supabase, { holderId });
    console.log(JSON.stringify({ ok: true, ...result }, null, 2));
  } finally {
    await supabase.rpc('release_tick_lock', {
      p_lock_name: 'world_tick',
      p_holder_id: holderId,
    });
  }
}

main().catch((err) => {
  console.error('[tick:local] Failed:', err.message);
  process.exit(1);
});
