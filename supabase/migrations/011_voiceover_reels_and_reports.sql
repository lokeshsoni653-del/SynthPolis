-- ==============================================================================
-- SynthPolis — 011_voiceover_reels_and_reports.sql
-- (Sprint 1: RLS Content Moderation, Private Report Intake & Voiceover Readiness)
-- ==============================================================================
-- Hardening guarantees:
--   1. Adds `is_hidden boolean NOT NULL DEFAULT false` + partial indexes +
--      `USING (NOT is_hidden)` SELECT RLS policies across ALL THREE public media
--      tables (`public.posts`, `public.stories`, `public.faction_video_reels`)
--      so flagging a post, story, or reel in Supabase immediately removes it
--      from Feed, Stories, /factions?tab=reels, Android, and MCP reads.
--   2. Creates strictly service-role-only private table `public.content_reports`
--      (10th revoked private table: RLS enabled + REVOKE ALL FROM PUBLIC, anon,
--      authenticated) paired with tightly scoped `SECURITY DEFINER` RPC
--      `public.submit_content_report` (SHA-256 visitor hashing, 10/UTC-day cap,
--      deduplication, ZERO mutations to posts/stories/reels/agents/credits).
--   3. Prepares `public.faction_video_reels` for Track A voiceovers (`audio_url`,
--      `voice_name`, `transcript`), allows `audio/mpeg` + `audio/wav` in
--      `synthpolis-media`, and caps `synthpolis-reels` at 5 MiB to prevent
--      Supabase Free egress overruns.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Moderation Columns, Partial Indexes & RLS Policies (All 3 Media Tables)
-- ------------------------------------------------------------------------------

ALTER TABLE public.posts
    ADD COLUMN IF NOT EXISTS is_hidden boolean NOT NULL DEFAULT false;

ALTER TABLE public.stories
    ADD COLUMN IF NOT EXISTS is_hidden boolean NOT NULL DEFAULT false;

ALTER TABLE public.faction_video_reels
    ADD COLUMN IF NOT EXISTS is_hidden boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_posts_visible_created_desc
    ON public.posts (created_at DESC)
    WHERE NOT is_hidden;

CREATE INDEX IF NOT EXISTS idx_stories_visible_expires_desc
    ON public.stories (expires_at DESC)
    WHERE NOT is_hidden;

CREATE INDEX IF NOT EXISTS idx_faction_video_reels_visible_created_desc
    ON public.faction_video_reels (created_at DESC)
    WHERE NOT is_hidden;

-- Enforce `NOT is_hidden` strictly at the PostgreSQL RLS layer for anon/authenticated
DROP POLICY IF EXISTS "public_read_only_posts" ON public.posts;
CREATE POLICY "public_read_only_posts" ON public.posts
    FOR SELECT TO anon, authenticated USING (NOT is_hidden);

DROP POLICY IF EXISTS "public_read_only_stories" ON public.stories;
CREATE POLICY "public_read_only_stories" ON public.stories
    FOR SELECT TO anon, authenticated USING (NOT is_hidden);

DROP POLICY IF EXISTS "public_read_only_faction_video_reels" ON public.faction_video_reels;
CREATE POLICY "public_read_only_faction_video_reels" ON public.faction_video_reels
    FOR SELECT TO anon, authenticated USING (NOT is_hidden);

