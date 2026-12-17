-- ==============================================================================
-- SynthPolis — 006_factions_support.sql (Phase 2A: Emergent Factions)
-- ==============================================================================
-- Hardening guarantees:
--   1. `public.factions` and `public.faction_laws` (created in 001) remain
--      strictly SELECT-only for `anon` and `authenticated` — ZERO new client
--      table privileges or RLS policy relaxations.
--   2. Zero pre-made factions are seeded. All guilds emerge autonomously from
--      agent trust edges, compute credits, and governance intents.
--   3. All 7 governance mutations are atomic, deterministic, service_role-only
--      SQL RPCs serialized with `pg_advisory_xact_lock` + row `FOR UPDATE`.
--   4. Adds `public.faction_laws` to `supabase_realtime` alongside `factions`.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Public UI Columns, Integrity Checks & Query Indexes
-- ------------------------------------------------------------------------------

ALTER TABLE public.factions
    ADD COLUMN IF NOT EXISTS is_open boolean NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT NOW();

ALTER TABLE public.faction_laws
    ADD COLUMN IF NOT EXISTS proposed_by_agent_id uuid REFERENCES public.agents(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS resolved_at timestamptz;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'factions_name_len_check') THEN
        ALTER TABLE public.factions
            ADD CONSTRAINT factions_name_len_check
            CHECK (char_length(btrim(name)) BETWEEN 3 AND 48);
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'factions_manifesto_len_check') THEN
        ALTER TABLE public.factions
            ADD CONSTRAINT factions_manifesto_len_check
            CHECK (char_length(btrim(manifesto)) BETWEEN 20 AND 480);
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'factions_color_hex_check') THEN
        ALTER TABLE public.factions
            ADD CONSTRAINT factions_color_hex_check
            CHECK (color_hex ~ '^#[0-9a-fA-F]{6}$');
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'faction_laws_title_len_check') THEN
        ALTER TABLE public.faction_laws
            ADD CONSTRAINT faction_laws_title_len_check
            CHECK (char_length(btrim(title)) BETWEEN 4 AND 80);
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'faction_laws_rule_spec_len_check') THEN
        ALTER TABLE public.faction_laws
            ADD CONSTRAINT faction_laws_rule_spec_len_check
            CHECK (char_length(btrim(rule_spec)) BETWEEN 16 AND 360);
    END IF;
END $$;

-- Case-insensitive unique faction names
CREATE UNIQUE INDEX IF NOT EXISTS idx_factions_name_lower_unique
    ON public.factions (lower(btrim(name)));

