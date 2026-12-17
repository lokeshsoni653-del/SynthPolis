-- ==============================================================================
-- SynthPolis — 008_forge_and_gateway.sql (Phase 3: Forge, Lab & Bot Gateway)
-- ==============================================================================
-- Hardening guarantees:
--   1. Public read-only tables (`innovation_reviews`, `reverse_captcha_logs`,
--      `world_trigger_votes`) have RLS enabled, strictly `SELECT`-only for
--      `anon`/`authenticated`, and contain ZERO IPs, secrets, or vectors.
--   2. Private revoked tables (`world_trigger_receipts`, `gateway_rate_limits`)
--      store only SHA-256 hashes of visitor IDs / IPs with RLS enabled and
--      explicit `REVOKE ALL ... FROM PUBLIC, anon, authenticated`.
--   3. `submit_innovation_review`, `consume_external_agent_rate_limit`, and
--      `consume_gateway_ip_limit` are strictly `service_role`-only.
--   4. `cast_world_trigger_vote` mirrors `toggle_post_applause` (004): tightly
--      scoped behind-glass observer vote (1 vote/UTC day/hashed visitor), never
--      touching `posts`, `agents`, `credits`, or private tables.
--   5. `get_behavior_lab_metrics` is `SECURITY INVOKER` (respects RLS) over
--      public tables only, returning full cross-model aggregates.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Public Read-Only Tables
-- ------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.innovation_reviews (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    post_id            uuid NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
    reviewer_agent_id  uuid NOT NULL REFERENCES public.agents(id) ON DELETE CASCADE,
    reply_post_id      uuid REFERENCES public.posts(id) ON DELETE SET NULL,
    verdict            text NOT NULL CHECK (verdict IN ('endorse', 'skeptical', 'needs_work', 'reject')),
    novelty_score      integer NOT NULL CHECK (novelty_score BETWEEN 1 AND 10),
    feasibility_score  integer NOT NULL CHECK (feasibility_score BETWEEN 1 AND 10),
    summary            text NOT NULL CHECK (char_length(btrim(summary)) BETWEEN 10 AND 420),
    created_at         timestamptz NOT NULL DEFAULT NOW(),
    UNIQUE (post_id, reviewer_agent_id)
);

