-- 02b 0004: role shells + least-privilege column-grant matrix (E20/S2).
-- REVOKE ALL first, then grant per matrix. Restricted tables carry no
-- grants to any app role; access is through 0002 definers only.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    CREATE ROLE app_runtime;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_moderator') THEN
    CREATE ROLE app_moderator NOLOGIN;
  END IF;
END;
$$;

REVOKE ALL ON SCHEMA restricted FROM PUBLIC, app_runtime, app_moderator;
REVOKE ALL ON SCHEMA app FROM PUBLIC, app_runtime, app_moderator;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, app_runtime, app_moderator;
REVOKE ALL ON ALL TABLES IN SCHEMA restricted FROM PUBLIC, app_runtime, app_moderator;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, app_runtime, app_moderator;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA restricted FROM PUBLIC, app_runtime, app_moderator;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC, app_runtime, app_moderator;

-- Schema usage only: function execution needs it, table access stays shut.
GRANT USAGE ON SCHEMA public TO app_runtime, app_moderator;
GRANT USAGE ON SCHEMA restricted TO app_runtime, app_moderator;
GRANT USAGE ON SCHEMA app TO app_runtime, app_moderator;

-- user: no app_runtime grant on email at all. Adapter lookup goes through
-- user_by_email (#11), own email through my_email (#12), and the deletion
-- scrub through tombstone_self (#17) -- an email UPDATE grant would be an
-- account-takeover primitive.
GRANT SELECT (id, name, email_verified, image, created_at, updated_at)
  ON public."user" TO app_runtime;
GRANT INSERT ON public."user" TO app_runtime;
GRANT UPDATE (updated_at, email_verified, name, image)
  ON public."user" TO app_runtime;
GRANT SELECT ON public."user" TO app_moderator;

GRANT SELECT, INSERT, UPDATE, DELETE ON public."session" TO app_runtime;
GRANT SELECT ON public."session" TO app_moderator;
GRANT SELECT, INSERT, UPDATE, DELETE ON public."account" TO app_runtime;
GRANT SELECT ON public."account" TO app_moderator;
GRANT SELECT, INSERT, UPDATE, DELETE ON public."verification" TO app_runtime;
GRANT SELECT ON public."verification" TO app_moderator;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.passkey TO app_runtime;

-- writer_profiles: no SELECT on timezone (S24), no INSERT (claim goes
-- through create_writer_profile #10), never role/status/pen_name/
-- pen_name_skeleton/legal_hold_at. Moderator status writes go through
-- set_writer_status (#13); there is no direct moderator UPDATE grant.
GRANT SELECT (user_id, pen_name, pen_name_skeleton, read_languages,
              last_signature, current_hand_mark_id, status, role,
              terms_version, age_attested_at, legal_hold_at, threads_stitched,
              kept_count, tz_changed_at, created_at, updated_at)
  ON public.writer_profiles TO app_runtime;
GRANT UPDATE (read_languages, last_signature, current_hand_mark_id, timezone,
              tz_changed_at, threads_stitched, kept_count)
  ON public.writer_profiles TO app_runtime;
GRANT SELECT ON public.writer_profiles TO app_moderator;

GRANT SELECT, INSERT ON public.threads TO app_runtime;
GRANT UPDATE (stitch_count, word_count, char_count, keep_count, bucket,
              rank_score, rank_band, rank_dirty, last_stitch_at, knotted_at,
              opener_hand_id)
  ON public.threads TO app_runtime;
GRANT SELECT ON public.threads TO app_moderator;
GRANT UPDATE (hidden_at) ON public.threads TO app_moderator;

GRANT SELECT, INSERT ON public.stitches TO app_runtime;
GRANT UPDATE (signature, hand_mark_id, display_pen_name)
  ON public.stitches TO app_runtime;
GRANT SELECT ON public.stitches TO app_moderator;
GRANT UPDATE (hidden_at) ON public.stitches TO app_moderator;
GRANT SELECT, INSERT ON public.strand_knots TO app_runtime;
GRANT SELECT ON public.strand_knots TO app_moderator;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.hand_marks TO app_runtime;
GRANT SELECT ON public.hand_marks TO app_moderator;
GRANT UPDATE (deleted_at) ON public.hand_marks TO app_moderator;

-- daily_spool: plan 05's D-39 upsert reads the conflict row (SET/WHERE/
-- RETURNING on units_used), which Postgres privilege-checks as SELECT --
-- verified by probe: INSERT/UPDATE alone cannot execute the upsert shape.
-- So app_runtime holds SELECT, but row-level security scopes every spool
-- row to the GUC-derived writer: no other writer's row is ever visible,
-- preserving the S24 intent (no aggregate spool read) that a bare SELECT
-- grant would break. Reads still go through my_spool (#8) in app code.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.daily_spool TO app_runtime;
ALTER TABLE public.daily_spool ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS daily_spool_own_rows ON public.daily_spool;
CREATE POLICY daily_spool_own_rows ON public.daily_spool
  FOR ALL TO app_runtime
  USING (user_id = app.session_writer_id())
  WITH CHECK (user_id = app.session_writer_id());

GRANT SELECT, INSERT, UPDATE ON public.seeds TO app_runtime;
GRANT SELECT, INSERT, UPDATE ON public.seeds TO app_moderator;
GRANT SELECT, INSERT ON public.tags TO app_runtime;
GRANT SELECT, INSERT ON public.tags TO app_moderator;
GRANT SELECT, INSERT ON public.thread_tags TO app_runtime;
GRANT SELECT, INSERT ON public.thread_tags TO app_moderator;

GRANT SELECT, INSERT, DELETE ON public.keeps TO app_runtime;
GRANT SELECT ON public.keeps TO app_moderator;
GRANT SELECT, INSERT, DELETE ON public.follows TO app_runtime;
GRANT SELECT ON public.follows TO app_moderator;
GRANT SELECT, INSERT, DELETE ON public.thread_blocks TO app_runtime;
GRANT SELECT ON public.thread_blocks TO app_moderator;
GRANT SELECT, INSERT, DELETE ON public.read_markers TO app_runtime;
GRANT UPDATE (last_stitch_id, seq) ON public.read_markers TO app_runtime;
GRANT SELECT ON public.read_markers TO app_moderator;

GRANT SELECT, INSERT, DELETE ON public.invites TO app_runtime;
GRANT UPDATE (accepted_at) ON public.invites TO app_runtime;
GRANT SELECT ON public.invites TO app_moderator;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.notifications TO app_runtime;
GRANT SELECT ON public.notifications TO app_moderator;

GRANT SELECT, INSERT ON public.reports TO app_runtime;
GRANT UPDATE (reporter_id) ON public.reports TO app_runtime;
GRANT SELECT ON public.reports TO app_moderator;
GRANT UPDATE (status, decided_at) ON public.reports TO app_moderator;

GRANT INSERT, SELECT ON public.moderation_actions TO app_runtime;
GRANT INSERT, SELECT ON public.moderation_actions TO app_moderator;

GRANT SELECT, INSERT ON public.public_stats_snapshots TO app_runtime;
GRANT SELECT ON public.public_stats_snapshots TO app_moderator;
GRANT SELECT, INSERT ON public.tags_daily_counts TO app_runtime;
GRANT SELECT ON public.tags_daily_counts TO app_moderator;

-- DELETE on job_runs/email_log serves plan 09's 90/30-day retention
-- purges under the runtime login (folded from 0006_plan09_job_grants
-- by plan 16 at baseline regeneration, D-27; was a standalone file).
GRANT SELECT, INSERT, UPDATE, DELETE ON public.job_runs TO app_runtime;
GRANT SELECT ON public.job_runs TO app_moderator;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.email_log TO app_runtime;
GRANT SELECT, INSERT ON public.email_suppressions TO app_runtime;

-- audit_log: INSERT only for the runtime (no SELECT, S2); sequence usage
-- so the bigserial default can fire on INSERT.
GRANT INSERT ON public.audit_log TO app_runtime;
GRANT INSERT, SELECT ON public.audit_log TO app_moderator;
GRANT USAGE ON SEQUENCE public.audit_log_id_seq TO app_runtime, app_moderator;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.rate_limit_windows TO app_runtime;

-- EXECUTE per function (REVOKE ALL above cleared PUBLIC and both roles).
GRANT EXECUTE ON FUNCTION restricted.get_or_create_hand(uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION restricted.insert_author_link(uuid, text) TO app_runtime;
GRANT EXECUTE ON FUNCTION restricted.find_stitch_by_mutation(text) TO app_runtime;
GRANT EXECUTE ON FUNCTION restricted.fanout_stitch_notifications(uuid, text, uuid, uuid, integer) TO app_runtime;
GRANT EXECUTE ON FUNCTION restricted.my_anonymous_stitches() TO app_runtime;
GRANT EXECUTE ON FUNCTION restricted.my_active_threads() TO app_runtime;
GRANT EXECUTE ON FUNCTION restricted.my_hand(uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION restricted.my_spool() TO app_runtime;
GRANT EXECUTE ON FUNCTION restricted.my_timezone() TO app_runtime;
GRANT EXECUTE ON FUNCTION restricted.create_writer_profile(text, text, text, text[], text) TO app_runtime;
GRANT EXECUTE ON FUNCTION restricted.user_by_email(text) TO app_runtime;
GRANT EXECUTE ON FUNCTION restricted.my_email() TO app_runtime;
GRANT EXECUTE ON FUNCTION restricted.tombstone_self() TO app_runtime;
GRANT EXECUTE ON FUNCTION restricted.set_writer_status(text, text) TO app_moderator;
GRANT EXECUTE ON FUNCTION restricted.set_writer_role(text, text) TO app_moderator;
GRANT EXECUTE ON FUNCTION restricted.moderator_reveal(uuid, text) TO app_moderator;
GRANT EXECUTE ON FUNCTION restricted.notify_writer_of_hide(uuid, text) TO app_moderator;
GRANT EXECUTE ON FUNCTION app.session_writer_id() TO app_runtime, app_moderator;

-- Trigger guards in public: callable by the two app roles only.
REVOKE ALL ON FUNCTION public.guard_stitch_insert() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.guard_stitch_update() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.guard_thread_update() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.guard_thread_tags() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.guard_timezone_update() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.guard_snapshot_immutable() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.guard_stitch_insert() TO app_runtime, app_moderator;
GRANT EXECUTE ON FUNCTION public.guard_stitch_update() TO app_runtime, app_moderator;
GRANT EXECUTE ON FUNCTION public.guard_thread_update() TO app_runtime, app_moderator;
GRANT EXECUTE ON FUNCTION public.guard_thread_tags() TO app_runtime, app_moderator;
GRANT EXECUTE ON FUNCTION public.guard_timezone_update() TO app_runtime, app_moderator;
GRANT EXECUTE ON FUNCTION public.guard_snapshot_immutable() TO app_runtime, app_moderator;
