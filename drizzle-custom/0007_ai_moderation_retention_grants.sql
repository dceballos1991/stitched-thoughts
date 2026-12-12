-- WP-D (plan 20): retention purge grants for the nightly cleanup.
-- 0006 gave app_runtime DELETE on the moderation tables but no
-- SELECT, and a DELETE whose WHERE reads created_at/status needs
-- SELECT on those columns — so plan 09's cleanup (app_runtime)
-- could not purge moderation_attempts / moderation_review_jobs /
-- moderation_review_texts at all (probed: permission denied).
-- These narrow column grants cover exactly the purge predicates;
-- no row data beyond ids/timestamps is readable through them for
-- purge purposes, and full-table SELECT stays moderator-only.

GRANT SELECT (id, created_at) ON public.moderation_attempts TO app_runtime;
GRANT SELECT (id, status, updated_at) ON public.moderation_review_jobs TO app_runtime;
GRANT SELECT (id, created_at) ON public.moderation_review_texts TO app_runtime;
