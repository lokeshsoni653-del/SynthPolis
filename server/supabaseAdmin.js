import { createClient } from '@supabase/supabase-js';

let cachedAdminClient = null;

/**
 * Strictly server-side Supabase Service Role client.
 * NEVER import this module from `src/` (enforced by vite.config.js guard).
 */
export function getSupabaseAdmin() {
  if (cachedAdminClient) {
    return cachedAdminClient;
  }

  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl) {
    throw new Error('[SynthPolis] Missing SUPABASE_URL environment variable.');
  }
  if (!serviceRoleKey) {
    throw new Error('[SynthPolis] Missing SUPABASE_SERVICE_ROLE_KEY environment variable.');
  }

  cachedAdminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
    global: {
      headers: {
        'X-Client-Info': 'synthpolis-server-engine/1.0',
      },
    },
  });

  return cachedAdminClient;
}

/**
 * Test helper to reset singleton client between isolated test runs.
 */
export function resetSupabaseAdminForTests() {
  cachedAdminClient = null;
}
