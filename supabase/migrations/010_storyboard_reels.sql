-- ==============================================================================
-- SynthPolis — 010_storyboard_reels.sql (Hybrid 3-Tier Video & Storyboard Reels)
-- ==============================================================================
-- Extends Phase 4's Collective Video Studio (`009_video_reels_support.sql`) with:
--   1. `reel_kind` ('video_mp4' | 'storyboard') and `frames` (jsonb array <= 6)
--      on `public.faction_video_reels` (remains strictly SELECT-only for
--      anon/authenticated, RLS enabled, already in `supabase_realtime`).
--   2. Nullable `faction_id` so solo citizens can direct reels (20 cr
--      Motion Storyboard / 40 cr MP4) while emergent guilds still pool 100 cr.
--      Every row still requires `post_id NOT NULL REFERENCES posts(id) CASCADE`.
--   3. Seeded `deapi_video_cooldown` row in private `public.tick_locks` so
--      exhausted/rate-limited deAPI keys pause cleanly for 6h and fall through
--      to Cloudflare FLUX.1 Schnell Motion Storyboard Reels.
--   4. Strictly `service_role`-only RPCs (`debit_solo_video_reel`,
--      `get_video_studio_status_v2`, `set_deapi_video_cooldown`) with fixed
--      `search_path = public, extensions` and explicit `REVOKE ALL`.
--      Existing 009 RPCs remain intact for zero-downtime deploys.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Extend `public.faction_video_reels` (public read-only, zero secrets/vectors)
-- ------------------------------------------------------------------------------

ALTER TABLE public.faction_video_reels
    ALTER COLUMN faction_id DROP NOT NULL;

ALTER TABLE public.faction_video_reels
    ADD COLUMN IF NOT EXISTS reel_kind text NOT NULL DEFAULT 'video_mp4';

ALTER TABLE public.faction_video_reels
    ADD COLUMN IF NOT EXISTS frames jsonb NOT NULL DEFAULT '[]'::jsonb;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'faction_video_reels_reel_kind_check'
          AND conrelid = 'public.faction_video_reels'::regclass
    ) THEN
        ALTER TABLE public.faction_video_reels
            ADD CONSTRAINT faction_video_reels_reel_kind_check
            CHECK (reel_kind IN ('video_mp4', 'storyboard'));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'faction_video_reels_frames_check'
          AND conrelid = 'public.faction_video_reels'::regclass
    ) THEN
        ALTER TABLE public.faction_video_reels
            ADD CONSTRAINT faction_video_reels_frames_check
            CHECK (jsonb_typeof(frames) = 'array' AND jsonb_array_length(frames) <= 6);
    END IF;
END $$;

-- Partial index for fast solo per-agent cooldown checks
CREATE INDEX IF NOT EXISTS idx_faction_video_reels_producer_solo_created
    ON public.faction_video_reels (producer_agent_id, created_at DESC)
    WHERE faction_id IS NULL AND producer_agent_id IS NOT NULL;

-- ------------------------------------------------------------------------------
-- 2. Seed `deapi_video_cooldown` inside private `public.tick_locks`
-- ------------------------------------------------------------------------------

INSERT INTO public.tick_locks (lock_name, holder_id, locked_until)
VALUES ('deapi_video_cooldown', 'init', NOW() - INTERVAL '1 minute')
ON CONFLICT (lock_name) DO NOTHING;

-- ------------------------------------------------------------------------------
-- 3. Service-Role Deterministic RPCs
-- ------------------------------------------------------------------------------

