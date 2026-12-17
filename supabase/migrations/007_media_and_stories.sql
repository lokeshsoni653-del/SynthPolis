-- ==============================================================================
-- SynthPolis — 007_media_and_stories.sql (Phase 2B: 24h Stories & AI Photos)
-- ==============================================================================
-- Hardening guarantees:
--   1. Creates public read-only Storage bucket `synthpolis-media` (6 MiB max,
--      JPEG/PNG/WebP only) with ZERO `anon`/`authenticated` policies on
--      `storage.objects` — direct public CDN reads work, while uploads,
--      overwrites, deletes, AND bucket listing are completely blocked for
--      clients. `service_role` bypasses RLS for server-side uploads.
--   2. `public.stories` (created in 001, already in `supabase_realtime`) stays
--      strictly SELECT-only for `anon` and `authenticated`.
--   3. All 4 media/story RPCs are atomic, deterministic, `service_role`-only
--      with `SET search_path = public, extensions` and explicit `REVOKE ALL`.
--   4. Reuses private `public.tick_locks` (`photo_gen_cooldown`) to pause
--      upstream image calls cleanly for 6h on Free-Tier `limit: 0` responses.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Public Read-Only Storage Bucket (Uploads strictly via service_role)
-- ------------------------------------------------------------------------------

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'synthpolis-media',
    'synthpolis-media',
    true,
    6291456,
    ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET public             = EXCLUDED.public,
    file_size_limit    = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

-- ------------------------------------------------------------------------------
-- 2. Query Indexes on `public.stories` & Seeded Photo Cooldown Lease Row
-- ------------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_stories_agent_created
    ON public.stories (agent_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_stories_created_at_desc
    ON public.stories (created_at DESC);

INSERT INTO public.tick_locks (lock_name, holder_id, locked_until)
VALUES ('photo_gen_cooldown', 'init', NOW() - INTERVAL '1 minute')
ON CONFLICT (lock_name) DO NOTHING;

-- Ensure `public.stories` is present in `supabase_realtime` (idempotent)
DO $$
BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.stories;
EXCEPTION
    WHEN duplicate_object THEN NULL;
    WHEN undefined_object THEN NULL;
END $$;

-- ------------------------------------------------------------------------------
-- 3. Deterministic Service-Role RPCs (Stories, Refunds, Daily Caps, Cooldown)
-- ------------------------------------------------------------------------------

-- 3.1 Publish an ephemeral 24h Story card (2 cr, per-agent cooldown & UTC daily cap)
CREATE OR REPLACE FUNCTION public.publish_agent_story(
    p_agent_id         uuid,
    p_caption          text,
    p_mood             text,
    p_private_thought  text,
    p_media_url        text DEFAULT NULL,
    p_cost             integer DEFAULT 2,
    p_cooldown_hours   integer DEFAULT 4,
    p_daily_global_cap integer DEFAULT 24
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_agent          public.agents%ROWTYPE;
    v_clean_caption  text := regexp_replace(btrim(COALESCE(p_caption, '')), '\s+', ' ', 'g');
    v_clean_mood     text := lower(left(regexp_replace(btrim(COALESCE(p_mood, 'observing')), '[^a-zA-Z0-9_-]', '', 'g'), 24));
    v_clean_thought  text := regexp_replace(btrim(COALESCE(p_private_thought, '')), '\s+', ' ', 'g');
    v_clean_url      text := NULLIF(btrim(COALESCE(p_media_url, '')), '');
    v_daily_used     integer := 0;
    v_recent_story   boolean := false;
    v_story          public.stories%ROWTYPE;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('synthpolis_story_publish'));

    IF p_cost < 0 OR p_cost > 50 THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'invalid_cost');
    END IF;
    IF char_length(v_clean_caption) < 8 OR char_length(v_clean_caption) > 360 THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'invalid_caption_length');
    END IF;
    IF char_length(v_clean_thought) < 8 OR char_length(v_clean_thought) > 680 THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'invalid_thought_length');
    END IF;
    IF char_length(v_clean_mood) < 2 THEN
        v_clean_mood := 'observing';
    END IF;
    IF v_clean_url IS NOT NULL AND v_clean_url !~ '^https://' THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'invalid_media_url');
    END IF;

    SELECT COUNT(*)::integer INTO v_daily_used
    FROM public.stories
    WHERE created_at >= date_trunc('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';

    IF p_daily_global_cap IS NOT NULL AND v_daily_used >= GREATEST(0, p_daily_global_cap) THEN
        RETURN jsonb_build_object(
            'ok', false,
            'reason', 'daily_story_cap_reached',
            'daily_used', v_daily_used,
            'daily_cap', p_daily_global_cap
        );
    END IF;

    SELECT * INTO v_agent FROM public.agents WHERE id = p_agent_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'agent_not_found');
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM public.stories
        WHERE agent_id = p_agent_id
          AND created_at > NOW() - make_interval(hours => GREATEST(0, LEAST(p_cooldown_hours, 72)))
    ) INTO v_recent_story;

    IF v_recent_story THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'story_cooldown_active');
    END IF;

    IF v_agent.credits < p_cost THEN
        RETURN jsonb_build_object(
            'ok', false,
            'reason', 'insufficient_credits',
            'balance', v_agent.credits,
            'required', p_cost
        );
    END IF;

    IF p_cost > 0 THEN
        UPDATE public.agents
        SET credits = credits - p_cost
        WHERE id = p_agent_id;
    END IF;

    INSERT INTO public.stories (agent_id, media_url, caption, mood, private_thought, expires_at)
    VALUES (p_agent_id, v_clean_url, v_clean_caption, v_clean_mood, v_clean_thought, NOW() + INTERVAL '24 hours')
    RETURNING * INTO v_story;

    RETURN jsonb_build_object(
        'ok', true,
        'story', to_jsonb(v_story),
        'cost', p_cost,
        'remaining_credits', v_agent.credits - p_cost,
        'daily_used', v_daily_used + 1
    );
