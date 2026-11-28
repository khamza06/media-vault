-- Disposable media_vault_phase3c database only. Supply -v migration=/path/file.sql.
\set ON_ERROR_STOP on
DO $$ BEGIN
  IF current_database() <> 'media_vault_phase3c' OR current_setting('server_version_num')::integer / 10000 <> 17 THEN
    RAISE EXCEPTION 'Dedicated PostgreSQL 17 fixture database required';
  END IF;
END $$;

CREATE FUNCTION pg_temp.assert_timestamp_search_path() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc
    WHERE oid = 'public.set_updated_at()'::regprocedure
      AND prorettype = 'pg_catalog.trigger'::regtype
      AND NOT prosecdef
      AND proconfig @> ARRAY['search_path=pg_catalog, pg_temp']
  ) THEN
    RAISE EXCEPTION 'UNPINNED_TIMESTAMP_SEARCH_PATH';
  END IF;
END $$;

\if :{?check_only}
SELECT pg_temp.assert_timestamp_search_path();
\quit
\endif

INSERT INTO auth.users (id) VALUES
  ('10000000-0000-4000-8000-000000000001'),
  ('10000000-0000-4000-8000-000000000002');
INSERT INTO public.profiles (id, display_name, is_public, updated_at)
VALUES ('10000000-0000-4000-8000-000000000001', 'Synthetic owner', false, '2000-01-01 UTC');
INSERT INTO public.lists (id, user_id, name, is_public, updated_at)
VALUES ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001',
        'Synthetic list', false, '2000-01-01 UTC');

CREATE TEMP VIEW timestamp_fixture_state AS
SELECT jsonb_build_object(
  'function', to_jsonb(p) - 'proconfig',
  'other_settings', ARRAY(
    SELECT setting FROM unnest(p.proconfig) AS setting WHERE setting NOT LIKE 'search_path=%' ORDER BY setting
  ),
  'triggers', (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.oid) FROM pg_catalog.pg_trigger t WHERE t.tgfoid = p.oid),
  'table_security', (
    SELECT jsonb_agg(jsonb_build_array(c.oid, c.relowner, c.relacl, c.relrowsecurity, c.relforcerowsecurity) ORDER BY c.oid)
    FROM pg_catalog.pg_class c WHERE c.oid IN ('public.profiles'::regclass, 'public.lists'::regclass)
  ),
  'policies', (
    SELECT jsonb_agg(to_jsonb(pol) ORDER BY pol.oid) FROM pg_catalog.pg_policy pol
    WHERE pol.polrelid IN ('public.profiles'::regclass, 'public.lists'::regclass)
  ),
  'profiles', (SELECT jsonb_agg(to_jsonb(profile) ORDER BY profile.id) FROM public.profiles profile),
  'lists', (SELECT jsonb_agg(to_jsonb(list) ORDER BY list.id) FROM public.lists list)
) AS state
FROM pg_catalog.pg_proc p WHERE p.oid = 'public.set_updated_at()'::regprocedure;

CREATE TEMP TABLE timestamp_fixture_before AS TABLE timestamp_fixture_state;
\i :migration
SELECT pg_temp.assert_timestamp_search_path();
\i :migration
SELECT pg_temp.assert_timestamp_search_path();
DO $$ BEGIN
  IF (SELECT state FROM timestamp_fixture_before) IS DISTINCT FROM (SELECT state FROM timestamp_fixture_state) THEN
    RAISE EXCEPTION 'Unexpected function, trigger, security metadata or existing row change';
  END IF;
END $$;
\echo PASS function, trigger, privileges, RLS and data preserved after apply and replay

BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claim.sub" = '10000000-0000-4000-8000-000000000001';
SET LOCAL search_path = auth, public, pg_catalog;
DO $$
DECLARE
  applied_at timestamptz;
BEGIN
  UPDATE public.profiles SET display_name = 'Renamed owner'
    WHERE id = '10000000-0000-4000-8000-000000000001' RETURNING updated_at INTO applied_at;
  IF NOT FOUND OR applied_at IS DISTINCT FROM pg_catalog.transaction_timestamp() THEN
    RAISE EXCEPTION 'Owner profile timestamp was not updated';
  END IF;
  UPDATE public.lists SET name = 'Renamed list'
    WHERE id = '20000000-0000-4000-8000-000000000001' RETURNING updated_at INTO applied_at;
  IF NOT FOUND OR applied_at IS DISTINCT FROM pg_catalog.transaction_timestamp() THEN
    RAISE EXCEPTION 'Owner list timestamp was not updated';
  END IF;
  IF current_setting('search_path') <> 'auth, public, pg_catalog' THEN
    RAISE EXCEPTION 'Trigger changed caller search_path';
  END IF;
END $$;
ROLLBACK;
\echo PASS authenticated owner updates both timestamp triggers

BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claim.sub" = '10000000-0000-4000-8000-000000000002';
DO $$ BEGIN
  UPDATE public.profiles SET display_name = 'Unexpected update'
    WHERE id = '10000000-0000-4000-8000-000000000001';
  IF FOUND THEN RAISE EXCEPTION 'Non-owner updated a profile'; END IF;
  UPDATE public.lists SET name = 'Unexpected update'
    WHERE id = '20000000-0000-4000-8000-000000000001';
  IF FOUND THEN RAISE EXCEPTION 'Non-owner updated a list'; END IF;
END $$;
ROLLBACK;
\echo PASS authenticated non-owner cannot update either private row

BEGIN;
SET LOCAL ROLE anon;
DO $$ BEGIN
  IF EXISTS (SELECT FROM public.profiles) OR EXISTS (SELECT FROM public.lists) THEN
    RAISE EXCEPTION 'Anonymous role saw private rows';
  END IF;
  BEGIN
    UPDATE public.profiles SET display_name = 'Unexpected update';
    RAISE EXCEPTION 'Anonymous role has UPDATE on profiles';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.lists SET name = 'Unexpected update';
    RAISE EXCEPTION 'Anonymous role has UPDATE on lists';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
ROLLBACK;
\echo PASS anonymous role cannot see or update either private row
