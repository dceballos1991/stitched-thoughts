-- 02b 0005: audit_log is append-only (D-45 guard). The owner purge path
-- is a documented manual step (disable/drop this trigger), never a grant.

CREATE OR REPLACE FUNCTION public.guard_audit_append_only()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, restricted, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only' USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS audit_log_append_only ON public.audit_log;
CREATE TRIGGER audit_log_append_only
BEFORE UPDATE OR DELETE ON public.audit_log
FOR EACH ROW EXECUTE FUNCTION public.guard_audit_append_only();

REVOKE ALL ON FUNCTION public.guard_audit_append_only() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.guard_audit_append_only()
  TO app_runtime, app_moderator;
