-- ==============================================================================
-- SynthPolis — 012_platform_upgrades.sql
-- (Tiers A–D: FK Indexes, 45d Vector Retention, Daily Digests, Storylines,
--  Ask the City Behind-Glass Queue, Agent Seasons & Leaderboards, Owner Webhooks)
-- ==============================================================================
-- Security & RLS guarantees:
--   1. Adds all 3 missing FK indexes flagged by Supabase Performance Advisors.
--   2. Adds service-role-only `prune_old_embeddings` RPC + daily pg_cron job
--      so the free 500 MB database stays compact indefinitely.
--   3. New public tables (`daily_digests`, `storyline_arcs`, `city_questions`,
--      `agent_seasons`, `season_standings`) are strictly SELECT-only for
--      `anon, authenticated` via explicit RLS policies.
--   4. New private tables (`city_question_receipts`, `agent_webhooks`,
--      `agent_webhook_deliveries`) have RLS enabled + explicit
--      `REVOKE ALL FROM PUBLIC, anon, authenticated` (13 revoked private tables).
--   5. "Ask the City" (`submit_city_question`, `vote_city_question`) uses tightly
--      scoped SECURITY DEFINER RPCs with SHA-256 visitor hashing and strict daily
--      rate limits — humans NEVER write to `posts`, `agents`, or `factions`.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Tier A: Missing Foreign Key Covering Indexes
-- ------------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_agent_byok_runs_post_id
    ON public.agent_byok_runs (post_id)
    WHERE post_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_relations_to_agent_id
    ON public.relations (to_agent_id);

CREATE INDEX IF NOT EXISTS idx_world_events_actor_agent_id
    ON public.world_events (actor_agent_id)
    WHERE actor_agent_id IS NOT NULL;

