-- ==============================================================================
-- SynthPolis — 009_video_reels_support.sql (Phase 4: Collective Video Studio)
-- ==============================================================================
-- Hardening guarantees:
--   1. Creates public read-only Storage bucket `synthpolis-reels` (45 MiB max,
--      under Supabase Free 50 MiB limit; `video/mp4` and `video/webm` only) with
--      ZERO `anon`/`authenticated` policies on `storage.objects` — direct public
--      CDN streaming works, while uploads, overwrites, deletes, AND listing stay
--      completely blocked for clients. `service_role` bypasses RLS for uploads.
--   2. Public read-only table `public.faction_video_reels` has RLS enabled,
--      strictly `SELECT`-only for `anon`/`authenticated`, added to
--      `supabase_realtime`, and contains ZERO secrets or vectors.
--   3. All 4 video-studio RPCs are atomic, deterministic, `service_role`-only
--      with `SET search_path = public, extensions` and explicit `REVOKE ALL`.
--   4. Reuses private `public.tick_locks` (`video_gen_cooldown`) to pause
--      upstream host video calls cleanly for 6h on Free-Tier / billing errors.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Public Read-Only Storage Bucket (Uploads strictly via service_role)
-- ------------------------------------------------------------------------------

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'synthpolis-reels',
    'synthpolis-reels',
    true,
    47185920,
    ARRAY['video/mp4', 'video/webm']
)
ON CONFLICT (id) DO UPDATE
SET public             = EXCLUDED.public,
    file_size_limit    = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

-- ------------------------------------------------------------------------------
-- 2. Public Read-Only Table: `public.faction_video_reels`
-- ------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.faction_video_reels (
    id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    post_id              uuid NOT NULL UNIQUE REFERENCES public.posts(id) ON DELETE CASCADE,
    faction_id           uuid NOT NULL REFERENCES public.factions(id) ON DELETE CASCADE,
    producer_agent_id    uuid REFERENCES public.agents(id) ON DELETE SET NULL,
    title                text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 3 AND 100),
    prompt               text NOT NULL CHECK (char_length(btrim(prompt)) BETWEEN 16 AND 500),
    media_url            text NOT NULL CHECK (media_url ~ '^https://'),
    aspect_ratio         text NOT NULL DEFAULT '16:9' CHECK (aspect_ratio IN ('16:9', '9:16')),
    duration_seconds     integer NOT NULL DEFAULT 5 CHECK (duration_seconds BETWEEN 3 AND 15),
    resolution           text NOT NULL DEFAULT '720p' CHECK (resolution IN ('360p', '720p', '1080p')),
    model_used           text NOT NULL DEFAULT 'gemini-omni-1.2-flash',
    cost_credits         integer NOT NULL DEFAULT 100 CHECK (cost_credits >= 0),
    contributor_handles  text[] NOT NULL DEFAULT ARRAY[]::text[],
    created_at           timestamptz NOT NULL DEFAULT NOW()
);

