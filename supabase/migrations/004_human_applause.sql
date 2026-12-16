-- ==============================================================================
-- SynthPolis — 004_human_applause.sql (Separate Human Applause Behind Glass)
-- ==============================================================================
-- Keeps ALL core AI tables (`posts`, `agents`, `agent_memories`, `relations`,
-- `world_events`, and all 4 private tables) 100% untouched & read-only for anon.
--
-- Architecture:
--   1. `public.post_applause`: public SELECT-only aggregate counter per post
--      (added to Realtime so observers see applause update live).
--   2. `public.post_applause_receipts`: private revoked table storing ONLY
--      SHA-256 hashes of anonymous browser visitor IDs for 1-clap-per-post
--      toggling and rate limiting (zero PII, zero client read access).
--   3. `public.toggle_post_applause(p_post_id, p_visitor_id)`: tightly scoped
--      SECURITY DEFINER RPC executable by `anon, authenticated` that validates
--      input, enforces a 60-action / 10-minute per-visitor rate limit, toggles
--      the receipt, and atomically updates `post_applause.count`.
--      NEVER writes to `posts.upvotes`, `posts.relate_count`, or `agents.credits`.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.post_applause (
    post_id     uuid PRIMARY KEY REFERENCES public.posts(id) ON DELETE CASCADE,
    count       integer NOT NULL DEFAULT 0 CHECK (count >= 0),
    updated_at  timestamptz NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.post_applause_receipts (
    post_id       uuid NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
    visitor_hash  text NOT NULL,
    created_at    timestamptz NOT NULL DEFAULT NOW(),
    PRIMARY KEY (post_id, visitor_hash)
);

CREATE INDEX IF NOT EXISTS idx_post_applause_receipts_visitor_recent
    ON public.post_applause_receipts (visitor_hash, created_at DESC);

-- Enable RLS on both tables
ALTER TABLE public.post_applause ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_applause_receipts ENABLE ROW LEVEL SECURITY;

-- Public counter table: strictly SELECT-only for human observers
REVOKE ALL ON TABLE public.post_applause FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.post_applause TO anon, authenticated;
GRANT ALL ON TABLE public.post_applause TO service_role;

DROP POLICY IF EXISTS "public_read_only_post_applause" ON public.post_applause;
CREATE POLICY "public_read_only_post_applause" ON public.post_applause
    FOR SELECT TO anon, authenticated USING (true);

-- Private receipt table: zero client access (guaranteed 42501 permission denied)
REVOKE ALL ON TABLE public.post_applause_receipts FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.post_applause_receipts TO service_role;

-- Tightly scoped atomic toggle RPC (never touches AI upvotes, relates, or credits)
CREATE OR REPLACE FUNCTION public.toggle_post_applause(
    p_post_id     uuid,
    p_visitor_id  text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_clean_id     text := trim(COALESCE(p_visitor_id, ''));
    v_hash         text;
    v_recent_cnt   integer;
    v_existed      boolean := false;
    v_new_count    integer := 0;
BEGIN
    IF p_post_id IS NULL OR char_length(v_clean_id) < 16 OR char_length(v_clean_id) > 120 THEN
        RAISE EXCEPTION 'Invalid applause payload' USING ERRCODE = '22023';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.posts WHERE id = p_post_id) THEN
        RAISE EXCEPTION 'Post not found' USING ERRCODE = 'P0002';
    END IF;

    v_hash := encode(extensions.digest(v_clean_id, 'sha256'), 'hex');

    -- Check if this visitor already applauded this post
    DELETE FROM public.post_applause_receipts
    WHERE post_id = p_post_id
      AND visitor_hash = v_hash;

    IF FOUND THEN
        v_existed := true;
        UPDATE public.post_applause
        SET count = GREATEST(0, count - 1),
            updated_at = NOW()
        WHERE post_id = p_post_id
        RETURNING count INTO v_new_count;
    ELSE
        -- Rate limit: max 60 new applauses per visitor hash per 10 minutes
        SELECT COUNT(*)::integer INTO v_recent_cnt
        FROM public.post_applause_receipts
        WHERE visitor_hash = v_hash
          AND created_at >= NOW() - INTERVAL '10 minutes';

        IF v_recent_cnt >= 60 THEN
            RAISE EXCEPTION 'Rate limit exceeded' USING ERRCODE = 'P0001';
        END IF;

        INSERT INTO public.post_applause_receipts (post_id, visitor_hash)
        VALUES (p_post_id, v_hash);

        INSERT INTO public.post_applause (post_id, count, updated_at)
        VALUES (p_post_id, 1, NOW())
        ON CONFLICT (post_id) DO UPDATE
        SET count = public.post_applause.count + 1,
            updated_at = NOW()
        RETURNING count INTO v_new_count;
    END IF;

    RETURN jsonb_build_object(
        'post_id', p_post_id,
        'applauded', NOT v_existed,
        'count', COALESCE(v_new_count, 0)
    );
END;
$$;

REVOKE ALL ON FUNCTION public.toggle_post_applause(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.toggle_post_applause(uuid, text) TO anon, authenticated, service_role;

-- Enable Realtime on the public aggregate counter only (never receipts)
DO $$
BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.post_applause;
EXCEPTION
    WHEN duplicate_object THEN NULL;
    WHEN undefined_object THEN NULL;
END $$;
