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
