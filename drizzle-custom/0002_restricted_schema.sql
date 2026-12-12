-- 02b 0002: restricted link schema + the 17 definer functions (D-02..D-08,
-- D-26; R3, R7, R8, R11; S1, S6, S11, S12, S24, S32).
-- No FKs from restricted tables: integrity is via these definers plus the
-- invariants suite. No grants to app roles land here (see 0004); only the
-- migration owner can read these tables.

CREATE SCHEMA IF NOT EXISTS restricted;

CREATE TABLE IF NOT EXISTS restricted.author_links (
  stitch_id uuid PRIMARY KEY,
  writer_id text NOT NULL,
  client_mutation_id text,
  created_at timestamp with time zone NOT NULL DEFAULT date_trunc('minute', now()),
  CONSTRAINT author_links_created_at_minute
    CHECK (created_at = date_trunc('minute', created_at))
);

CREATE UNIQUE INDEX IF NOT EXISTS author_links_writer_mutation_unique
  ON restricted.author_links (writer_id, client_mutation_id)
  WHERE client_mutation_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS author_links_writer_idx
  ON restricted.author_links (writer_id);

CREATE TABLE IF NOT EXISTS restricted.hand_links (
  thread_id uuid NOT NULL,
  hand_id uuid NOT NULL,
  writer_id text NOT NULL,
  first_seq integer NOT NULL,
  color_idx integer NOT NULL,
  PRIMARY KEY (thread_id, hand_id),
  CONSTRAINT hand_links_thread_writer_unique UNIQUE (thread_id, writer_id),
  CONSTRAINT hand_links_first_seq_range CHECK (first_seq BETWEEN 1 AND 8),
  CONSTRAINT hand_links_color_idx_range CHECK (color_idx BETWEEN 0 AND 5)
);

CREATE INDEX IF NOT EXISTS hand_links_writer_idx
  ON restricted.hand_links (writer_id);

CREATE TABLE IF NOT EXISTS restricted.reveal_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  stitch_id uuid NOT NULL,
  moderator_id text NOT NULL,
  hmac_pair text NOT NULL,
  reason text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT date_trunc('minute', now()),
  CONSTRAINT reveal_audit_created_at_minute
    CHECK (created_at = date_trunc('minute', created_at)),
  CONSTRAINT reveal_audit_hmac_pair_shape CHECK (hmac_pair ~ '^[0-9a-f]{64}$'),
  CONSTRAINT reveal_audit_reason_length CHECK (length(reason) BETWEEN 1 AND 500)
);

CREATE TABLE IF NOT EXISTS restricted.reveal_limits (
  id integer PRIMARY KEY,
  daily_cap integer NOT NULL DEFAULT 5,
  CONSTRAINT reveal_limits_singleton CHECK (id = 1),
  CONSTRAINT reveal_limits_cap_nonnegative CHECK (daily_cap >= 0)
);

INSERT INTO restricted.reveal_limits (id, daily_cap) VALUES (1, 5)
ON CONFLICT (id) DO NOTHING;

-- Founder-inserted after first migrate (openssl rand -hex 32); never seeded
-- here and never present in the repo (R11/S12).
CREATE TABLE IF NOT EXISTS restricted.reveal_hmac_key (
  id integer PRIMARY KEY,
  key bytea NOT NULL,
  CONSTRAINT reveal_hmac_key_singleton CHECK (id = 1)
);

-- Bodies pin #variable_conflict use_variable so argument names stay
-- exactly as specified while every column reference remains qualified.