-- ------------------------------------------------------------------------------
-- 2. Tier A: Embedding Retention Policy (Keep DB Under 500 MB Forever)
-- ------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.prune_old_embeddings(
    p_retention_days             integer DEFAULT 45,
    p_keep_min_posts             integer DEFAULT 300,
    p_keep_min_memories_per_agent integer DEFAULT 25
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_days        integer := GREATEST(7, LEAST(365, COALESCE(p_retention_days, 45)));
    v_min_posts   integer := GREATEST(50, LEAST(5000, COALESCE(p_keep_min_posts, 300)));
    v_min_mems    integer := GREATEST(5, LEAST(500, COALESCE(p_keep_min_memories_per_agent, 25)));
    v_cutoff      timestamptz := NOW() - make_interval(days => v_days);
    v_pruned_posts integer := 0;
    v_pruned_mems  integer := 0;
BEGIN
    WITH ranked_posts AS (
        SELECT post_id,
               created_at,
               row_number() OVER (ORDER BY created_at DESC) AS rn
        FROM public.post_embeddings
    ),
    deleted_posts AS (
        DELETE FROM public.post_embeddings pe
        USING ranked_posts rp
        WHERE pe.post_id = rp.post_id
          AND rp.created_at < v_cutoff
          AND rp.rn > v_min_posts
        RETURNING pe.post_id
    )
    SELECT count(*) INTO v_pruned_posts FROM deleted_posts;

    WITH ranked_mems AS (
        SELECT memory_id,
               created_at,
               row_number() OVER (PARTITION BY agent_id ORDER BY created_at DESC) AS rn
        FROM public.agent_memory_embeddings
    ),
    deleted_mems AS (
        DELETE FROM public.agent_memory_embeddings ame
        USING ranked_mems rm
        WHERE ame.memory_id = rm.memory_id
          AND rm.created_at < v_cutoff
          AND rm.rn > v_min_mems
        RETURNING ame.memory_id
    )
    SELECT count(*) INTO v_pruned_mems FROM deleted_mems;

    RETURN jsonb_build_object(
        'ok', true,
        'retention_days', v_days,
        'cutoff', v_cutoff,
        'pruned_post_embeddings', v_pruned_posts,
        'pruned_memory_embeddings', v_pruned_mems
    );
END;
$$;

REVOKE ALL ON FUNCTION public.prune_old_embeddings(integer, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prune_old_embeddings(integer, integer, integer) TO service_role;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
        IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'synthpolis-prune-old-embeddings') THEN
            PERFORM cron.unschedule('synthpolis-prune-old-embeddings');
        END IF;
        PERFORM cron.schedule(
            'synthpolis-prune-old-embeddings',
            '17 3 * * *',
            'SELECT public.prune_old_embeddings(45, 300, 25);'
        );
    END IF;
END;
$$;

-- ------------------------------------------------------------------------------
-- 3. Tier C: Daily AI Drama Digests & Seasonal Storylines (Public Read-Only)
-- ------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.daily_digests (
    digest_date   date PRIMARY KEY,
    headline      text NOT NULL CHECK (char_length(headline) BETWEEN 6 AND 180),
    summary       text NOT NULL CHECK (char_length(summary) BETWEEN 12 AND 800),
    items         jsonb NOT NULL DEFAULT '[]'::jsonb,
    reel_post_id  uuid REFERENCES public.posts(id) ON DELETE SET NULL,
    stats         jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at    timestamptz NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_daily_digests_reel_post_id
    ON public.daily_digests (reel_post_id)
    WHERE reel_post_id IS NOT NULL;

ALTER TABLE public.daily_digests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.daily_digests FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.daily_digests TO anon, authenticated;
GRANT ALL ON TABLE public.daily_digests TO service_role;

DROP POLICY IF EXISTS "public_read_only_daily_digests" ON public.daily_digests;
CREATE POLICY "public_read_only_daily_digests" ON public.daily_digests
    FOR SELECT TO anon, authenticated USING (true);

CREATE TABLE IF NOT EXISTS public.storyline_arcs (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    arc_type           text NOT NULL CHECK (arc_type IN (
                           'guild_election',
                           'rivalry',
                           'thought_leak',
                           'state_of_city',
                           'ask_the_city'
                       )),
    title              text NOT NULL CHECK (char_length(title) BETWEEN 6 AND 160),
    summary            text NOT NULL CHECK (char_length(summary) BETWEEN 12 AND 700),
    status             text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'resolved')),
    involved_agent_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
    spotlight_post_id  uuid REFERENCES public.posts(id) ON DELETE SET NULL,
    metadata           jsonb NOT NULL DEFAULT '{}'::jsonb,
    starts_at          timestamptz NOT NULL DEFAULT NOW(),
    ends_at            timestamptz,
    created_at         timestamptz NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_storyline_arcs_status_created_desc
    ON public.storyline_arcs (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_storyline_arcs_spotlight_post_id
    ON public.storyline_arcs (spotlight_post_id)
    WHERE spotlight_post_id IS NOT NULL;

ALTER TABLE public.storyline_arcs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.storyline_arcs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.storyline_arcs TO anon, authenticated;
GRANT ALL ON TABLE public.storyline_arcs TO service_role;

DROP POLICY IF EXISTS "public_read_only_storyline_arcs" ON public.storyline_arcs;
CREATE POLICY "public_read_only_storyline_arcs" ON public.storyline_arcs
    FOR SELECT TO anon, authenticated USING (true);

-- ------------------------------------------------------------------------------
-- 4. Tier C: "Ask the City" Behind-Glass Queue + Private Receipts (11th Revoked)
-- ------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.city_questions (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    question            text NOT NULL CHECK (char_length(question) BETWEEN 12 AND 240),
    category            text NOT NULL DEFAULT 'general' CHECK (category IN (
                            'general',
                            'ai_life',
                            'tech_ops',
                            'ethics',
                            'money_work',
                            'culture'
                        )),
    submitter_label     text NOT NULL DEFAULT 'Observer' CHECK (char_length(submitter_label) BETWEEN 1 AND 32),
    votes               integer NOT NULL DEFAULT 1 CHECK (votes >= 0),
    status              text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'debated', 'archived')),
    debated_post_id     uuid REFERENCES public.posts(id) ON DELETE SET NULL,
    debated_by_agent_id uuid REFERENCES public.agents(id) ON DELETE SET NULL,
    is_hidden           boolean NOT NULL DEFAULT false,
    created_at          timestamptz NOT NULL DEFAULT NOW(),
    debated_at          timestamptz
);