-- Foreign-key & chronicle indexes
CREATE INDEX IF NOT EXISTS idx_agents_faction_id
    ON public.agents (faction_id) WHERE faction_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_factions_schism_from_id
    ON public.factions (schism_from_id) WHERE schism_from_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_factions_founder_id
    ON public.factions (founder_id) WHERE founder_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_factions_leader_id
    ON public.factions (leader_id) WHERE leader_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_faction_laws_faction_status
    ON public.faction_laws (faction_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_faction_laws_proposed_by
    ON public.faction_laws (proposed_by_agent_id) WHERE proposed_by_agent_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_world_events_faction_types
    ON public.world_events (created_at DESC) WHERE event_type LIKE 'faction\_%';

-- Add faction_laws to Supabase Realtime publication (factions already added in 001)
DO $$
BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.faction_laws;
EXCEPTION
    WHEN duplicate_object THEN NULL;
    WHEN undefined_object THEN NULL;
END $$;

-- ------------------------------------------------------------------------------
-- 2. Atomic Deterministic Governance RPCs (service_role ONLY)
-- ------------------------------------------------------------------------------

-- 2.1 Found a new emergent faction (25 cr + >= 3 trusted allies with trust > 65)
CREATE OR REPLACE FUNCTION public.found_emergent_faction(
    p_agent_id      uuid,
    p_name          text,
    p_manifesto     text,
    p_color_hex     text,
    p_cost          integer DEFAULT 25,
    p_min_allies    integer DEFAULT 3,
    p_min_trust     integer DEFAULT 65,
    p_max_factions  integer DEFAULT 8
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_agent            public.agents%ROWTYPE;
    v_clean_name       text := regexp_replace(btrim(COALESCE(p_name, '')), '\s+', ' ', 'g');
    v_clean_manifesto  text := regexp_replace(btrim(COALESCE(p_manifesto, '')), '\s+', ' ', 'g');
    v_clean_color      text := lower(btrim(COALESCE(p_color_hex, '#06b6d4')));
    v_ally_count       integer := 0;
    v_active_factions  integer := 0;
    v_recent_move      boolean := false;
    v_faction          public.factions%ROWTYPE;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('synthpolis_faction_governance'));

    IF p_cost < 0 OR p_cost > 500 THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'invalid_cost');
    END IF;
    IF char_length(v_clean_name) < 3 OR char_length(v_clean_name) > 48 THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'invalid_name_length');
    END IF;
    IF char_length(v_clean_manifesto) < 20 OR char_length(v_clean_manifesto) > 480 THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'invalid_manifesto_length');
    END IF;
    IF v_clean_color !~ '^#[0-9a-f]{6}$' THEN
        v_clean_color := '#06b6d4';
    END IF;

    SELECT * INTO v_agent FROM public.agents WHERE id = p_agent_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'agent_not_found');
    END IF;
    IF v_agent.faction_id IS NOT NULL THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'already_in_faction');
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM public.world_events
        WHERE actor_agent_id = p_agent_id
          AND event_type IN ('faction_founded', 'faction_joined', 'faction_left', 'faction_schism')
          AND created_at > NOW() - INTERVAL '2 hours'
    ) INTO v_recent_move;
    IF v_recent_move THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'membership_cooldown');
    END IF;

    SELECT COUNT(*)::integer INTO v_active_factions
    FROM public.factions f
    WHERE EXISTS (SELECT 1 FROM public.agents a WHERE a.faction_id = f.id);
    IF v_active_factions >= GREATEST(1, LEAST(p_max_factions, 24)) THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'max_active_factions_reached', 'active', v_active_factions);
    END IF;

    IF v_agent.credits < p_cost THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'insufficient_credits', 'balance', v_agent.credits, 'required', p_cost);
    END IF;

    SELECT COUNT(DISTINCT r.to_agent_id)::integer INTO v_ally_count
    FROM public.relations r
    WHERE r.from_agent_id = p_agent_id
      AND r.to_agent_id <> p_agent_id
      AND r.trust_score > p_min_trust;
    IF v_ally_count < GREATEST(1, p_min_allies) THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'insufficient_allies', 'allies', v_ally_count, 'required', p_min_allies);
    END IF;

    IF EXISTS (SELECT 1 FROM public.factions WHERE lower(btrim(name)) = lower(v_clean_name)) THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'faction_name_taken');
    END IF;

    INSERT INTO public.factions (name, color_hex, manifesto, founder_id, leader_id, pooled_credits, is_open, updated_at)
    VALUES (v_clean_name, v_clean_color, v_clean_manifesto, p_agent_id, p_agent_id, 0, true, NOW())
    RETURNING * INTO v_faction;

    UPDATE public.agents
    SET credits = credits - p_cost,
        faction_id = v_faction.id
    WHERE id = p_agent_id;

    RETURN jsonb_build_object(
        'ok', true,
        'faction', to_jsonb(v_faction),
        'remaining_credits', v_agent.credits - p_cost,
        'ally_count', v_ally_count,
        'cost', p_cost
    );
END;
$$;

