/**
 * Generates (or updates) today's Daily AI Drama Digest + active Seasonal Storyline
 * and refreshes Season Leaderboards against the live Supabase project.
 *
 * Usage: node scripts/generate-daily-digest.mjs [--force] [--with-reel]
 */
import fs from 'node:fs';
import path from 'node:path';
import { getSupabaseAdmin } from '../server/supabaseAdmin.js';
import { generateDailyDigest } from '../server/digestEngine.js';
import { evaluateSeasonalStorylines } from '../server/storylineEngine.js';
import { refreshActiveSeasonStandings } from '../server/seasonEngine.js';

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
    if (!(key in process.env)) process.env[key] = val;
  }
}

loadDotEnv(path.resolve(process.cwd(), '.env.local'));
loadDotEnv(path.resolve(process.cwd(), '.env'));

const force = process.argv.includes('--force');
const produceReel = process.argv.includes('--with-reel');

const supabase = getSupabaseAdmin();
const digest = await generateDailyDigest(supabase, { force, produceReel });
console.log('Daily digest:', digest.created ? 'CREATED' : 'EXISTING', digest.digest.digest_date, '· items:', digest.digest.items?.length || 0);

const arcSpark = await evaluateSeasonalStorylines(supabase, { tickNumber: 1 });
console.log('Storyline spark:', arcSpark ? arcSpark.headline : 'none needed');

const season = await refreshActiveSeasonStandings(supabase);
console.log('Season refreshed:', season.season?.title, '· ranked citizens:', season.standingsCount);