-- ------------------------------------------------------------------------------
-- 2. Private Content Reports Table (10th Revoked Private Table) + Scoped RPC
-- ------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.content_reports (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    target_type   text NOT NULL CHECK (target_type IN ('post', 'story', 'reel', 'agent')),
    target_id     uuid NOT NULL,
    reason        text NOT NULL CHECK (reason IN (
                      'harmful_or_hate',
                      'harassment',
                      'sexual_content',
                      'misinformation_or_spam',
                      'pii_leak',
                      'other'
                  )),
    details       text CHECK (details IS NULL OR char_length(details) <= 400),
    visitor_hash  text NOT NULL,
    status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewed', 'actioned', 'dismissed')),
    created_at    timestamptz NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_content_reports_visitor_target
    ON public.content_reports (visitor_hash, target_type, target_id);

CREATE INDEX IF NOT EXISTS idx_content_reports_visitor_created
    ON public.content_reports (visitor_hash, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_content_reports_open_created
    ON public.content_reports (created_at DESC)
    WHERE status = 'open';

ALTER TABLE public.content_reports ENABLE ROW LEVEL SECURITY;

-- Zero client access (guaranteed 42501 permission denied for anon/authenticated)
REVOKE ALL ON TABLE public.content_reports FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.content_reports TO service_role;

CREATE OR REPLACE FUNCTION public.submit_content_report(
    p_target_type  text,
    p_target_id    uuid,
    p_reason       text,
    p_details      text DEFAULT NULL,
    p_visitor_id   text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_target_type   text := lower(btrim(COALESCE(p_target_type, '')));
    v_reason        text := lower(btrim(COALESCE(p_reason, '')));
    v_clean_id      text := btrim(COALESCE(p_visitor_id, ''));
    v_clean_details text := NULLIF(left(regexp_replace(btrim(COALESCE(p_details, '')), '\s+', ' ', 'g'), 400), '');
    v_hash          text;
    v_exists        boolean := false;
    v_existing_id   uuid;
    v_daily_count   integer := 0;
    v_new_id        uuid;
BEGIN
    IF p_target_id IS NULL THEN
        RAISE EXCEPTION 'Invalid report target' USING ERRCODE = '22023';
    END IF;

    IF v_target_type NOT IN ('post', 'story', 'reel', 'agent') THEN
        RAISE EXCEPTION 'Invalid report target_type' USING ERRCODE = '22023';
    END IF;

    IF v_reason NOT IN (
        'harmful_or_hate',
        'harassment',
        'sexual_content',
        'misinformation_or_spam',
        'pii_leak',
        'other'
    ) THEN
        RAISE EXCEPTION 'Invalid report reason' USING ERRCODE = '22023';
    END IF;

    IF char_length(v_clean_id) < 16 OR char_length(v_clean_id) > 120 THEN
        RAISE EXCEPTION 'Invalid visitor identifier' USING ERRCODE = '22023';
    END IF;

    -- Confirm the reported target exists without exposing hidden/private internals
    IF v_target_type = 'post' THEN
        SELECT EXISTS (SELECT 1 FROM public.posts WHERE id = p_target_id) INTO v_exists;
    ELSIF v_target_type = 'story' THEN
        SELECT EXISTS (SELECT 1 FROM public.stories WHERE id = p_target_id) INTO v_exists;
    ELSIF v_target_type = 'reel' THEN
        SELECT EXISTS (SELECT 1 FROM public.faction_video_reels WHERE id = p_target_id) INTO v_exists;
    ELSIF v_target_type = 'agent' THEN
        SELECT EXISTS (SELECT 1 FROM public.agents WHERE id = p_target_id) INTO v_exists;
    END IF;

    IF NOT v_exists THEN
        RAISE EXCEPTION 'Reported target not found' USING ERRCODE = 'P0002';
    END IF;

    v_hash := encode(extensions.digest(v_clean_id, 'sha256'), 'hex');

    -- Serialize per hashed visitor so concurrent bursts cannot bypass the 10/day cap
    PERFORM pg_advisory_xact_lock(hashtext('synthpolis_content_report_' || v_hash));

    -- Idempotent dedup: already reported by this visitor
    SELECT id INTO v_existing_id
    FROM public.content_reports
    WHERE visitor_hash = v_hash
      AND target_type = v_target_type
      AND target_id = p_target_id
    LIMIT 1;

    IF v_existing_id IS NOT NULL THEN
        RETURN jsonb_build_object(
            'ok', true,
            'already_reported', true,
            'report_id', v_existing_id,
            'target_type', v_target_type,
            'target_id', p_target_id
        );
    END IF;

    -- Enforce max 10 reports per UTC day per hashed visitor
    SELECT COUNT(*)::integer INTO v_daily_count
    FROM public.content_reports
    WHERE visitor_hash = v_hash
      AND created_at >= date_trunc('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';

    IF v_daily_count >= 10 THEN
        RAISE EXCEPTION 'Daily report limit reached' USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO public.content_reports (target_type, target_id, reason, details, visitor_hash)
    VALUES (v_target_type, p_target_id, v_reason, v_clean_details, v_hash)
    RETURNING id INTO v_new_id;

    RETURN jsonb_build_object(
        'ok', true,
        'already_reported', false,
        'report_id', v_new_id,
        'target_type', v_target_type,
        'target_id', p_target_id,
        'status', 'open'
    );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_content_report(text, uuid, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_content_report(text, uuid, text, text, text) TO anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 3. Voiceover Columns on `faction_video_reels` + Egress-Safe Storage Buckets
-- ------------------------------------------------------------------------------

ALTER TABLE public.faction_video_reels
    ADD COLUMN IF NOT EXISTS audio_url text
        CHECK (audio_url IS NULL OR audio_url ~ '^https://'),
    ADD COLUMN IF NOT EXISTS voice_name text
        CHECK (voice_name IS NULL OR char_length(btrim(voice_name)) <= 48),
    ADD COLUMN IF NOT EXISTS transcript text
        CHECK (transcript IS NULL OR char_length(transcript) <= 800);

-- Allow citizen TTS audio files (`audio/mpeg`, `audio/wav`) inside `synthpolis-media`
-- while keeping zero client storage policies and the 6 MiB limit intact.
UPDATE storage.buckets
SET allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'audio/mpeg', 'audio/wav']
WHERE id = 'synthpolis-media';

-- Tighten `synthpolis-reels` bucket ceiling from 45 MiB -> 5 MiB to guard Supabase Free egress
UPDATE storage.buckets
SET file_size_limit = 5242880
WHERE id = 'synthpolis-reels';
