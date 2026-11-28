-- The timestamp trigger needs only PostgreSQL built-ins. Keep its OID and ACL.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';

ALTER FUNCTION public.set_updated_at() SET search_path TO pg_catalog, pg_temp;

COMMIT;
