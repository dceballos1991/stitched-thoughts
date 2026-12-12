-- 02b 0001: extensions + session-identity helper (D-02, D-04; S1/E21).
-- pg_trgm is also created by the generated baseline (02a prepended the
-- line so an empty DB can migrate); IF NOT EXISTS keeps either order safe.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE SCHEMA IF NOT EXISTS app;

-- Identity convention: callers set the transaction-local GUC
-- app.session_token_hash (sha256 hex of the presented bearer token;
-- session.token stores that hash) inside sql.begin. This helper derives
-- the writer in SQL and returns NULL when the GUC matches no live
-- session; writer-bound definers in 0002 raise 42501 on NULL.
CREATE OR REPLACE FUNCTION app.session_writer_id()
RETURNS text
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT s.user_id
  FROM public."session" s
  WHERE s.token = current_setting('app.session_token_hash', true)
    AND s.expires_at > now()
$$;