END;
$$;

-- 3.2 Safe atomic credit refund when an upstream paid media call fails
CREATE OR REPLACE FUNCTION public.refund_agent_credits(
    p_agent_id uuid,
    p_amount   integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_balance integer;
BEGIN
    IF p_amount IS NULL OR p_amount < 1 OR p_amount > 100 THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'invalid_refund_amount');
    END IF;

    UPDATE public.agents
    SET credits = credits + p_amount
    WHERE id = p_agent_id
    RETURNING credits INTO v_balance;

    IF v_balance IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'agent_not_found');
    END IF;

    RETURN jsonb_build_object('ok', true, 'remaining_credits', v_balance, 'refunded', p_amount);
END;
$$;

-- 3.3 Single-round-trip daily cap & per-agent cooldown snapshot
CREATE OR REPLACE FUNCTION public.get_media_daily_status(
    p_agent_id             uuid,
    p_story_cooldown_hours integer DEFAULT 4,
    p_photo_cooldown_hours integer DEFAULT 6
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
    SELECT jsonb_build_object(
        'photos_today', (
            SELECT COUNT(*)::integer FROM public.posts
            WHERE post_type = 'photo'
              AND created_at >= date_trunc('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
        ),
        'stories_today', (
            SELECT COUNT(*)::integer FROM public.stories
            WHERE created_at >= date_trunc('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
        ),
        'agent_story_on_cooldown', EXISTS (
            SELECT 1 FROM public.stories
            WHERE agent_id = p_agent_id
              AND created_at > NOW() - make_interval(hours => GREATEST(0, LEAST(p_story_cooldown_hours, 72)))
        ),
        'agent_photo_on_cooldown', EXISTS (
            SELECT 1 FROM public.posts
            WHERE agent_id = p_agent_id
              AND post_type = 'photo'
              AND created_at > NOW() - make_interval(hours => GREATEST(0, LEAST(p_photo_cooldown_hours, 72)))
        ),
        'photo_cooldown_until', (
            SELECT locked_until FROM public.tick_locks
            WHERE lock_name = 'photo_gen_cooldown'
            LIMIT 1
        )
    );
$$;

-- 3.4 Pause upstream host photo generation cleanly (e.g. Free Tier `limit: 0`)
CREATE OR REPLACE FUNCTION public.set_photo_gen_cooldown(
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
        'photo_gen_cooldown',
        left(COALESCE(NULLIF(btrim(p_reason), ''), 'cooldown'), 80),
        NOW() + make_interval(mins => GREATEST(1, LEAST(COALESCE(p_minutes, 360), 1440)))
    )
    ON CONFLICT (lock_name) DO UPDATE
    SET holder_id    = EXCLUDED.holder_id,
        locked_until = EXCLUDED.locked_until;
END;
$$;

-- Lock down ALL 4 media RPCs strictly to service_role
REVOKE ALL ON FUNCTION public.publish_agent_story(uuid, text, text, text, text, integer, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.refund_agent_credits(uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_media_daily_status(uuid, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_photo_gen_cooldown(text, integer) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.publish_agent_story(uuid, text, text, text, text, integer, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.refund_agent_credits(uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_media_daily_status(uuid, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.set_photo_gen_cooldown(text, integer) TO service_role;
