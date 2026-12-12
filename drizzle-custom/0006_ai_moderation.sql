-- WP-A (plan 20): AI moderation definers + grants for the five
-- moderation tables. Applied after 0004's grant matrix (name order).
-- writer_repeat_bucket derives the caller in SQL (D-04) and returns a
-- bucket only; the ai_notify_* arms run on the moderator login alone
-- (M4 system actor: no session to present, no caller-supplied flag).

-- Repeat corroboration (M13.2): trigram similarity of the candidate
-- against the writer's 20 most recent stitches. 'exact' on identical
-- text, 'near' at similarity >= 0.9, else 'none'. Returns the bucket
-- only — never writer ids, never recent texts, to app memory.
DROP FUNCTION IF EXISTS restricted.writer_repeat_bucket(text);
CREATE FUNCTION restricted.writer_repeat_bucket(candidate text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = restricted, public, pg_temp
AS $$
#variable_conflict use_variable
DECLARE
  v_writer text;
  v_best double precision;
BEGIN
  v_writer := app.session_writer_id();
  IF v_writer IS NULL THEN
    RAISE EXCEPTION 'no live session for definer call' USING ERRCODE = '42501';
  END IF;
  IF candidate IS NULL OR length(btrim(candidate)) = 0 THEN
    RETURN 'none';
  END IF;
  SELECT max(similarity(s.text, candidate)) INTO v_best
  FROM (
    SELECT s.text
    FROM restricted.author_links al
    JOIN public.stitches s ON s.id = al.stitch_id
    WHERE al.writer_id = v_writer
    ORDER BY al.created_at DESC
    LIMIT 20
  ) s;
  IF v_best IS NULL THEN RETURN 'none'; END IF;
  IF v_best >= 0.999 THEN RETURN 'exact'; END IF;
  IF v_best >= 0.9 THEN RETURN 'near'; END IF;
  RETURN 'none';
END;
$$;

-- System-arm hide notice (M4/D-53): moderator-login only. Resolves the
-- author from author_links in SQL exactly like notify_writer_of_hide,
-- inserts the kind='moderation' row with moderation_category set, and
-- returns the inserted count only. No session/role check inside: the
-- login itself is the authority (only app_moderator can execute).
DROP FUNCTION IF EXISTS restricted.ai_notify_writer_of_hide(uuid, text, text);
CREATE FUNCTION restricted.ai_notify_writer_of_hide(
  stitch_id uuid, thread_label text, category text
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = restricted, public, pg_temp
AS $$
#variable_conflict use_variable
DECLARE
  v_recipient text;
  v_thread uuid;
BEGIN
  IF category IS NULL OR category NOT IN (
    'legal-dox','legal-threat','legal-minor','legal-harassment',
    'spam-repeat','not-writing','graphic','second-read-kept'
  ) THEN
    RAISE EXCEPTION 'invalid moderation category' USING ERRCODE = '22023';
  END IF;
  SELECT al.writer_id, s.thread_id INTO v_recipient, v_thread
  FROM restricted.author_links al
  JOIN public.stitches s ON s.id = al.stitch_id
  WHERE al.stitch_id = stitch_id;
  IF NOT FOUND THEN RETURN 0; END IF;
  INSERT INTO public.notifications
    (recipient_id, kind, actor_pen_name, stitch_id, thread_id, stitch_lead, thread_label, color_seq, moderation_category, read_at, created_at)
  VALUES (v_recipient, 'moderation', NULL, stitch_id, v_thread, NULL, thread_label, NULL, category, NULL, date_trunc('minute', now()));
  RETURN 1;
END;
$$;

-- Second-read kept notice (plan 20 §Plan-10 integration pt 4): the
-- recipient is resolved from the review-text row's writer in SQL.
-- thread_id is required by the notifications shape; a second-read text
-- is not a stitch yet, so thread_id comes from the job/attempt context
-- when present, else the earliest thread of the writer is never
-- guessed — callers pass the thread via the linked attempt's stitch
-- thread when known. Here: resolve through moderation_attempts when
-- the attempt names a stitch, otherwise no row is written (RETURN 0)
-- and WP-D delivers the bell row through its own path. This arm is
-- kept for the stitch-linked case only.
DROP FUNCTION IF EXISTS restricted.ai_notify_second_read(uuid, text);
CREATE FUNCTION restricted.ai_notify_second_read(
  review_text_id uuid, category text
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = restricted, public, pg_temp
AS $$
#variable_conflict use_variable
DECLARE
  v_recipient text;
  v_thread uuid;
BEGIN
  IF category IS NULL OR category NOT IN (
    'legal-dox','legal-threat','legal-minor','legal-harassment',
    'spam-repeat','not-writing','graphic','second-read-kept'
  ) THEN
    RAISE EXCEPTION 'invalid moderation category' USING ERRCODE = '22023';
  END IF;
  SELECT rt.writer_id, s.thread_id INTO v_recipient, v_thread
  FROM public.moderation_review_texts rt
  JOIN public.moderation_attempts ma ON ma.id = rt.attempt_id
  JOIN public.stitches s ON s.id = ma.stitch_id
  WHERE rt.id = review_text_id;
  IF NOT FOUND THEN RETURN 0; END IF;
  INSERT INTO public.notifications
    (recipient_id, kind, actor_pen_name, stitch_id, thread_id, stitch_lead, thread_label, color_seq, moderation_category, read_at, created_at)
  VALUES (v_recipient, 'moderation', NULL, NULL, v_thread, NULL, NULL, NULL, category, NULL, date_trunc('minute', now()));
  RETURN 1;
END;
$$;

-- Grants (plan 20 §Schema): publish cores (app_runtime) insert verdict,
-- attempt, job, cache and review-text rows inside publishTx; queue and
-- worker reads/writes run moderator-side. app_runtime holds DELETE for
-- the deleteAccount purge; the worker's job CAS rides UPDATE on the
-- bookkeeping columns only.
GRANT EXECUTE ON FUNCTION restricted.writer_repeat_bucket(text) TO app_runtime;
GRANT EXECUTE ON FUNCTION restricted.ai_notify_writer_of_hide(uuid, text, text) TO app_moderator;
GRANT EXECUTE ON FUNCTION restricted.ai_notify_second_read(uuid, text) TO app_moderator;
GRANT EXECUTE ON FUNCTION restricted.fanout_stitch_notifications(uuid, text, uuid, uuid, integer) TO app_moderator;

GRANT INSERT ON public.moderation_verdicts TO app_runtime;
GRANT INSERT ON public.moderation_attempts TO app_runtime;
GRANT INSERT ON public.moderation_review_jobs TO app_runtime;
GRANT INSERT, SELECT ON public.moderation_text_cache TO app_runtime;
GRANT INSERT ON public.moderation_review_texts TO app_runtime;
GRANT UPDATE (status, attempts, run_after, verdict_id, last_error_name, updated_at)
  ON public.moderation_review_jobs TO app_runtime;
GRANT DELETE ON public.moderation_attempts TO app_runtime;
GRANT DELETE ON public.moderation_verdicts TO app_runtime;
GRANT DELETE ON public.moderation_review_jobs TO app_runtime;
GRANT DELETE ON public.moderation_text_cache TO app_runtime;
GRANT DELETE ON public.moderation_review_texts TO app_runtime;
-- WP-C fix (build-notes "mod WP-C"): DELETE ... WHERE reads the filtered
-- column, so the deleteAccount purge needs column SELECT on exactly the
-- filter columns — no row content ever reaches app code through this.
GRANT SELECT (stitch_id) ON public.moderation_attempts TO app_runtime;
GRANT SELECT (stitch_id) ON public.moderation_verdicts TO app_runtime;
GRANT SELECT (stitch_id) ON public.moderation_review_jobs TO app_runtime;
GRANT SELECT (writer_id) ON public.moderation_review_texts TO app_runtime;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.moderation_verdicts TO app_moderator;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.moderation_attempts TO app_moderator;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.moderation_review_jobs TO app_moderator;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.moderation_text_cache TO app_moderator;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.moderation_review_texts TO app_moderator;

-- Tier-2 keep stamps a quarantined stitch's fan-out quoteless-to-quoted,
-- and clears quarantine on stitches (hidden_at UPDATE already granted
-- in 0004; the opening case rides threads.hidden_at from 0004).
GRANT UPDATE (stitch_lead, thread_label) ON public.notifications TO app_moderator;
GRANT UPDATE (quarantined_at) ON public.stitches TO app_moderator;

-- Integrator consolidation (plan 20): the retention-purge column
-- grants formerly in 0007 live here so the AI-moderation grants are
-- one file inside the single pre-launch baseline set (D-27). App
-- DELETE ... WHERE needs SELECT on the filtered columns (probed in
-- WP-D); no row content beyond ids/timestamps/status is readable
-- through these, and full-table SELECT stays moderator-only.
GRANT SELECT (id, created_at) ON public.moderation_attempts TO app_runtime;
GRANT SELECT (id, status, updated_at) ON public.moderation_review_jobs TO app_runtime;
GRANT SELECT (id, created_at) ON public.moderation_review_texts TO app_runtime;

-- Moderator fan-out arm (integrator, plan 20 §Tier-2 worker): the
-- session fanout definer derives the caller from the writer session
-- (D-04), which the tier-2 worker does not hold. This arm derives
-- everything from the stitch row instead: thread, hand, signature
-- and actor pen name from the stitch, the author (excluded from
-- recipients, exactly like the session arm excludes its caller)
-- from author_links. Inserts the 'stitched' rows (quotes stay NULL
-- for the caller's same-tx stamp, like plan 05) and, when the
-- thread knotted on this stitch, its 'knotted' rows too. Moderator
-- login only; returns the inserted count only.
DROP FUNCTION IF EXISTS restricted.ai_fanout_stitch_notifications(uuid, integer);
CREATE FUNCTION restricted.ai_fanout_stitch_notifications(
  stitch_id uuid, color_seq integer
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = restricted, public, pg_temp
AS $$
#variable_conflict use_variable
DECLARE
  v_thread uuid;
  v_hand uuid;
  v_signature text;
  v_actor_pen text;
  v_author text;
  v_knotted timestamp with time zone;
  v_inserted integer := 0;
  v_n integer;
BEGIN
  SELECT s.thread_id, s.hand_id, s.signature, s.display_pen_name
    INTO v_thread, v_hand, v_signature, v_actor_pen
  FROM public.stitches s
  WHERE s.id = stitch_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'stitch not found' USING ERRCODE = '22023';
  END IF;
  IF v_signature <> 'named' THEN v_actor_pen := NULL; END IF;
  SELECT al.writer_id INTO v_author
  FROM restricted.author_links al
  WHERE al.stitch_id = stitch_id;
  INSERT INTO public.notifications
    (recipient_id, kind, actor_pen_name, stitch_id, thread_id, stitch_lead, thread_label, color_seq, read_at, created_at)
  SELECT DISTINCT hl.writer_id, 'stitched', v_actor_pen, stitch_id, v_thread, NULL::text, NULL::text, color_seq, NULL::timestamptz, date_trunc('minute', now())
  FROM restricted.hand_links hl
  WHERE hl.thread_id = v_thread AND hl.writer_id IS DISTINCT FROM v_author
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_inserted := v_inserted + v_n;
  SELECT t.knotted_at INTO v_knotted FROM public.threads t WHERE t.id = v_thread;
  IF v_knotted IS NOT NULL THEN
    INSERT INTO public.notifications
      (recipient_id, kind, actor_pen_name, stitch_id, thread_id, stitch_lead, thread_label, color_seq, read_at, created_at)
    SELECT DISTINCT hl.writer_id, 'knotted', NULL::text, NULL::uuid, v_thread, NULL::text, NULL::text, NULL::integer, NULL::timestamptz, date_trunc('minute', now())
    FROM restricted.hand_links hl
    WHERE hl.thread_id = v_thread AND hl.writer_id IS DISTINCT FROM v_author
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_inserted := v_inserted + v_n;
  END IF;
  RETURN v_inserted;
END;
$$;

GRANT EXECUTE ON FUNCTION restricted.ai_fanout_stitch_notifications(uuid, integer) TO app_moderator;

-- Quarantined-opening guard exemption (integrator, plan 20): the
-- publish flow inserts a quarantined opening thread hidden_at-set
-- together with its hidden+quarantined stitch, so no empty thread
-- is ever visible. Exempt exactly that stitch shape from the
-- hidden-thread refusal; every other stitch into a hidden thread
-- still refuses. Same body as 0003 otherwise.
CREATE OR REPLACE FUNCTION public.guard_stitch_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, restricted, pg_temp
AS $$
DECLARE
  v_knotted timestamp with time zone;
  v_hidden timestamp with time zone;
  v_count integer;
  v_last_hand uuid;
  v_hand_count integer;
  v_other_signature boolean;
BEGIN
  SELECT t.knotted_at, t.hidden_at INTO v_knotted, v_hidden
  FROM public.threads t WHERE t.id = NEW.thread_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'stitch thread not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_knotted IS NOT NULL THEN
    RAISE EXCEPTION 'thread is knotted' USING ERRCODE = '22023';
  END IF;
  IF v_hidden IS NOT NULL
     AND NOT (NEW.hidden_at IS NOT NULL AND NEW.quarantined_at IS NOT NULL) THEN
    RAISE EXCEPTION 'thread is hidden' USING ERRCODE = '22023';
  END IF;
  SELECT count(*) INTO v_count FROM public.stitches s WHERE s.thread_id = NEW.thread_id;
  IF v_count >= 8 THEN
    RAISE EXCEPTION 'thread already has 8 stitches' USING ERRCODE = '22023';
  END IF;
  SELECT s.hand_id INTO v_last_hand FROM public.stitches s
  WHERE s.thread_id = NEW.thread_id ORDER BY s.seq DESC LIMIT 1;
  IF FOUND AND v_last_hand = NEW.hand_id THEN
    RAISE EXCEPTION 'twice in a row' USING ERRCODE = '22023';
  END IF;
  SELECT count(*) INTO v_hand_count FROM public.stitches s
  WHERE s.thread_id = NEW.thread_id AND s.hand_id = NEW.hand_id;
  IF v_hand_count >= 2 THEN
    RAISE EXCEPTION 'third stitch by the same hand' USING ERRCODE = '22023';
  END IF;
  SELECT EXISTS (SELECT 1 FROM public.stitches s
                 WHERE s.thread_id = NEW.thread_id AND s.hand_id = NEW.hand_id
                   AND s.signature <> NEW.signature) INTO v_other_signature;
  IF v_other_signature THEN
    RAISE EXCEPTION 'hand signature is locked in this thread' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;
