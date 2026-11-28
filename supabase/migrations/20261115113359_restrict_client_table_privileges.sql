-- RLS governs rows, but does not cover TRUNCATE or other table-level privileges.
-- Keep authenticated CRUD and public-read policies intact.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';

REVOKE TRUNCATE, TRIGGER, REFERENCES
  ON TABLE public.items, public.profiles, public.lists, public.list_items
  FROM PUBLIC, anon, authenticated;

REVOKE INSERT, UPDATE, DELETE
  ON TABLE public.items, public.profiles, public.lists, public.list_items
  FROM PUBLIC, anon;

COMMIT;
