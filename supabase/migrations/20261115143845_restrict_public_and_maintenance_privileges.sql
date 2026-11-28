-- Complete the client ACL hardening after the original #19.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';

REVOKE SELECT, MAINTAIN
  ON TABLE public.items, public.profiles, public.lists, public.list_items
  FROM PUBLIC;

REVOKE MAINTAIN
  ON TABLE public.items, public.profiles, public.lists, public.list_items
  FROM anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
