-- WP-A (plan 21, D-54): grants for the lifecycle email tables plus the
-- tombstone_self amendment that deletes consent rows with the account.
-- Applied after 0004's grant matrix (name order), following 0006.

-- email_consents: append-only by grant shape. INSERT sets every column
-- except id (default) and withdrawn_at (always NULL at insert, CHECKed
-- by the withdrawn_after_granted rule's null arm); UPDATE may stamp
-- withdrawn_at only; there is deliberately no DELETE grant — retention
-- is account life plus counsel's tail (D-48), and deletion runs inside
-- tombstone_self below as the definer owner.
GRANT SELECT, INSERT ON public.email_consents TO app_runtime;
-- Integrator seam (WP-F): the UPDATE grant also covers
-- withdrawn_source so withdrawConsent stamps how consent ended.
GRANT UPDATE (withdrawn_at, withdrawn_source) ON public.email_consents TO app_runtime;

-- email_preferences: own-row CRUD filtered by the session-derived
-- writer in app code (the house pattern); no DELETE.
GRANT SELECT, INSERT, UPDATE ON public.email_preferences TO app_runtime;

-- email_send_queue: operational rows; terminal rows are
-- retention-deletable by plan 09's cleanup, unlike the ledger.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.email_send_queue TO app_runtime;

-- tombstone_self (D-07), amended for plan 21: consent dies with the
-- account. Body is 0002's verbatim plus three deletes — the ledger,
-- the preferences row, and any still-queued sends. email_suppressions
-- (HMAC only) deliberately persists (F-2). CREATE OR REPLACE keeps
-- 0004's EXECUTE grants.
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
  DELETE FROM public.email_consents ec WHERE ec.user_id = v_writer;
  DELETE FROM public.email_preferences ep WHERE ep.user_id = v_writer;
  DELETE FROM public.email_send_queue sq WHERE sq.user_id = v_writer;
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