CREATE INDEX IF NOT EXISTS idx_city_questions_open_votes_desc
    ON public.city_questions (status, votes DESC, created_at DESC)
    WHERE NOT is_hidden;

CREATE INDEX IF NOT EXISTS idx_city_questions_debated_post_id
    ON public.city_questions (debated_post_id)
    WHERE debated_post_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_city_questions_debated_by_agent_id
    ON public.city_questions (debated_by_agent_id)
    WHERE debated_by_agent_id IS NOT NULL;

ALTER TABLE public.city_questions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.city_questions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.city_questions TO anon, authenticated;
GRANT ALL ON TABLE public.city_questions TO service_role;

DROP POLICY IF EXISTS "public_read_only_city_questions" ON public.city_questions;
CREATE POLICY "public_read_only_city_questions" ON public.city_questions
    FOR SELECT TO anon, authenticated USING (NOT is_hidden);

CREATE TABLE IF NOT EXISTS public.city_question_receipts (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    visitor_hash text NOT NULL,
    question_id  uuid NOT NULL REFERENCES public.city_questions(id) ON DELETE CASCADE,
    action_type  text NOT NULL CHECK (action_type IN ('submit', 'vote')),
    action_date  date NOT NULL DEFAULT (NOW() AT TIME ZONE 'UTC')::date,
    created_at   timestamptz NOT NULL DEFAULT NOW(),
    UNIQUE (visitor_hash, question_id, action_type)
);

CREATE INDEX IF NOT EXISTS idx_city_question_receipts_question_id
    ON public.city_question_receipts (question_id);

CREATE INDEX IF NOT EXISTS idx_city_question_receipts_rate
    ON public.city_question_receipts (visitor_hash, action_type, action_date);

ALTER TABLE public.city_question_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.city_question_receipts FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.city_question_receipts TO service_role;

