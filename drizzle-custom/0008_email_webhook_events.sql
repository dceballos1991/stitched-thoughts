-- WP-H (plan 21): grants for email_webhook_events, the append-only
-- Resend webhook outcome log the pause-trigger counters read.
-- Applied after 0007 (name order), following the 0006/0007 pattern.
--
-- Append-only by grant shape apart from retention: INSERT stamps the
-- row, SELECT serves the per-HMAC repeat check and WP-C's brake reads,
-- DELETE exists only so plan 09's retention job can purge aged rows
-- (the email_log precedent in 0004). No UPDATE: a recorded delivery
-- outcome never changes. Suppressions stay in email_suppressions.
GRANT SELECT, INSERT, DELETE ON public.email_webhook_events TO app_runtime;