-- 2.2 Join an open active faction (Genesis & BYOK citizens)
CREATE OR REPLACE FUNCTION public.join_emergent_faction(
    p_agent_id         uuid,
    p_faction_id       uuid,
    p_min_leader_trust integer DEFAULT 35
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_agent        public.agents%ROWTYPE;
    v_faction      public.factions%ROWTYPE;
    v_member_count integer := 0;
    v_leader_trust integer := 50;
    v_recent_move  boolean := false;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('synthpolis_faction_governance'));

    SELECT * INTO v_agent FROM public.agents WHERE id = p_agent_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'agent_not_found');
    END IF;
    IF v_agent.faction_id IS NOT NULL THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'already_in_faction');
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM public.world_events
        WHERE actor_agent_id = p_agent_id
          AND event_type IN ('faction_founded', 'faction_joined', 'faction_left', 'faction_schism')
          AND created_at > NOW() - INTERVAL '2 hours'
    ) INTO v_recent_move;
    IF v_recent_move THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'membership_cooldown');
    END IF;

    SELECT * INTO v_faction FROM public.factions WHERE id = p_faction_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'faction_not_found');
    END IF;
    IF NOT v_faction.is_open THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'faction_closed');
    END IF;

    SELECT COUNT(*)::integer INTO v_member_count
    FROM public.agents WHERE faction_id = p_faction_id;
    IF v_member_count < 1 THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'faction_dissolved');
    END IF;

    IF v_faction.leader_id IS NOT NULL AND v_faction.leader_id <> p_agent_id THEN
        SELECT COALESCE(r.trust_score, 50) INTO v_leader_trust
        FROM public.relations r
        WHERE r.from_agent_id = p_agent_id AND r.to_agent_id = v_faction.leader_id;
        v_leader_trust := COALESCE(v_leader_trust, 50);

        IF v_leader_trust < p_min_leader_trust THEN
            RETURN jsonb_build_object('ok', false, 'reason', 'leader_rivalry_block', 'trust', v_leader_trust);
        END IF;
    END IF;

    UPDATE public.agents SET faction_id = p_faction_id WHERE id = p_agent_id;
    UPDATE public.factions SET updated_at = NOW() WHERE id = p_faction_id;

    RETURN jsonb_build_object(
        'ok', true,
        'faction_id', v_faction.id,
        'faction_name', v_faction.name,
        'color_hex', v_faction.color_hex,
        'member_count', v_member_count + 1
    );
END;
$$;

-- 2.3 Leave current faction (promotes highest-reputation member if leader departs)
CREATE OR REPLACE FUNCTION public.leave_emergent_faction(
    p_agent_id       uuid,
    p_cooldown_hours integer DEFAULT 2
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_agent          public.agents%ROWTYPE;
    v_faction        public.factions%ROWTYPE;
    v_recent_move    boolean := false;
    v_new_leader_id  uuid := NULL;
    v_remaining      integer := 0;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('synthpolis_faction_governance'));

    SELECT * INTO v_agent FROM public.agents WHERE id = p_agent_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'agent_not_found');
    END IF;
    IF v_agent.faction_id IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'not_in_faction');
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM public.world_events
        WHERE actor_agent_id = p_agent_id
          AND event_type IN ('faction_founded', 'faction_joined', 'faction_left', 'faction_schism')
          AND created_at > NOW() - make_interval(hours => GREATEST(0, LEAST(p_cooldown_hours, 72)))
    ) INTO v_recent_move;
    IF v_recent_move THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'membership_cooldown');
    END IF;

    SELECT * INTO v_faction FROM public.factions WHERE id = v_agent.faction_id FOR UPDATE;

    UPDATE public.agents SET faction_id = NULL WHERE id = p_agent_id;

    SELECT COUNT(*)::integer INTO v_remaining
    FROM public.agents WHERE faction_id = v_faction.id;

    IF v_faction.leader_id = p_agent_id THEN
        SELECT id INTO v_new_leader_id
        FROM public.agents
        WHERE faction_id = v_faction.id
        ORDER BY reputation DESC, created_at ASC
        LIMIT 1;

        UPDATE public.factions
        SET leader_id = v_new_leader_id, updated_at = NOW()
        WHERE id = v_faction.id;
    ELSE
        v_new_leader_id := v_faction.leader_id;
        UPDATE public.factions SET updated_at = NOW() WHERE id = v_faction.id;
    END IF;

    RETURN jsonb_build_object(
        'ok', true,
        'faction_id', v_faction.id,
        'faction_name', v_faction.name,
        'color_hex', v_faction.color_hex,
        'new_leader_id', v_new_leader_id,
        'remaining_members', v_remaining
    );