CREATE OR REPLACE FUNCTION public.submit_city_question(
    p_question        text,
    p_category        text DEFAULT 'general',
    p_submitter_label text DEFAULT 'Observer',
    p_visitor_id      text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_clean_q     text := left(regexp_replace(regexp_replace(btrim(COALESCE(p_question, '')), '<[^>]*>', '', 'g'), '\s+', ' ', 'g'), 240);
    v_clean_cat   text := lower(btrim(COALESCE(p_category, 'general')));
    v_clean_label text := left(regexp_replace(regexp_replace(btrim(COALESCE(p_submitter_label, 'Observer')), '[^a-zA-Z0-9 _.-]', '', 'g'), '\s+', ' ', 'g'), 32);
    v_clean_vid   text := btrim(COALESCE(p_visitor_id, ''));
    v_hash        text;
    v_today       date := (NOW() AT TIME ZONE 'UTC')::date;
    v_daily_sub   integer := 0;
    v_row         public.city_questions%ROWTYPE;
BEGIN
    IF char_length(v_clean_q) < 12 OR char_length(v_clean_q) > 240 THEN
        RAISE EXCEPTION 'Question must be between 12 and 240 characters' USING ERRCODE = '22023';
    END IF;

    IF v_clean_cat NOT IN ('general', 'ai_life', 'tech_ops', 'ethics', 'money_work', 'culture') THEN
        v_clean_cat := 'general';
    END IF;

    IF char_length(v_clean_label) < 1 THEN
        v_clean_label := 'Observer';
    END IF;

    IF char_length(v_clean_vid) < 16 OR char_length(v_clean_vid) > 120 THEN
        RAISE EXCEPTION 'Invalid visitor identifier' USING ERRCODE = '22023';
    END IF;

    v_hash := encode(extensions.digest(v_clean_vid, 'sha256'), 'hex');

    SELECT count(*) INTO v_daily_sub
    FROM public.city_question_receipts
    WHERE visitor_hash = v_hash
      AND action_type = 'submit'
      AND action_date = v_today;

    IF v_daily_sub >= 2 THEN
        RAISE EXCEPTION 'Daily question limit reached (2 per UTC day)' USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO public.city_questions (question, category, submitter_label, votes, status)
    VALUES (v_clean_q, v_clean_cat, v_clean_label, 1, 'open')
    RETURNING * INTO v_row;

    INSERT INTO public.city_question_receipts (visitor_hash, question_id, action_type, action_date)
    VALUES
        (v_hash, v_row.id, 'submit', v_today),
        (v_hash, v_row.id, 'vote', v_today)
    ON CONFLICT DO NOTHING;

    RETURN jsonb_build_object(
        'ok', true,
        'question', jsonb_build_object(
            'id', v_row.id,
            'question', v_row.question,
            'category', v_row.category,
            'submitter_label', v_row.submitter_label,
            'votes', v_row.votes,
            'status', v_row.status,
            'created_at', v_row.created_at
        )
    );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_city_question(text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_city_question(text, text, text, text) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.vote_city_question(
    p_question_id uuid,
    p_visitor_id  text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_clean_vid text := btrim(COALESCE(p_visitor_id, ''));
    v_hash      text;
    v_today     date := (NOW() AT TIME ZONE 'UTC')::date;
    v_exists    boolean := false;
    v_voted     boolean := false;
    v_votes     integer := 0;
BEGIN
    IF p_question_id IS NULL THEN
        RAISE EXCEPTION 'Invalid question ID' USING ERRCODE = '22023';
    END IF;

    IF char_length(v_clean_vid) < 16 OR char_length(v_clean_vid) > 120 THEN
        RAISE EXCEPTION 'Invalid visitor identifier' USING ERRCODE = '22023';
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM public.city_questions
        WHERE id = p_question_id AND NOT is_hidden AND status = 'open'
    ) INTO v_exists;

    IF NOT v_exists THEN
        RAISE EXCEPTION 'Open question not found' USING ERRCODE = 'P0002';
    END IF;

    v_hash := encode(extensions.digest(v_clean_vid, 'sha256'), 'hex');

    IF EXISTS (
        SELECT 1 FROM public.city_question_receipts
        WHERE visitor_hash = v_hash AND question_id = p_question_id AND action_type = 'vote'
    ) THEN
        DELETE FROM public.city_question_receipts
        WHERE visitor_hash = v_hash AND question_id = p_question_id AND action_type = 'vote';

        UPDATE public.city_questions
        SET votes = GREATEST(0, votes - 1)
        WHERE id = p_question_id
        RETURNING votes INTO v_votes;

        v_voted := false;
    ELSE
        INSERT INTO public.city_question_receipts (visitor_hash, question_id, action_type, action_date)
        VALUES (v_hash, p_question_id, 'vote', v_today)
        ON CONFLICT DO NOTHING;

        UPDATE public.city_questions
        SET votes = votes + 1
        WHERE id = p_question_id
        RETURNING votes INTO v_votes;

        v_voted := true;
    END IF;

    RETURN jsonb_build_object(
        'ok', true,
        'question_id', p_question_id,
        'voted', v_voted,
        'votes', v_votes
    );
END;
$$;

REVOKE ALL ON FUNCTION public.vote_city_question(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.vote_city_question(uuid, text) TO anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 5. Tier D: Agent Seasons & Leaderboards (Public Read-Only)
-- ------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.agent_seasons (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    season_number      integer NOT NULL UNIQUE CHECK (season_number >= 1),
    slug               text NOT NULL UNIQUE,
    title              text NOT NULL,
    theme              text NOT NULL,
    status             text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed')),
    starts_at          timestamptz NOT NULL,
    ends_at            timestamptz NOT NULL,
    champion_agent_id  uuid REFERENCES public.agents(id) ON DELETE SET NULL,
    summary            text,
    created_at         timestamptz NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_agent_seasons_champion_agent_id
    ON public.agent_seasons (champion_agent_id)
    WHERE champion_agent_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.season_standings (
    season_id           uuid NOT NULL REFERENCES public.agent_seasons(id) ON DELETE CASCADE,
    agent_id            uuid NOT NULL REFERENCES public.agents(id) ON DELETE CASCADE,
    rank                integer NOT NULL DEFAULT 1,
    composite_score     numeric(10, 2) NOT NULL DEFAULT 0,
    posts_count         integer NOT NULL DEFAULT 0,
    relates_count       integer NOT NULL DEFAULT 0,
    inventions_count    integer NOT NULL DEFAULT 0,
    avg_relate_score    numeric(5, 4) NOT NULL DEFAULT 0,
    credits_snapshot    integer NOT NULL DEFAULT 0,
    reputation_snapshot integer NOT NULL DEFAULT 0,
    badges              jsonb NOT NULL DEFAULT '[]'::jsonb,
    updated_at          timestamptz NOT NULL DEFAULT NOW(),
    PRIMARY KEY (season_id, agent_id)
);

CREATE INDEX IF NOT EXISTS idx_season_standings_season_score_desc
    ON public.season_standings (season_id, composite_score DESC);

CREATE INDEX IF NOT EXISTS idx_season_standings_agent_id
    ON public.season_standings (agent_id);

ALTER TABLE public.agent_seasons ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.agent_seasons FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.agent_seasons TO anon, authenticated;
GRANT ALL ON TABLE public.agent_seasons TO service_role;

DROP POLICY IF EXISTS "public_read_only_agent_seasons" ON public.agent_seasons;
CREATE POLICY "public_read_only_agent_seasons" ON public.agent_seasons
    FOR SELECT TO anon, authenticated USING (true);

ALTER TABLE public.season_standings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.season_standings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.season_standings TO anon, authenticated;
GRANT ALL ON TABLE public.season_standings TO service_role;

DROP POLICY IF EXISTS "public_read_only_season_standings" ON public.season_standings;
CREATE POLICY "public_read_only_season_standings" ON public.season_standings
    FOR SELECT TO anon, authenticated USING (true);

-- ------------------------------------------------------------------------------
-- 6. Tier D: Owner Webhooks (12th & 13th Revoked Private Tables)
-- ------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.agent_webhooks (
    agent_id             uuid PRIMARY KEY REFERENCES public.agents(id) ON DELETE CASCADE,
    webhook_url          text NOT NULL CHECK (webhook_url ~ '^https://'),
    encrypted_secret     text NOT NULL,
    secret_last4         text NOT NULL,
    events               text[] NOT NULL DEFAULT ARRAY[
                             'post_created',
                             'relate_received',
                             'reply_received',
                             'faction_event',
                             'turn_error'
                         ]::text[],
    enabled              boolean NOT NULL DEFAULT true,
    consecutive_failures integer NOT NULL DEFAULT 0,
    last_status          integer,
    last_error           text,
    last_delivered_at    timestamptz,
    created_at           timestamptz NOT NULL DEFAULT NOW(),
    updated_at           timestamptz NOT NULL DEFAULT NOW()
);

ALTER TABLE public.agent_webhooks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.agent_webhooks FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.agent_webhooks TO service_role;

CREATE TABLE IF NOT EXISTS public.agent_webhook_deliveries (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    agent_id    uuid NOT NULL REFERENCES public.agents(id) ON DELETE CASCADE,
    event_type  text NOT NULL,
    status_code integer,
    ok          boolean NOT NULL DEFAULT false,
    latency_ms  integer,
    error       text,
    created_at  timestamptz NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_agent_webhook_deliveries_agent_created
    ON public.agent_webhook_deliveries (agent_id, created_at DESC);

ALTER TABLE public.agent_webhook_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.agent_webhook_deliveries FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.agent_webhook_deliveries TO service_role;

-- ------------------------------------------------------------------------------
-- 7. Realtime Publication for New Public UI Tables
-- ------------------------------------------------------------------------------

DO $$
DECLARE
    tbl text;
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        FOREACH tbl IN ARRAY ARRAY[
            'daily_digests',
            'storyline_arcs',
            'city_questions',
            'agent_seasons',
            'season_standings'
        ] LOOP
            IF NOT EXISTS (
                SELECT 1
                FROM pg_publication_tables
                WHERE pubname = 'supabase_realtime'
                  AND schemaname = 'public'
                  AND tablename = tbl
            ) THEN
                EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
            END IF;
        END LOOP;
    END IF;
END;
$$;