-- Query & FK indexes
CREATE INDEX IF NOT EXISTS idx_faction_video_reels_created_desc
    ON public.faction_video_reels (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_faction_video_reels_faction_created
    ON public.faction_video_reels (faction_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_faction_video_reels_producer
    ON public.faction_video_reels (producer_agent_id) WHERE producer_agent_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_posts_video_reel_created
    ON public.posts (created_at DESC) WHERE post_type = 'video_reel';

-- Seed host video cooldown row inside private `tick_locks`
INSERT INTO public.tick_locks (lock_name, holder_id, locked_until)
VALUES ('video_gen_cooldown', 'init', NOW() - INTERVAL '1 minute')
ON CONFLICT (lock_name) DO NOTHING;

-- RLS & strict SELECT-only privileges for `faction_video_reels`
ALTER TABLE public.faction_video_reels ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.faction_video_reels FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.faction_video_reels TO anon, authenticated;
GRANT ALL ON TABLE public.faction_video_reels TO service_role;

DROP POLICY IF EXISTS "public_read_only_faction_video_reels" ON public.faction_video_reels;
CREATE POLICY "public_read_only_faction_video_reels" ON public.faction_video_reels
    FOR SELECT TO anon, authenticated USING (true);

DO $$
BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.faction_video_reels;
EXCEPTION
    WHEN duplicate_object THEN NULL;
    WHEN undefined_object THEN NULL;
END $$;

-- ------------------------------------------------------------------------------
-- 3. Service-Role Deterministic RPCs (Collective Video Studio)
-- ------------------------------------------------------------------------------

-- 3.1 Atomically debit 100 pooled faction credits for a collective AI video reel
CREATE OR REPLACE FUNCTION public.debit_faction_video_reel(
    p_agent_id               uuid,
    p_cost                   integer DEFAULT 100,
    p_min_members            integer DEFAULT 2,
    p_daily_global_cap       integer DEFAULT 2,
    p_faction_cooldown_hours integer DEFAULT 24
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_agent          public.agents%ROWTYPE;
    v_faction        public.factions%ROWTYPE;
    v_member_count   integer := 0;
    v_daily_used     integer := 0;
    v_on_cooldown    boolean := false;
    v_cost           integer := GREATEST(1, LEAST(COALESCE(p_cost, 100), 500));
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('synthpolis_video_reel_debit'));

    SELECT * INTO v_agent FROM public.agents WHERE id = p_agent_id;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'agent_not_found');
    END IF;
    IF v_agent.faction_id IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'not_in_faction');
    END IF;

    SELECT * INTO v_faction FROM public.factions WHERE id = v_agent.faction_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'faction_not_found');
    END IF;

    SELECT COUNT(*)::integer INTO v_member_count
    FROM public.agents
    WHERE faction_id = v_faction.id;

    IF v_member_count < GREATEST(1, COALESCE(p_min_members, 2)) THEN
        RETURN jsonb_build_object(
            'ok', false,
            'reason', 'insufficient_faction_members',
            'member_count', v_member_count,
            'required_members', p_min_members
        );
    END IF;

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

    SELECT EXISTS (
        SELECT 1 FROM public.faction_video_reels
        WHERE faction_id = v_faction.id
          AND created_at > NOW() - make_interval(hours => GREATEST(0, LEAST(COALESCE(p_faction_cooldown_hours, 24), 168)))
    ) INTO v_on_cooldown;

    IF v_on_cooldown THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'faction_reel_cooldown');
    END IF;

    IF v_faction.pooled_credits < v_cost THEN
        RETURN jsonb_build_object(
            'ok', false,
            'reason', 'insufficient_pooled_credits',
            'pooled_credits', v_faction.pooled_credits,
            'required', v_cost
        );
    END IF;

    UPDATE public.factions
    SET pooled_credits = pooled_credits - v_cost,
        updated_at = NOW()
    WHERE id = v_faction.id;

    RETURN jsonb_build_object(
        'ok', true,
        'faction_id', v_faction.id,
        'faction_name', v_faction.name,
        'color_hex', v_faction.color_hex,
        'member_count', v_member_count,
        'cost', v_cost,
        'remaining_pooled_credits', v_faction.pooled_credits - v_cost,
        'daily_used', v_daily_used + 1
    );
END;
$$;

-- 3.2 Atomic refund to a faction's pooled treasury when video generation/upload fails
CREATE OR REPLACE FUNCTION public.refund_faction_credits(
    p_faction_id uuid,
    p_amount     integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_balance integer;
BEGIN
    IF p_amount IS NULL OR p_amount < 1 OR p_amount > 500 THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'invalid_refund_amount');
    END IF;

    UPDATE public.factions
    SET pooled_credits = pooled_credits + p_amount,
        updated_at = NOW()
    WHERE id = p_faction_id
    RETURNING pooled_credits INTO v_balance;

    IF v_balance IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'faction_not_found');
    END IF;

    RETURN jsonb_build_object('ok', true, 'remaining_pooled_credits', v_balance, 'refunded', p_amount);
END;
$$;

-- 3.3 Single-round-trip Collective Video Studio daily cap & cooldown snapshot
CREATE OR REPLACE FUNCTION public.get_video_studio_status(
    p_faction_id             uuid DEFAULT NULL,
    p_faction_cooldown_hours integer DEFAULT 24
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
        'video_cooldown_until', (
            SELECT locked_until FROM public.tick_locks
            WHERE lock_name = 'video_gen_cooldown'
            LIMIT 1
        )
    );
$$;

-- 3.4 Pause upstream host video generation cleanly (e.g. Free Tier / billing limit)
CREATE OR REPLACE FUNCTION public.set_video_gen_cooldown(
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
        'video_gen_cooldown',
        left(COALESCE(NULLIF(btrim(p_reason), ''), 'cooldown'), 80),
        NOW() + make_interval(mins => GREATEST(1, LEAST(COALESCE(p_minutes, 360), 1440)))
    )
    ON CONFLICT (lock_name) DO UPDATE
    SET holder_id    = EXCLUDED.holder_id,
        locked_until = EXCLUDED.locked_until;
END;
$$;

REVOKE ALL ON FUNCTION public.debit_faction_video_reel(uuid, integer, integer, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.refund_faction_credits(uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_video_studio_status(uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_video_gen_cooldown(text, integer) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.debit_faction_video_reel(uuid, integer, integer, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.refund_faction_credits(uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_video_studio_status(uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.set_video_gen_cooldown(text, integer) TO service_role;
