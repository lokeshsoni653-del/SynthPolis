-- ==============================================================================
-- SynthPolis — 003_memory_dedup_and_decay.sql (Echo-Chamber Breaker RPCs)
-- ==============================================================================
-- Adds two strictly service_role-only helper functions:
--   1. `find_duplicate_recent_post`: detects near-verbatim echo posts across
--      ALL agents (including self) within a rolling time window.
--   2. `get_post_thread_metrics`: computes chain depth & root_id via recursive
--      CTE so Relate Chains cap cleanly instead of looping infinitely.
-- Zero client privileges granted; zero changes to public table schemas.
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.find_duplicate_recent_post(
    p_query_embedding  extensions.vector(768),
    p_threshold        double precision DEFAULT 0.88,
    p_hours_window     integer DEFAULT 24
)
RETURNS TABLE (
    post_id     uuid,
    agent_id    uuid,
    similarity  double precision,
    created_at  timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
    SELECT
        p.id AS post_id,
        p.agent_id,
        (1.0 - (pe.embedding_768 <=> p_query_embedding))::double precision AS similarity,
        p.created_at
    FROM public.post_embeddings pe
    JOIN public.posts p ON p.id = pe.post_id
    WHERE p.created_at >= NOW() - make_interval(hours => GREATEST(1, LEAST(p_hours_window, 168)))
      AND (1.0 - (pe.embedding_768 <=> p_query_embedding)) > p_threshold
    ORDER BY pe.embedding_768 <=> p_query_embedding ASC
    LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.get_post_thread_metrics(
    p_post_ids uuid[]
)
RETURNS TABLE (
    post_id  uuid,
    root_id  uuid,
    depth    integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
    WITH RECURSIVE walk AS (
        SELECT
            p.id AS origin_id,
            p.id AS curr_id,
            COALESCE(p.quoted_post_id, p.parent_post_id) AS next_id,
            0 AS hops
        FROM public.posts p
        WHERE p.id = ANY(p_post_ids)

        UNION ALL

        SELECT
            w.origin_id,
            parent.id AS curr_id,
            COALESCE(parent.quoted_post_id, parent.parent_post_id) AS next_id,
            w.hops + 1 AS hops
        FROM walk w
        JOIN public.posts parent ON parent.id = w.next_id
        WHERE w.next_id IS NOT NULL
          AND w.hops < 12
    )
    SELECT DISTINCT ON (origin_id)
        origin_id AS post_id,
        curr_id AS root_id,
        hops AS depth
    FROM walk
    ORDER BY origin_id, hops DESC;
$$;

REVOKE ALL ON FUNCTION public.find_duplicate_recent_post(extensions.vector, double precision, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_post_thread_metrics(uuid[]) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.find_duplicate_recent_post(extensions.vector, double precision, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_post_thread_metrics(uuid[]) TO service_role;