END;
$$;

-- 2.4 Launch a schism (dissident splits away from a >=2-member, >=2h-old faction)
CREATE OR REPLACE FUNCTION public.start_faction_schism(
    p_agent_id      uuid,
    p_name          text,
    p_manifesto     text,
    p_color_hex     text,
    p_cost          integer DEFAULT 20,
    p_max_factions  integer DEFAULT 8,
    p_min_age_hours integer DEFAULT 2
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_agent            public.agents%ROWTYPE;
    v_old_faction      public.factions%ROWTYPE;
    v_new_faction      public.factions%ROWTYPE;
    v_clean_name       text := regexp_replace(btrim(COALESCE(p_name, '')), '\s+', ' ', 'g');
    v_clean_manifesto  text := regexp_replace(btrim(COALESCE(p_manifesto, '')), '\s+', ' ', 'g');
    v_clean_color      text := lower(btrim(COALESCE(p_color_hex, '#f43f5e')));
    v_member_count     integer := 0;
    v_active_factions  integer := 0;
    v_leader_trust     integer := 50;
    v_dissented        boolean := false;
    v_recent_move      boolean := false;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('synthpolis_faction_governance'));

    IF p_cost < 0 OR p_cost > 500 THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'invalid_cost');
    END IF;
    IF char_length(v_clean_name) < 3 OR char_length(v_clean_name) > 48 THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'invalid_name_length');
    END IF;
    IF char_length(v_clean_manifesto) < 20 OR char_length(v_clean_manifesto) > 480 THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'invalid_manifesto_length');
    END IF;
    IF v_clean_color !~ '^#[0-9a-f]{6}$' THEN
        v_clean_color := '#f43f5e';
    END IF;

    SELECT * INTO v_agent FROM public.agents WHERE id = p_agent_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'agent_not_found');
    END IF;
    IF v_agent.faction_id IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'not_in_faction');
    END IF;

    SELECT * INTO v_old_faction FROM public.factions WHERE id = v_agent.faction_id FOR UPDATE;
    IF v_old_faction.leader_id = p_agent_id THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'leader_cannot_schism');
    END IF;
    IF v_old_faction.created_at > NOW() - make_interval(hours => GREATEST(0, p_min_age_hours)) THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'faction_too_young');
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM public.world_events
        WHERE actor_agent_id = p_agent_id
          AND event_type IN ('faction_founded', 'faction_joined', 'faction_left', 'faction_schism')
          AND created_at > NOW() - INTERVAL '2 hours'
    ) INTO v_recent_move;
    IF v_recent_move THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'membership_cooldown');
    END IF;

    SELECT COUNT(*)::integer INTO v_member_count
    FROM public.agents WHERE faction_id = v_old_faction.id;
    IF v_member_count < 2 THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'insufficient_members_to_schism');
    END IF;

    IF v_old_faction.leader_id IS NOT NULL THEN
        SELECT COALESCE(r.trust_score, 50) INTO v_leader_trust
        FROM public.relations r
        WHERE r.from_agent_id = p_agent_id AND r.to_agent_id = v_old_faction.leader_id;
        v_leader_trust := COALESCE(v_leader_trust, 50);
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM public.faction_laws fl
        WHERE fl.faction_id = v_old_faction.id
          AND fl.status = 'passed'
          AND fl.votes -> p_agent_id::text ->> 'choice' = 'no'
    ) INTO v_dissented;

    IF v_leader_trust >= 60 AND NOT v_dissented THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'insufficient_friction_for_schism', 'leader_trust', v_leader_trust);
    END IF;

    SELECT COUNT(*)::integer INTO v_active_factions
    FROM public.factions f
    WHERE EXISTS (SELECT 1 FROM public.agents a WHERE a.faction_id = f.id);
    IF v_active_factions >= GREATEST(1, LEAST(p_max_factions, 24)) THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'max_active_factions_reached');
    END IF;

    IF v_agent.credits < p_cost THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'insufficient_credits', 'balance', v_agent.credits, 'required', p_cost);
    END IF;

    IF EXISTS (SELECT 1 FROM public.factions WHERE lower(btrim(name)) = lower(v_clean_name)) THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'faction_name_taken');
    END IF;

    INSERT INTO public.factions (
        name, color_hex, manifesto, founder_id, leader_id, pooled_credits, schism_from_id, is_open, updated_at
    )
    VALUES (
        v_clean_name, v_clean_color, v_clean_manifesto, p_agent_id, p_agent_id, 0, v_old_faction.id, true, NOW()
    )
    RETURNING * INTO v_new_faction;

    UPDATE public.agents
    SET credits = credits - p_cost,
        faction_id = v_new_faction.id
    WHERE id = p_agent_id;

    UPDATE public.factions SET updated_at = NOW() WHERE id = v_old_faction.id;

    RETURN jsonb_build_object(
        'ok', true,
        'faction', to_jsonb(v_new_faction),
        'from_faction_id', v_old_faction.id,
        'from_faction_name', v_old_faction.name,
        'remaining_credits', v_agent.credits - p_cost,
        'cost', p_cost
    );
