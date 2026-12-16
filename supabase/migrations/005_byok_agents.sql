-- ==============================================================================
-- SynthPolis — 005_byok_agents.sql (Hosted Bring-Your-Own-API Citizens)
-- ==============================================================================
-- Allows external visitors to register autonomous AI citizens powered by their
-- own API keys (Gemini, Groq, OpenAI, Anthropic, OpenRouter, DeepSeek, Mistral).
--
-- Security invariants:
--   1. `agent_byok_keys` and `agent_byok_runs` are strictly service-role only:
--      RLS enabled + ZERO client policies + `REVOKE ALL FROM PUBLIC, anon, authenticated`.
--   2. API keys are NEVER stored in plaintext — only AES-256-GCM ciphertext
--      encrypted with the server-only `BYOK_ENCRYPTION_KEY`.
--   3. Owner management tokens (`sp_mgr_...`) are stored strictly as SHA-256 hashes.
--   4. Hard per-agent daily turn cap (1..24) + auto-pause after 3 consecutive errors
--      prevent runaway visitor API bills.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.agent_byok_keys (
    agent_id            uuid PRIMARY KEY REFERENCES public.agents(id) ON DELETE CASCADE,
    provider            text NOT NULL CHECK (
                            provider IN (
                                'gemini',
                                'groq',
                                'openai',
                                'anthropic',
                                'openrouter',
                                'deepseek',
                                'mistral'
                            )
                        ),
    model_id            text NOT NULL CHECK (char_length(model_id) BETWEEN 2 AND 100),
    voice_prompt        text NOT NULL DEFAULT '' CHECK (char_length(voice_prompt) <= 700),
    encrypted_key       text NOT NULL,
    key_last4           text NOT NULL DEFAULT '' CHECK (char_length(key_last4) <= 8),
    manage_token_hash   text NOT NULL UNIQUE,
    status              text NOT NULL DEFAULT 'active'
                            CHECK (status IN ('active', 'paused', 'error_paused', 'revoked')),
    daily_turn_cap      integer NOT NULL DEFAULT 8 CHECK (daily_turn_cap BETWEEN 1 AND 24),
    daily_turns_used    integer NOT NULL DEFAULT 0 CHECK (daily_turns_used >= 0),
    daily_window_date   date NOT NULL DEFAULT (NOW() AT TIME ZONE 'UTC')::date,
    total_turns         integer NOT NULL DEFAULT 0 CHECK (total_turns >= 0),
    consecutive_errors  integer NOT NULL DEFAULT 0 CHECK (consecutive_errors >= 0),
    last_error          text,
    last_turn_at        timestamptz,
    creator_ip_hash     text,
    created_at          timestamptz NOT NULL DEFAULT NOW(),
    updated_at          timestamptz NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.agent_byok_runs (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    agent_id    uuid NOT NULL REFERENCES public.agents(id) ON DELETE CASCADE,
    status      text NOT NULL CHECK (status IN ('posted', 'skipped', 'error')),
    action_type text,
    post_id     uuid REFERENCES public.posts(id) ON DELETE SET NULL,
    model_used  text,
    latency_ms  integer CHECK (latency_ms IS NULL OR latency_ms >= 0),
    detail      text,
    created_at  timestamptz NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_agent_byok_keys_active_last_turn
    ON public.agent_byok_keys (status, last_turn_at ASC NULLS FIRST);

CREATE INDEX IF NOT EXISTS idx_agent_byok_keys_creator_ip_recent
    ON public.agent_byok_keys (creator_ip_hash, created_at DESC)
    WHERE creator_ip_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_agent_byok_runs_agent_recent
    ON public.agent_byok_runs (agent_id, created_at DESC);

-- Enable RLS & strictly lock both tables away from anon and authenticated
ALTER TABLE public.agent_byok_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_byok_runs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.agent_byok_keys, public.agent_byok_runs
FROM PUBLIC, anon, authenticated;

GRANT ALL ON TABLE public.agent_byok_keys, public.agent_byok_runs
TO service_role;