-- Function 1: return the caller's existing hand in a thread, else create
-- one. first_seq = threads.stitch_count + 1 read in the caller's publish
-- transaction (plan 05 calls under the thread lock); color_idx is the
-- first-appearance rank mod 6 (S32 parity with public derivation).
CREATE OR REPLACE FUNCTION restricted.get_or_create_hand(thread_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = restricted, public, pg_temp
AS $$
#variable_conflict use_variable
DECLARE
  v_writer text;
  v_hand uuid;
  v_count integer;
  v_hands bigint;
BEGIN
  v_writer := app.session_writer_id();
  IF v_writer IS NULL THEN
    RAISE EXCEPTION 'no live session for definer call' USING ERRCODE = '42501';
  END IF;
  SELECT hl.hand_id INTO v_hand
  FROM restricted.hand_links hl
  WHERE hl.thread_id = thread_id AND hl.writer_id = v_writer;
  IF FOUND THEN RETURN v_hand; END IF;
  SELECT t.stitch_count INTO v_count FROM public.threads t WHERE t.id = thread_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'thread not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT count(*) INTO v_hands FROM restricted.hand_links hl WHERE hl.thread_id = thread_id;
  INSERT INTO restricted.hand_links (thread_id, hand_id, writer_id, first_seq, color_idx)
  VALUES (thread_id, gen_random_uuid(), v_writer, v_count + 1, (v_hands % 6)::integer)
  ON CONFLICT DO NOTHING
  RETURNING hand_links.hand_id INTO v_hand;
  IF v_hand IS NULL THEN
    SELECT hl.hand_id INTO v_hand
    FROM restricted.hand_links hl
    WHERE hl.thread_id = thread_id AND hl.writer_id = v_writer;
  END IF;
  RETURN v_hand;
END;
$$;

-- Function 2: record the only writer<->stitch join (D-02). False on
-- idempotent replay (PK or partial-unique conflict).
CREATE OR REPLACE FUNCTION restricted.insert_author_link(stitch_id uuid, mutation_id text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = restricted, public, pg_temp
AS $$
#variable_conflict use_variable
DECLARE
  v_writer text;
  v_inserted uuid;
BEGIN
  v_writer := app.session_writer_id();
  IF v_writer IS NULL THEN
    RAISE EXCEPTION 'no live session for definer call' USING ERRCODE = '42501';
  END IF;
  INSERT INTO restricted.author_links (stitch_id, writer_id, client_mutation_id)
  VALUES (stitch_id, v_writer, mutation_id)
  ON CONFLICT DO NOTHING
  RETURNING author_links.stitch_id INTO v_inserted;
  RETURN v_inserted IS NOT NULL;
END;
$$;

-- Function 3: the caller's own stitch by client mutation id (E6).
CREATE OR REPLACE FUNCTION restricted.find_stitch_by_mutation(mutation_id text)
RETURNS TABLE(stitch_id uuid, thread_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = restricted, public, pg_temp
AS $$
#variable_conflict use_variable
DECLARE
  v_writer text;
BEGIN
  v_writer := app.session_writer_id();
  IF v_writer IS NULL THEN
    RAISE EXCEPTION 'no live session for definer call' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT al.stitch_id, s.thread_id
  FROM restricted.author_links al
  JOIN public.stitches s ON s.id = al.stitch_id
  WHERE al.writer_id = v_writer AND al.client_mutation_id = mutation_id;
END;
$$;

-- Function 4: fan-out writes inside SQL (S1). actor_pen_name is derived
-- from the stitch row so app code can never stamp another writer's name;
-- stitch_lead/thread_label stay NULL for the same-tx app stamp (plan 05).
-- Returns the inserted count only; no writer id leaves SQL.
-- Strands (plan 19, D-52, rules section 7): a stitched notice reaches
-- only the writers on the new stitch's own path (its ancestors through
-- parent links); writers on sibling strands off the shared trunk are
-- not notified. Knotted notices still reach every thread participant.
CREATE OR REPLACE FUNCTION restricted.fanout_stitch_notifications(
  thread_id uuid, kind text, stitch_id uuid, actor_hand_id uuid, color_seq integer
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = restricted, public, pg_temp
AS $$
#variable_conflict use_variable
DECLARE
  v_writer text;
  v_actor_pen text;
  v_signature text;
  v_inserted integer;
BEGIN
  v_writer := app.session_writer_id();
  IF v_writer IS NULL THEN
    RAISE EXCEPTION 'no live session for definer call' USING ERRCODE = '42501';
  END IF;
  IF kind NOT IN ('stitched', 'knotted') THEN
    RAISE EXCEPTION 'invalid fanout kind' USING ERRCODE = '22023';
  END IF;
  IF kind = 'stitched' THEN
    IF stitch_id IS NULL OR actor_hand_id IS NULL THEN
      RAISE EXCEPTION 'stitched fanout requires stitch_id and actor_hand_id' USING ERRCODE = '22023';
    END IF;
    SELECT s.signature, s.display_pen_name INTO v_signature, v_actor_pen
    FROM public.stitches s
    WHERE s.id = stitch_id AND s.thread_id = thread_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'stitch does not belong to thread' USING ERRCODE = '22023';
    END IF;
    IF v_signature <> 'named' THEN v_actor_pen := NULL; END IF;
  ELSE
    IF stitch_id IS NOT NULL OR actor_hand_id IS NOT NULL OR color_seq IS NOT NULL THEN
      RAISE EXCEPTION 'knotted fanout takes no stitch, hand, or colour' USING ERRCODE = '22023';
    END IF;
    v_actor_pen := NULL;
  END IF;
  IF kind = 'stitched' THEN
    INSERT INTO public.notifications
      (recipient_id, kind, actor_pen_name, stitch_id, thread_id, stitch_lead, thread_label, color_seq, read_at, created_at)
    SELECT hl.writer_id, kind, v_actor_pen, stitch_id, thread_id, NULL, NULL, color_seq, NULL, date_trunc('minute', now())
    FROM (SELECT DISTINCT hl2.writer_id FROM restricted.hand_links hl2
          WHERE hl2.thread_id = thread_id AND hl2.writer_id <> v_writer
            AND hl2.hand_id IN (
              WITH RECURSIVE path AS (
                SELECT s.id, s.parent_stitch_id, s.hand_id, s.thread_id
                FROM public.stitches s
                WHERE s.id = stitch_id AND s.thread_id = thread_id
                UNION ALL
                SELECT p.id, p.parent_stitch_id, p.hand_id, p.thread_id
                FROM public.stitches p
                JOIN path ON p.id = path.parent_stitch_id AND p.thread_id = path.thread_id
              )
              SELECT hand_id FROM path)) hl
    ON CONFLICT DO NOTHING;
  ELSE
    INSERT INTO public.notifications
      (recipient_id, kind, actor_pen_name, stitch_id, thread_id, stitch_lead, thread_label, color_seq, read_at, created_at)
    SELECT hl.writer_id, kind, v_actor_pen, stitch_id, thread_id, NULL, NULL, color_seq, NULL, date_trunc('minute', now())
    FROM (SELECT DISTINCT hl2.writer_id FROM restricted.hand_links hl2
          WHERE hl2.thread_id = thread_id AND hl2.writer_id <> v_writer) hl
    ON CONFLICT DO NOTHING;
  END IF;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  RETURN v_inserted;
END;
$$;

-- Function 5: caller's anonymous stitch ids; empty without recent-auth
-- (live session required, stale session returns no rows).
CREATE OR REPLACE FUNCTION restricted.my_anonymous_stitches()
RETURNS SETOF uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = restricted, public, pg_temp
AS $$
#variable_conflict use_variable
DECLARE
  v_writer text;
  v_created timestamp with time zone;
BEGIN
  SELECT s.user_id, s.created_at INTO v_writer, v_created
  FROM public."session" s
  WHERE s.token = current_setting('app.session_token_hash', true)
    AND s.expires_at > now();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no live session for definer call' USING ERRCODE = '42501';
  END IF;
  IF v_created <= now() - interval '10 minutes' THEN RETURN; END IF;
  RETURN QUERY
  SELECT al.stitch_id
  FROM restricted.author_links al
  JOIN public.stitches s ON s.id = al.stitch_id
  WHERE al.writer_id = v_writer AND s.signature = 'anonymous';
END;
$$;

-- Function 6: distinct open threads where the caller has a hand (plan 08).
CREATE OR REPLACE FUNCTION restricted.my_active_threads()
RETURNS SETOF uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = restricted, public, pg_temp
AS $$
#variable_conflict use_variable
DECLARE
  v_writer text;
BEGIN
  v_writer := app.session_writer_id();
  IF v_writer IS NULL THEN
    RAISE EXCEPTION 'no live session for definer call' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT DISTINCT hl.thread_id
  FROM restricted.hand_links hl
  JOIN public.threads t ON t.id = hl.thread_id
  WHERE hl.writer_id = v_writer AND t.knotted_at IS NULL AND t.hidden_at IS NULL;
END;
$$;

-- Function 7: lookup only, never creates (S32).
CREATE OR REPLACE FUNCTION restricted.my_hand(thread_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = restricted, public, pg_temp
AS $$
#variable_conflict use_variable
DECLARE
  v_writer text;
  v_hand uuid;
BEGIN
  v_writer := app.session_writer_id();
  IF v_writer IS NULL THEN
    RAISE EXCEPTION 'no live session for definer call' USING ERRCODE = '42501';
  END IF;
  SELECT hl.hand_id INTO v_hand
  FROM restricted.hand_links hl
  WHERE hl.thread_id = thread_id AND hl.writer_id = v_writer;
  RETURN v_hand;
END;
$$;

-- Function 8: caller's own spool rows only (S24; aggregate reads denied).
CREATE OR REPLACE FUNCTION restricted.my_spool()
RETURNS TABLE(local_date date, unit text, units_used integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = restricted, public, pg_temp
AS $$
#variable_conflict use_variable
DECLARE
  v_writer text;
BEGIN
  v_writer := app.session_writer_id();
  IF v_writer IS NULL THEN
    RAISE EXCEPTION 'no live session for definer call' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT ds.local_date, ds.unit, ds.units_used
  FROM public.daily_spool ds
  WHERE ds.user_id = v_writer
  ORDER BY ds.local_date DESC, ds.unit;
END;
$$;

-- Function 9: caller's own timezone, in-tx only (S24). The value never
-- reaches a payload, log, or analytics event.
CREATE OR REPLACE FUNCTION restricted.my_timezone()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = restricted, public, pg_temp
AS $$
#variable_conflict use_variable
DECLARE
  v_writer text;
  v_tz text;
BEGIN
  v_writer := app.session_writer_id();
  IF v_writer IS NULL THEN
    RAISE EXCEPTION 'no live session for definer call' USING ERRCODE = '42501';
  END IF;
  SELECT wp.timezone INTO v_tz FROM public.writer_profiles wp WHERE wp.user_id = v_writer;
  RETURN v_tz;
END;
$$;

-- Function 10: pen-name claim inserts only the caller's own profile; the
-- definer stamps age_attested_at itself so it cannot be backdated (D-04).
CREATE OR REPLACE FUNCTION restricted.create_writer_profile(
  pen_name text, skeleton text, timezone text, read_languages text[], terms_version text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = restricted, public, pg_temp
AS $$
#variable_conflict use_variable
DECLARE
  v_writer text;
BEGIN
  v_writer := app.session_writer_id();
  IF v_writer IS NULL THEN
    RAISE EXCEPTION 'no live session for definer call' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.writer_profiles
    (user_id, pen_name, pen_name_skeleton, read_languages, last_signature,
     current_hand_mark_id, timezone, status, role, terms_version,
     age_attested_at, legal_hold_at, threads_stitched, kept_count,
     tz_changed_at, created_at, updated_at)
  VALUES
    (v_writer, pen_name, skeleton, read_languages, NULL, NULL, timezone,
     'active', 'writer', terms_version, date_trunc('minute', now()), NULL,
     0, 0, NULL, date_trunc('minute', now()), date_trunc('minute', now()));
END;
$$;

-- Function 11: pre-auth adapter lookup; the one definer exempt from the
-- unset-GUC rule. Returns at most the one matching row (S1, D-04).
CREATE OR REPLACE FUNCTION restricted.user_by_email(email text)
RETURNS SETOF "user"
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = restricted, public, pg_temp
AS $$
#variable_conflict use_variable
BEGIN
  RETURN QUERY
  SELECT u.* FROM public."user" u WHERE u.email = email;
END;
$$;

-- Function 12: caller's own email, recent-auth in SQL; export's only read.
CREATE OR REPLACE FUNCTION restricted.my_email()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = restricted, public, pg_temp
AS $$
#variable_conflict use_variable
DECLARE
  v_writer text;
  v_created timestamp with time zone;
  v_email text;
BEGIN
  SELECT s.user_id, s.created_at INTO v_writer, v_created
  FROM public."session" s
  WHERE s.token = current_setting('app.session_token_hash', true)
    AND s.expires_at > now();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no live session for definer call' USING ERRCODE = '42501';
  END IF;
  IF v_created <= now() - interval '10 minutes' THEN
    RAISE EXCEPTION 'recent authentication required' USING ERRCODE = '42501';
  END IF;
  SELECT u.email INTO v_email FROM public."user" u WHERE u.id = v_writer;
  RETURN v_email;
END;
$$;

-- Function 13: moderator-login only; caller role checked in SQL (S2/S13).
-- Only active/banned here: 'deleted' is tombstone_self's alone (D-07).
CREATE OR REPLACE FUNCTION restricted.set_writer_status(target_user_id text, new_status text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = restricted, public, pg_temp
AS $$
#variable_conflict use_variable
DECLARE
  v_caller text;
  v_role text;
  v_updated integer;
BEGIN
  v_caller := app.session_writer_id();
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'no live session for definer call' USING ERRCODE = '42501';
  END IF;
  SELECT wp.role INTO v_role FROM public.writer_profiles wp WHERE wp.user_id = v_caller;
  IF v_role IS NULL OR v_role NOT IN ('steward', 'owner') THEN
    RAISE EXCEPTION 'steward or owner session required' USING ERRCODE = '42501';
  END IF;
  IF new_status NOT IN ('active', 'banned') THEN
    RAISE EXCEPTION 'invalid writer status' USING ERRCODE = '22023';
  END IF;
  UPDATE public.writer_profiles wp SET status = new_status WHERE wp.user_id = target_user_id;
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated = 0 THEN
    RAISE EXCEPTION 'target writer not found' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

-- Function 14: owner-only role change, checked in SQL (S2/S13).
CREATE OR REPLACE FUNCTION restricted.set_writer_role(target_user_id text, new_role text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = restricted, public, pg_temp
AS $$
#variable_conflict use_variable
DECLARE
  v_caller text;
  v_role text;
  v_updated integer;
BEGIN
  v_caller := app.session_writer_id();
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'no live session for definer call' USING ERRCODE = '42501';
  END IF;
  SELECT wp.role INTO v_role FROM public.writer_profiles wp WHERE wp.user_id = v_caller;
  IF v_role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'owner session required' USING ERRCODE = '42501';
  END IF;
  IF new_role NOT IN ('writer', 'steward', 'owner') THEN
    RAISE EXCEPTION 'invalid writer role' USING ERRCODE = '22023';
  END IF;
  UPDATE public.writer_profiles wp SET role = new_role WHERE wp.user_id = target_user_id;
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated = 0 THEN
    RAISE EXCEPTION 'target writer not found' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

-- Function 15: owner reveal (D-08, R11). Recent-auth owner session, SQL
-- daily cap, HMAC audit only -- returns the writer id server-side only.
-- RETURNS text (not uuid): writer ids are text (user.id), so a uuid
-- return could not carry the revealed id. Drop first so re-runs stay
-- idempotent across the return-type change.
DROP FUNCTION IF EXISTS restricted.moderator_reveal(uuid, text);
CREATE FUNCTION restricted.moderator_reveal(stitch_id uuid, reason text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = restricted, public, pg_temp
AS $$
#variable_conflict use_variable
DECLARE
  v_caller text;
  v_created timestamp with time zone;
  v_role text;
  v_writer text;
  v_key bytea;
  v_cap integer;
  v_today bigint;
BEGIN
  SELECT s.user_id, s.created_at INTO v_caller, v_created
  FROM public."session" s
  WHERE s.token = current_setting('app.session_token_hash', true)
    AND s.expires_at > now();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no live session for definer call' USING ERRCODE = '42501';
  END IF;
  IF v_created <= now() - interval '10 minutes' THEN
    RAISE EXCEPTION 'recent authentication required' USING ERRCODE = '42501';
  END IF;
  SELECT wp.role INTO v_role FROM public.writer_profiles wp WHERE wp.user_id = v_caller;
  IF v_role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'owner session required' USING ERRCODE = '42501';
  END IF;
  IF reason IS NULL OR length(reason) < 1 OR length(reason) > 500 THEN
    RAISE EXCEPTION 'reveal reason required, at most 500 characters' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('restricted.reveal'));
  SELECT rl.daily_cap INTO v_cap FROM restricted.reveal_limits rl WHERE rl.id = 1;
  SELECT count(*) INTO v_today FROM restricted.reveal_audit ra
  WHERE ra.created_at >= (date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC');
  IF v_today >= v_cap THEN
    RAISE EXCEPTION 'daily reveal cap reached' USING ERRCODE = '42501';
  END IF;
  SELECT al.writer_id INTO v_writer FROM restricted.author_links al WHERE al.stitch_id = stitch_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'stitch has no author link' USING ERRCODE = 'P0002';
  END IF;
  SELECT rk.key INTO v_key FROM restricted.reveal_hmac_key rk WHERE rk.id = 1;
  IF NOT FOUND OR v_key IS NULL THEN
    RAISE EXCEPTION 'reveal hmac key not configured' USING ERRCODE = '42501';
  END IF;
  INSERT INTO restricted.reveal_audit (stitch_id, moderator_id, hmac_pair, reason, created_at)
  VALUES (stitch_id, v_caller,
          encode(hmac((v_writer || ':' || stitch_id::text)::bytea, v_key, 'sha256'), 'hex'),
          reason, date_trunc('minute', now()));
  RETURN v_writer;
END;
$$;

-- Function 16: moderator-login only (D-31). The recipient is resolved in
-- SQL from author_links, so the author id never reaches app code.
CREATE OR REPLACE FUNCTION restricted.notify_writer_of_hide(stitch_id uuid, thread_label text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = restricted, public, pg_temp
AS $$
#variable_conflict use_variable
DECLARE
  v_caller text;
  v_role text;
  v_recipient text;
  v_thread uuid;
BEGIN
  v_caller := app.session_writer_id();
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'no live session for definer call' USING ERRCODE = '42501';
  END IF;
  SELECT wp.role INTO v_role FROM public.writer_profiles wp WHERE wp.user_id = v_caller;
  IF v_role IS NULL OR v_role NOT IN ('steward', 'owner') THEN
    RAISE EXCEPTION 'steward or owner session required' USING ERRCODE = '42501';
  END IF;
  SELECT al.writer_id, s.thread_id INTO v_recipient, v_thread
  FROM restricted.author_links al
  JOIN public.stitches s ON s.id = al.stitch_id
  WHERE al.stitch_id = stitch_id;
  IF NOT FOUND THEN RETURN 0; END IF;
  INSERT INTO public.notifications
    (recipient_id, kind, actor_pen_name, stitch_id, thread_id, stitch_lead, thread_label, color_seq, read_at, created_at)
  VALUES (v_recipient, 'moderation', NULL, stitch_id, v_thread, NULL, thread_label, NULL, NULL, date_trunc('minute', now()));
  RETURN 1;
END;
$$;

-- Function 17: deletion core (D-07, R7). Recent-auth required; refuses
-- under legal hold (D-48). Purges restricted links, tombstones the
-- profile keeping only user_id, pen_name_skeleton and timestamps, and
-- scrubs the kept user row -- the only email/name write app code cannot
-- do itself, since no such grant exists (see 0004).
CREATE OR REPLACE FUNCTION restricted.tombstone_self()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = restricted, public, pg_temp
AS $$
#variable_conflict use_variable
DECLARE
  v_writer text;
  v_created timestamp with time zone;
  v_hold timestamp with time zone;
BEGIN
  SELECT s.user_id, s.created_at INTO v_writer, v_created
  FROM public."session" s
  WHERE s.token = current_setting('app.session_token_hash', true)
    AND s.expires_at > now();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no live session for definer call' USING ERRCODE = '42501';
  END IF;
  IF v_created <= now() - interval '10 minutes' THEN
    RAISE EXCEPTION 'recent authentication required' USING ERRCODE = '42501';
  END IF;
  SELECT wp.legal_hold_at INTO v_hold FROM public.writer_profiles wp WHERE wp.user_id = v_writer;
  IF FOUND AND v_hold IS NOT NULL THEN
    RAISE EXCEPTION 'writer is under legal hold' USING ERRCODE = '42501';
  END IF;
  DELETE FROM restricted.author_links al WHERE al.writer_id = v_writer;
  DELETE FROM restricted.hand_links hl WHERE hl.writer_id = v_writer;
  UPDATE public.writer_profiles wp
  SET status = 'deleted', pen_name = NULL, timezone = NULL,
      terms_version = NULL, age_attested_at = NULL, tz_changed_at = NULL,
      last_signature = NULL, current_hand_mark_id = NULL,
      read_languages = '{}'::text[], threads_stitched = 0, kept_count = 0,
      updated_at = date_trunc('minute', now())
  WHERE wp.user_id = v_writer;
  UPDATE public."user" u
  SET email = 'deleted-' || regexp_replace(v_writer, '[^A-Za-z0-9_-]', '-', 'g') || '@deleted.invalid',
      name = NULL, updated_at = date_trunc('minute', now())
  WHERE u.id = v_writer;
END;
$$;