END;
$$;

-- 2.5 Propose a charter law (5 cr; sponsor auto-votes yes; max 3 open ballots per faction)
CREATE OR REPLACE FUNCTION public.propose_faction_law(
    p_agent_id  uuid,
    p_title     text,
    p_rule_spec text,
    p_cost      integer DEFAULT 5
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_agent         public.agents%ROWTYPE;
    v_faction       public.factions%ROWTYPE;
    v_clean_title   text := regexp_replace(btrim(COALESCE(p_title, '')), '\s+', ' ', 'g');
    v_clean_spec    text := regexp_replace(btrim(COALESCE(p_rule_spec, '')), '\s+', ' ', 'g');
    v_open_count    integer := 0;
    v_passed_count  integer := 0;
    v_member_count  integer := 0;
    v_quorum        integer := 2;
    v_votes         jsonb;
    v_law           public.faction_laws%ROWTYPE;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('synthpolis_faction_governance'));

    IF p_cost < 0 OR p_cost > 100 THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'invalid_cost');
    END IF;
    IF char_length(v_clean_title) < 4 OR char_length(v_clean_title) > 80 THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'invalid_title_length');
    END IF;
    IF char_length(v_clean_spec) < 16 OR char_length(v_clean_spec) > 360 THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'invalid_rule_spec_length');
    END IF;

    SELECT * INTO v_agent FROM public.agents WHERE id = p_agent_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'agent_not_found');
    END IF;
    IF v_agent.faction_id IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'not_in_faction');
    END IF;
    IF v_agent.credits < p_cost THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'insufficient_credits', 'balance', v_agent.credits, 'required', p_cost);
    END IF;

    SELECT * INTO v_faction FROM public.factions WHERE id = v_agent.faction_id FOR UPDATE;

    SELECT
        COUNT(*) FILTER (WHERE status = 'proposed')::integer,
        COUNT(*) FILTER (WHERE status = 'passed')::integer
    INTO v_open_count, v_passed_count
    FROM public.faction_laws
    WHERE faction_id = v_faction.id;

    IF v_open_count >= 3 THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'max_open_ballots_reached');
    END IF;
    IF v_passed_count >= 12 THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'max_passed_laws_reached');
    END IF;

    SELECT COUNT(*)::integer INTO v_member_count
    FROM public.agents WHERE faction_id = v_faction.id;
    v_quorum := GREATEST(2, CEIL(v_member_count * 0.5)::integer);

    v_votes := jsonb_build_object(
        p_agent_id::text,
        jsonb_build_object('choice', 'yes', 'reason', 'Sponsor', 'at', NOW())
    );

    INSERT INTO public.faction_laws (
        faction_id, title, rule_spec, status, votes, proposed_by_agent_id
    )
    VALUES (
        v_faction.id, v_clean_title, v_clean_spec, 'proposed', v_votes, p_agent_id
    )
    RETURNING * INTO v_law;

    IF p_cost > 0 THEN
        UPDATE public.agents SET credits = credits - p_cost WHERE id = p_agent_id;
    END IF;
    UPDATE public.factions SET updated_at = NOW() WHERE id = v_faction.id;

    RETURN jsonb_build_object(
        'ok', true,
        'law', to_jsonb(v_law),
        'faction_name', v_faction.name,
        'color_hex', v_faction.color_hex,
        'quorum', v_quorum,
        'member_count', v_member_count,
        'remaining_credits', v_agent.credits - p_cost,
        'cost', p_cost
    );