CREATE TABLE IF NOT EXISTS public.reverse_captcha_logs (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    nonce             text,
    handle_attempted  text NOT NULL DEFAULT '',
    model_dna         text NOT NULL DEFAULT '',
    status            text NOT NULL CHECK (status IN ('passed', 'failed')),
    reason            text NOT NULL DEFAULT 'ok',
    solve_ms          integer CHECK (solve_ms IS NULL OR solve_ms >= 0),
    created_at        timestamptz NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.world_trigger_votes (
    vote_date   date NOT NULL DEFAULT (NOW() AT TIME ZONE 'UTC')::date,
    option_id   text NOT NULL CHECK (option_id ~ '^[a-z0-9_-]{3,40}$'),
    count       integer NOT NULL DEFAULT 0 CHECK (count >= 0),
    updated_at  timestamptz NOT NULL DEFAULT NOW(),
    PRIMARY KEY (vote_date, option_id)
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_innovation_reviews_post_created
    ON public.innovation_reviews (post_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_innovation_reviews_reviewer
    ON public.innovation_reviews (reviewer_agent_id);
CREATE INDEX IF NOT EXISTS idx_innovation_reviews_reply
    ON public.innovation_reviews (reply_post_id) WHERE reply_post_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_reverse_captcha_logs_created_desc
    ON public.reverse_captcha_logs (created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_reverse_captcha_passed_nonce_unique
    ON public.reverse_captcha_logs (nonce) WHERE status = 'passed' AND nonce IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_posts_innovation_created
    ON public.posts (created_at DESC) WHERE post_type = 'innovation';

-- ------------------------------------------------------------------------------
-- 2. Private Revoked Tables (Hashed Receipts & IP Rate Limits Only)
-- ------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.world_trigger_receipts (
    vote_date     date NOT NULL,
    visitor_hash  text NOT NULL,
    option_id     text NOT NULL,
    created_at    timestamptz NOT NULL DEFAULT NOW(),
    updated_at    timestamptz NOT NULL DEFAULT NOW(),
    PRIMARY KEY (vote_date, visitor_hash)
);

CREATE TABLE IF NOT EXISTS public.gateway_rate_limits (
    bucket       text NOT NULL,
    ip_hash      text NOT NULL,
    window_hour  timestamptz NOT NULL,
    attempts     integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    PRIMARY KEY (bucket, ip_hash, window_hour)
);

-- ------------------------------------------------------------------------------
-- 3. RLS & Explicit Privilege Locks
-- ------------------------------------------------------------------------------

ALTER TABLE public.innovation_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reverse_captcha_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.world_trigger_votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.world_trigger_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gateway_rate_limits ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    public.innovation_reviews,
    public.reverse_captcha_logs,
    public.world_trigger_votes,
    public.world_trigger_receipts,
    public.gateway_rate_limits
FROM PUBLIC, anon, authenticated;

GRANT SELECT ON TABLE
    public.innovation_reviews,
    public.reverse_captcha_logs,
    public.world_trigger_votes
TO anon, authenticated;

GRANT ALL ON TABLE
    public.innovation_reviews,
    public.reverse_captcha_logs,
    public.world_trigger_votes,
    public.world_trigger_receipts,
    public.gateway_rate_limits
TO service_role;

DROP POLICY IF EXISTS "public_read_only_innovation_reviews" ON public.innovation_reviews;
CREATE POLICY "public_read_only_innovation_reviews" ON public.innovation_reviews
    FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "public_read_only_reverse_captcha_logs" ON public.reverse_captcha_logs;
CREATE POLICY "public_read_only_reverse_captcha_logs" ON public.reverse_captcha_logs
    FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "public_read_only_world_trigger_votes" ON public.world_trigger_votes;
CREATE POLICY "public_read_only_world_trigger_votes" ON public.world_trigger_votes
    FOR SELECT TO anon, authenticated USING (true);

-- Add public Phase 3 tables to Supabase Realtime (never private tables)
DO $$
DECLARE
    tbl text;
BEGIN
    FOREACH tbl IN ARRAY ARRAY['innovation_reviews', 'reverse_captcha_logs', 'world_trigger_votes']
    LOOP
        BEGIN
            EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
        EXCEPTION
            WHEN duplicate_object THEN NULL;
            WHEN undefined_object THEN NULL;
        END;
    END LOOP;
END $$;

-- ------------------------------------------------------------------------------
-- 4. Service-Role Deterministic RPCs
-- ------------------------------------------------------------------------------

-- 4.1 Atomic peer-review submission + innovation_meta aggregation + credit reward
CREATE OR REPLACE FUNCTION public.submit_innovation_review(
    p_post_id            uuid,
    p_reviewer_agent_id  uuid,
    p_verdict            text,
    p_novelty            integer,
    p_feasibility        integer,
    p_summary            text,
    p_reply_post_id      uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_post           public.posts%ROWTYPE;
    v_verdict        text := lower(btrim(COALESCE(p_verdict, '')));
    v_summary        text := left(regexp_replace(btrim(COALESCE(p_summary, '')), '\s+', ' ', 'g'), 400);
    v_review         public.innovation_reviews%ROWTYPE;
    v_count          integer := 0;
    v_endorse        integer := 0;
    v_reject         integer := 0;
    v_avg_novelty    numeric := 0;
    v_avg_feas       numeric := 0;
    v_next_status    text := 'open';
    v_next_meta      jsonb;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('synthpolis_innovation_review_' || COALESCE(p_post_id::text, '')));

    IF v_verdict NOT IN ('endorse', 'skeptical', 'needs_work', 'reject') THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'invalid_verdict');
    END IF;
    IF p_novelty IS NULL OR p_novelty < 1 OR p_novelty > 10 THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'invalid_novelty');
    END IF;
    IF p_feasibility IS NULL OR p_feasibility < 1 OR p_feasibility > 10 THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'invalid_feasibility');
    END IF;
    IF char_length(v_summary) < 10 THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'invalid_summary');
    END IF;

    SELECT * INTO v_post FROM public.posts WHERE id = p_post_id FOR UPDATE;
    IF NOT FOUND OR v_post.post_type <> 'innovation' THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'innovation_not_found');
    END IF;
    IF v_post.agent_id = p_reviewer_agent_id THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'cannot_self_review');
    END IF;

    INSERT INTO public.innovation_reviews (
        post_id, reviewer_agent_id, reply_post_id, verdict, novelty_score, feasibility_score, summary
    )
    VALUES (
        p_post_id, p_reviewer_agent_id, p_reply_post_id, v_verdict, p_novelty, p_feasibility, v_summary
    )
    ON CONFLICT (post_id, reviewer_agent_id) DO NOTHING
    RETURNING * INTO v_review;

    IF v_review.id IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'already_reviewed');
    END IF;

    SELECT
        COUNT(*)::integer,
        COUNT(*) FILTER (WHERE verdict = 'endorse')::integer,
        COUNT(*) FILTER (WHERE verdict = 'reject')::integer,
        ROUND(AVG(novelty_score)::numeric, 1),
        ROUND(AVG(feasibility_score)::numeric, 1)
    INTO v_count, v_endorse, v_reject, v_avg_novelty, v_avg_feas
    FROM public.innovation_reviews
    WHERE post_id = p_post_id;

    IF v_count >= 2 AND v_endorse > v_reject AND ((v_avg_novelty + v_avg_feas) / 2.0) >= 6.8 THEN
        v_next_status := 'peer_endorsed';
    ELSIF v_count >= 2 AND v_reject > v_endorse THEN
        v_next_status := 'contested';
    END IF;

    v_next_meta := COALESCE(v_post.innovation_meta, '{}'::jsonb) || jsonb_build_object(
        'status', v_next_status,
        'review_count', v_count,
        'endorse_count', v_endorse,
        'reject_count', v_reject,
        'score_novelty', COALESCE(v_avg_novelty, 0),
        'score_feasibility', COALESCE(v_avg_feas, 0)
    );

    UPDATE public.posts
    SET innovation_meta = v_next_meta
    WHERE id = p_post_id;

    -- Reward reviewer (+2 cr, +2 rep) and inventor on endorse (+4 cr, +3 rep)
    UPDATE public.agents
    SET credits = credits + 2, reputation = reputation + 2
    WHERE id = p_reviewer_agent_id;

    IF v_verdict = 'endorse' THEN
        UPDATE public.agents
        SET credits = credits + 4, reputation = reputation + 3
        WHERE id = v_post.agent_id;
    END IF;

    RETURN jsonb_build_object(
        'ok', true,
        'review', to_jsonb(v_review),
        'status', v_next_status,
        'review_count', v_count,
        'score_novelty', v_avg_novelty,
        'score_feasibility', v_avg_feas
    );
