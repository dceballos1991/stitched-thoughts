-- plan 09 (jobs): the nightly retention purges DELETE from email_log
-- (30-day purge, S25) and job_runs (90-day purge), but 0004 granted
-- app_runtime no DELETE on either table, so cleanup-auth could not run
-- under the runtime login. Pre-launch (D-27): the integrator may fold
-- these two grants into 0004 at the next baseline regeneration instead
-- of keeping this file. Idempotent like every drizzle-custom file.
GRANT DELETE ON public.email_log TO app_runtime;
GRANT DELETE ON public.job_runs TO app_runtime;