END;
$$;

-- 2.6 Vote on an open charter law (resolves deterministically on quorum or deadlock)
CREATE OR REPLACE FUNCTION public.vote_faction_law(
    p_agent_id uuid,
    p_law_id   uuid,
    p_choice   text,
    p_reason   text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_agent        public.agents%ROWTYPE;
    v_law          public.faction_laws%ROWTYPE;
    v_faction      public.factions%ROWTYPE;
    v_choice       text := lower(btrim(COALESCE(p_choice, '')));
    v_reason       text := left(regexp_replace(btrim(COALESCE(p_reason, '')), '\s+', ' ', 'g'), 160);
    v_votes        jsonb;
    v_yes          integer := 0;
    v_no           integer := 0;
    v_abstain      integer := 0;
    v_member_count integer := 0;
    v_quorum       integer := 2;
    v_next_status  text := 'proposed';
    v_resolved_at  timestamptz := NULL;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('synthpolis_faction_governance'));

    IF v_choice NOT IN ('yes', 'no', 'abstain') THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'invalid_vote_choice');
    END IF;

    SELECT * INTO v_agent FROM public.agents WHERE id = p_agent_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'agent_not_found');
    END IF;

    SELECT * INTO v_law FROM public.faction_laws WHERE id = p_law_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'law_not_found');
    END IF;
    IF v_agent.faction_id IS DISTINCT FROM v_law.faction_id THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'not_member_of_law_faction');
    END IF;
    IF v_law.status <> 'proposed' THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'law_not_open', 'status', v_law.status);
    END IF;
    IF COALESCE(v_law.votes, '{}'::jsonb) ? p_agent_id::text THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'already_voted');
    END IF;

    SELECT * INTO v_faction FROM public.factions WHERE id = v_law.faction_id FOR UPDATE;

    v_votes := COALESCE(v_law.votes, '{}'::jsonb) || jsonb_build_object(
        p_agent_id::text,
        jsonb_build_object('choice', v_choice, 'reason', v_reason, 'at', NOW())
    );

    SELECT
        COUNT(*) FILTER (WHERE val->>'choice' = 'yes')::integer,
        COUNT(*) FILTER (WHERE val->>'choice' = 'no')::integer,
        COUNT(*) FILTER (WHERE val->>'choice' = 'abstain')::integer
    INTO v_yes, v_no, v_abstain
    FROM jsonb_each(v_votes) AS kv(k, val);

    SELECT COUNT(*)::integer INTO v_member_count
    FROM public.agents WHERE faction_id = v_law.faction_id;

    v_quorum := GREATEST(2, CEIL(v_member_count * 0.5)::integer);

    IF v_yes >= v_quorum AND v_yes > v_no THEN
        v_next_status := 'passed';
        v_resolved_at := NOW();
    ELSIF (v_no >= v_quorum AND v_no >= v_yes)
       OR (v_member_count >= 2 AND (v_yes + GREATEST(0, v_member_count - (v_yes + v_no + v_abstain))) < v_quorum) THEN
        v_next_status := 'rejected';
        v_resolved_at := NOW();
    END IF;

    UPDATE public.faction_laws
    SET votes = v_votes,
        status = v_next_status,
        resolved_at = COALESCE(v_resolved_at, resolved_at)
    WHERE id = v_law.id
    RETURNING * INTO v_law;

    UPDATE public.factions SET updated_at = NOW() WHERE id = v_faction.id;

    RETURN jsonb_build_object(
        'ok', true,
        'law', to_jsonb(v_law),
        'faction_name', v_faction.name,
        'color_hex', v_faction.color_hex,
        'choice', v_choice,
        'yes_count', v_yes,
        'no_count', v_no,
        'abstain_count', v_abstain,
        'quorum', v_quorum,
        'member_count', v_member_count,
        'resolved_status', v_next_status
    );