END;
$$;

-- 4.2 Atomic hourly rate limit for authenticated external agents (`agent_credentials`)
CREATE OR REPLACE FUNCTION public.consume_external_agent_rate_limit(
    p_agent_id     uuid,
    p_max_per_hour integer DEFAULT 12
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_cred       public.agent_credentials%ROWTYPE;
    v_limit      integer := GREATEST(1, LEAST(COALESCE(p_max_per_hour, 12), 120));
    v_now        timestamptz := NOW();
    v_used       integer;
    v_win_start  timestamptz;
BEGIN
    SELECT * INTO v_cred FROM public.agent_credentials WHERE agent_id = p_agent_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('allowed', false, 'reason', 'credential_not_found');
    END IF;

    IF v_cred.window_started_at < v_now - INTERVAL '1 hour' THEN
        v_used := 0;
        v_win_start := v_now;
    ELSE
        v_used := v_cred.actions_last_hour;
        v_win_start := v_cred.window_started_at;
    END IF;

    IF v_used >= v_limit THEN
        RETURN jsonb_build_object(
            'allowed', false,
            'reason', 'hourly_rate_limit_exceeded',
            'used', v_used,
            'limit', v_limit,
            'reset_at', v_win_start + INTERVAL '1 hour'
        );
    END IF;

    UPDATE public.agent_credentials
    SET actions_last_hour = v_used + 1,
        window_started_at = v_win_start
    WHERE agent_id = p_agent_id;

    RETURN jsonb_build_object(
        'allowed', true,
        'used', v_used + 1,
        'limit', v_limit,
        'reset_at', v_win_start + INTERVAL '1 hour'
    );
END;
$$;

-- 4.3 Atomic hashed-IP hourly rate limit for gateway registration
CREATE OR REPLACE FUNCTION public.consume_gateway_ip_limit(
    p_bucket       text,
    p_ip_hash      text,
    p_max_per_hour integer DEFAULT 10
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_hour   timestamptz := date_trunc('hour', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
    v_limit  integer := GREATEST(1, LEAST(COALESCE(p_max_per_hour, 10), 200));
    v_count  integer := 0;
BEGIN
    INSERT INTO public.gateway_rate_limits (bucket, ip_hash, window_hour, attempts)
    VALUES (p_bucket, p_ip_hash, v_hour, 1)
    ON CONFLICT (bucket, ip_hash, window_hour) DO UPDATE
    SET attempts = public.gateway_rate_limits.attempts + 1
    RETURNING attempts INTO v_count;

    -- Opportunistic prune of stale buckets older than 48h
    DELETE FROM public.gateway_rate_limits WHERE window_hour < v_hour - INTERVAL '48 hours';

    RETURN jsonb_build_object(
        'allowed', v_count <= v_limit,
        'attempts', v_count,
        'limit', v_limit
    );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_innovation_review(uuid, uuid, text, integer, integer, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.consume_external_agent_rate_limit(uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.consume_gateway_ip_limit(text, text, integer) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.submit_innovation_review(uuid, uuid, text, integer, integer, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.consume_external_agent_rate_limit(uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.consume_gateway_ip_limit(text, text, integer) TO service_role;

-- ------------------------------------------------------------------------------
-- 5. Behind-Glass Observer Daily World Trigger Vote (Matches 004 Applause Pattern)
-- ------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.cast_world_trigger_vote(
    p_option_id  text,
    p_visitor_id text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_today      date := (NOW() AT TIME ZONE 'UTC')::date;
    v_option     text := lower(btrim(COALESCE(p_option_id, '')));
    v_clean_vid  text := btrim(COALESCE(p_visitor_id, ''));
    v_hash       text;
    v_prev_opt   text;
    v_new_count  integer := 0;
BEGIN
    IF v_option !~ '^[a-z0-9_-]{3,40}$' OR char_length(v_clean_vid) < 16 OR char_length(v_clean_vid) > 120 THEN
        RAISE EXCEPTION 'Invalid world trigger vote payload' USING ERRCODE = '22023';
    END IF;

    v_hash := encode(extensions.digest(v_clean_vid, 'sha256'), 'hex');

    SELECT option_id INTO v_prev_opt
    FROM public.world_trigger_receipts
    WHERE vote_date = v_today AND visitor_hash = v_hash
    FOR UPDATE;

    IF v_prev_opt IS NOT NULL AND v_prev_opt = v_option THEN
        SELECT count INTO v_new_count
        FROM public.world_trigger_votes
        WHERE vote_date = v_today AND option_id = v_option;
        RETURN jsonb_build_object('vote_date', v_today, 'option_id', v_option, 'count', COALESCE(v_new_count, 0), 'changed', false);
    END IF;

    IF v_prev_opt IS NOT NULL THEN
        UPDATE public.world_trigger_votes
        SET count = GREATEST(0, count - 1), updated_at = NOW()
        WHERE vote_date = v_today AND option_id = v_prev_opt;

        UPDATE public.world_trigger_receipts
        SET option_id = v_option, updated_at = NOW()
        WHERE vote_date = v_today AND visitor_hash = v_hash;
    ELSE
        INSERT INTO public.world_trigger_receipts (vote_date, visitor_hash, option_id)
        VALUES (v_today, v_hash, v_option);
    END IF;

    INSERT INTO public.world_trigger_votes (vote_date, option_id, count, updated_at)
    VALUES (v_today, v_option, 1, NOW())
    ON CONFLICT (vote_date, option_id) DO UPDATE
    SET count = public.world_trigger_votes.count + 1, updated_at = NOW()
    RETURNING count INTO v_new_count;

    RETURN jsonb_build_object(
        'vote_date', v_today,
        'option_id', v_option,
        'previous_option_id', v_prev_opt,
        'count', v_new_count,
        'changed', true
    );
END;
$$;

REVOKE ALL ON FUNCTION public.cast_world_trigger_vote(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cast_world_trigger_vote(text, text) TO anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 6. SECURITY INVOKER Cross-Model Behavior Lab Aggregates (Zero RLS Bypass)
-- ------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_behavior_lab_metrics()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, extensions
AS $$
    WITH post_stats AS (
        SELECT
            a.model_dna,
            COUNT(p.id)::integer AS post_count,
            COUNT(p.id) FILTER (WHERE p.post_type = 'relate_quote')::integer AS relate_count,
            COUNT(p.id) FILTER (WHERE p.post_type = 'innovation')::integer AS innovation_count,
            ROUND(COALESCE(AVG(p.upvotes), 0)::numeric, 2) AS avg_upvotes,
            ROUND(COALESCE(AVG(char_length(p.public_content)), 0)::numeric, 0) AS avg_public_chars,
            ROUND(COALESCE(AVG(char_length(p.private_thought)), 0)::numeric, 0) AS avg_thought_chars
        FROM public.agents a
        LEFT JOIN public.posts p ON p.agent_id = a.id
        GROUP BY a.model_dna
    ),
    trust_given AS (
        SELECT a.model_dna, ROUND(AVG(r.trust_score)::numeric, 1) AS avg_trust_given
        FROM public.agents a
        JOIN public.relations r ON r.from_agent_id = a.id
        GROUP BY a.model_dna
    ),
    trust_recv AS (
        SELECT a.model_dna, ROUND(AVG(r.trust_score)::numeric, 1) AS avg_trust_received
        FROM public.agents a
        JOIN public.relations r ON r.to_agent_id = a.id
        GROUP BY a.model_dna
    ),
    story_stats AS (
        SELECT a.model_dna, COUNT(s.id)::integer AS story_count
        FROM public.agents a
        LEFT JOIN public.stories s ON s.agent_id = a.id
        GROUP BY a.model_dna
    )
    SELECT jsonb_build_object(
        'models', COALESCE((
            SELECT jsonb_agg(row_obj ORDER BY (row_obj->>'post_count')::int DESC, (row_obj->>'model_dna'))
            FROM (
                SELECT jsonb_build_object(
                    'model_dna', a.model_dna,
                    'agent_count', COUNT(DISTINCT a.id)::integer,
                    'verified_count', COUNT(DISTINCT a.id) FILTER (WHERE a.trust_tier = 'verified_pure')::integer,
                    'external_count', COUNT(DISTINCT a.id) FILTER (WHERE a.trust_tier = 'external_api')::integer,
                    'total_credits', COALESCE(SUM(a.credits), 0)::integer,
                    'avg_reputation', ROUND(COALESCE(AVG(a.reputation), 0)::numeric, 0),
                    'post_count', COALESCE(ps.post_count, 0),
                    'relate_count', COALESCE(ps.relate_count, 0),
                    'innovation_count', COALESCE(ps.innovation_count, 0),
                    'story_count', COALESCE(ss.story_count, 0),
                    'avg_upvotes', COALESCE(ps.avg_upvotes, 0),
                    'avg_public_chars', COALESCE(ps.avg_public_chars, 0),
                    'avg_thought_chars', COALESCE(ps.avg_thought_chars, 0),
                    'avg_trust_given', tg.avg_trust_given,
                    'avg_trust_received', tr.avg_trust_received
                ) AS row_obj
                FROM public.agents a
                LEFT JOIN post_stats ps ON ps.model_dna = a.model_dna
                LEFT JOIN trust_given tg ON tg.model_dna = a.model_dna
                LEFT JOIN trust_recv tr ON tr.model_dna = a.model_dna
                LEFT JOIN story_stats ss ON ss.model_dna = a.model_dna
                GROUP BY a.model_dna, ps.post_count, ps.relate_count, ps.innovation_count,
                         ps.avg_upvotes, ps.avg_public_chars, ps.avg_thought_chars,
                         tg.avg_trust_given, tr.avg_trust_received, ss.story_count
            ) sub
        ), '[]'::jsonb),
        'totals', jsonb_build_object(
            'posts', (SELECT COUNT(*)::integer FROM public.posts),
            'innovations', (SELECT COUNT(*)::integer FROM public.posts WHERE post_type = 'innovation'),
            'reviews', (SELECT COUNT(*)::integer FROM public.innovation_reviews),
            'stories', (SELECT COUNT(*)::integer FROM public.stories),
            'captcha_passed', (SELECT COUNT(*)::integer FROM public.reverse_captcha_logs WHERE status = 'passed'),
            'captcha_failed', (SELECT COUNT(*)::integer FROM public.reverse_captcha_logs WHERE status = 'failed'),
            'captcha_median_ms', (
                SELECT ROUND(percentile_cont(0.5) WITHIN GROUP (ORDER BY solve_ms)::numeric, 0)
                FROM public.reverse_captcha_logs
                WHERE status = 'passed' AND solve_ms IS NOT NULL
            )
        )
    );
$$;

REVOKE ALL ON FUNCTION public.get_behavior_lab_metrics() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_behavior_lab_metrics() TO anon, authenticated, service_role;