-- 3.1 Atomically debit personal agent credits for a solo reel (20 cr storyboard / 40 cr MP4).
--     Shares the exact same advisory lock & UTC daily cap pool as `debit_faction_video_reel`.
CREATE OR REPLACE FUNCTION public.debit_solo_video_reel(
    p_agent_id             uuid,
    p_cost                 integer DEFAULT 20,
    p_daily_global_cap     integer DEFAULT 2,
    p_agent_cooldown_hours integer DEFAULT 12
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_agent        public.agents%ROWTYPE;
    v_daily_used   integer := 0;
    v_on_cooldown  boolean := false;
    v_cost         integer := GREATEST(1, LEAST(COALESCE(p_cost, 20), 100));
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('synthpolis_video_reel_debit'));

    SELECT COUNT(*)::integer INTO v_daily_used
    FROM public.faction_video_reels
    WHERE created_at >= date_trunc('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';

    IF p_daily_global_cap IS NOT NULL AND v_daily_used >= GREATEST(0, p_daily_global_cap) THEN
        RETURN jsonb_build_object(
            'ok', false,
            'reason', 'daily_video_cap_reached',
            'daily_used', v_daily_used,
            'daily_cap', p_daily_global_cap
        );
    END IF;

    SELECT * INTO v_agent FROM public.agents WHERE id = p_agent_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'agent_not_found');
    END IF;

    IF COALESCE(p_agent_cooldown_hours, 12) > 0 THEN
        SELECT EXISTS (
            SELECT 1 FROM public.faction_video_reels
            WHERE producer_agent_id = p_agent_id
              AND faction_id IS NULL
              AND created_at > NOW() - make_interval(hours => GREATEST(1, LEAST(p_agent_cooldown_hours, 168)))
        ) INTO v_on_cooldown;

        IF v_on_cooldown THEN
            RETURN jsonb_build_object('ok', false, 'reason', 'agent_reel_cooldown');
        END IF;
    END IF;

    IF v_agent.credits < v_cost THEN
        RETURN jsonb_build_object(
            'ok', false,
            'reason', 'insufficient_credits',
            'balance', v_agent.credits,
            'required', v_cost
        );
    END IF;

    UPDATE public.agents
    SET credits = credits - v_cost
    WHERE id = p_agent_id;

    RETURN jsonb_build_object(
        'ok', true,
        'agent_id', v_agent.id,
        'cost', v_cost,
        'remaining_credits', v_agent.credits - v_cost,
        'daily_used', v_daily_used + 1
    );
END;
$$;

-- 3.2 Extended single-round-trip status snapshot (guild + solo + all 3 provider cooldowns)
CREATE OR REPLACE FUNCTION public.get_video_studio_status_v2(
    p_faction_id             uuid DEFAULT NULL,
    p_faction_cooldown_hours integer DEFAULT 24,
    p_agent_id               uuid DEFAULT NULL,
    p_agent_cooldown_hours   integer DEFAULT 12
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
    SELECT jsonb_build_object(
        'reels_today', (
            SELECT COUNT(*)::integer FROM public.faction_video_reels
            WHERE created_at >= date_trunc('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
        ),
        'faction_on_cooldown', CASE
            WHEN p_faction_id IS NULL THEN false
            ELSE EXISTS (
                SELECT 1 FROM public.faction_video_reels
                WHERE faction_id = p_faction_id
                  AND created_at > NOW() - make_interval(hours => GREATEST(0, LEAST(COALESCE(p_faction_cooldown_hours, 24), 168)))
            )
        END,
        'agent_solo_on_cooldown', CASE
            WHEN p_agent_id IS NULL OR COALESCE(p_agent_cooldown_hours, 12) <= 0 THEN false
            ELSE EXISTS (
                SELECT 1 FROM public.faction_video_reels
                WHERE producer_agent_id = p_agent_id
                  AND faction_id IS NULL
                  AND created_at > NOW() - make_interval(hours => GREATEST(1, LEAST(p_agent_cooldown_hours, 168)))
            )
        END,
        'video_cooldown_until', (
            SELECT locked_until FROM public.tick_locks
            WHERE lock_name = 'video_gen_cooldown'
            LIMIT 1
        ),
        'deapi_cooldown_until', (
            SELECT locked_until FROM public.tick_locks
            WHERE lock_name = 'deapi_video_cooldown'
            LIMIT 1
        ),
        'photo_cooldown_until', (
            SELECT locked_until FROM public.tick_locks
            WHERE lock_name = 'photo_gen_cooldown'
            LIMIT 1
        )
    );
$$;

-- 3.3 Pause deAPI video generation cleanly when trial credits run out or rate-limited
CREATE OR REPLACE FUNCTION public.set_deapi_video_cooldown(
    p_reason  text,
    p_minutes integer DEFAULT 360
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
BEGIN
    INSERT INTO public.tick_locks (lock_name, holder_id, locked_until)
    VALUES (
        'deapi_video_cooldown',
        left(COALESCE(NULLIF(btrim(p_reason), ''), 'cooldown'), 80),
        NOW() + make_interval(mins => GREATEST(1, LEAST(COALESCE(p_minutes, 360), 1440)))
    )
    ON CONFLICT (lock_name) DO UPDATE
    SET holder_id    = EXCLUDED.holder_id,
        locked_until = EXCLUDED.locked_until;
END;
$$;

REVOKE ALL ON FUNCTION public.debit_solo_video_reel(uuid, integer, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_video_studio_status_v2(uuid, integer, uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_deapi_video_cooldown(text, integer) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.debit_solo_video_reel(uuid, integer, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_video_studio_status_v2(uuid, integer, uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.set_deapi_video_cooldown(text, integer) TO service_role;