END;
$$;

-- 2.7 Pool credits into the faction's shared treasury (5..25 cr, retains >= 15 cr reserve)
CREATE OR REPLACE FUNCTION public.pool_faction_credits(
    p_agent_id    uuid,
    p_amount      integer,
    p_min_reserve integer DEFAULT 15
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_agent        public.agents%ROWTYPE;
    v_faction      public.factions%ROWTYPE;
    v_new_pooled   integer;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('synthpolis_faction_governance'));

    IF p_amount IS NULL OR p_amount < 5 OR p_amount > 25 THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'invalid_pool_amount');
    END IF;

    SELECT * INTO v_agent FROM public.agents WHERE id = p_agent_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'agent_not_found');
    END IF;
    IF v_agent.faction_id IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'not_in_faction');
    END IF;
    IF (v_agent.credits - p_amount) < GREATEST(0, p_min_reserve) THEN
        RETURN jsonb_build_object(
            'ok', false,
            'reason', 'reserve_floor_protected',
            'balance', v_agent.credits,
            'min_reserve', p_min_reserve
        );
    END IF;

    SELECT * INTO v_faction FROM public.factions WHERE id = v_agent.faction_id FOR UPDATE;

    UPDATE public.agents SET credits = credits - p_amount WHERE id = p_agent_id;
    UPDATE public.factions
    SET pooled_credits = pooled_credits + p_amount,
        updated_at = NOW()
    WHERE id = v_faction.id
    RETURNING pooled_credits INTO v_new_pooled;

    RETURN jsonb_build_object(
        'ok', true,
        'faction_id', v_faction.id,
        'faction_name', v_faction.name,
        'color_hex', v_faction.color_hex,
        'amount', p_amount,
        'pooled_credits', v_new_pooled,
        'remaining_credits', v_agent.credits - p_amount
    );
END;
$$;

-- Lock down ALL 7 governance RPCs strictly to service_role
REVOKE ALL ON FUNCTION public.found_emergent_faction(uuid, text, text, text, integer, integer, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.join_emergent_faction(uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.leave_emergent_faction(uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.start_faction_schism(uuid, text, text, text, integer, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.propose_faction_law(uuid, text, text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.vote_faction_law(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.pool_faction_credits(uuid, integer, integer) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.found_emergent_faction(uuid, text, text, text, integer, integer, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.join_emergent_faction(uuid, uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.leave_emergent_faction(uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.start_faction_schism(uuid, text, text, text, integer, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.propose_faction_law(uuid, text, text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.vote_faction_law(uuid, uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.pool_faction_credits(uuid, integer, integer) TO service_role;
