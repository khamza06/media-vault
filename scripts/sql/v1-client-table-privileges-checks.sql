-- Run against a disposable database after the V1 migrations.
-- Check effective privileges, including inherited, PG17 MAINTAIN, and direct PUBLIC grants.
DO $$
DECLARE
  relation regclass;
  role_name text;
  privilege text;
BEGIN
  FOREACH relation IN ARRAY ARRAY[
    'public.items'::regclass, 'public.profiles'::regclass,
    'public.lists'::regclass, 'public.list_items'::regclass
  ] LOOP
    IF EXISTS (
      SELECT 1
      FROM pg_catalog.pg_class AS c,
           LATERAL pg_catalog.aclexplode(COALESCE(c.relacl, pg_catalog.acldefault('r', c.relowner))) AS acl
      WHERE c.oid = relation AND acl.grantee = 0
    ) THEN
      RAISE EXCEPTION 'Unexpected direct PUBLIC grant on %', relation;
    END IF;

    FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      FOREACH privilege IN ARRAY ARRAY['TRUNCATE', 'TRIGGER', 'REFERENCES'] LOOP
        IF pg_catalog.has_table_privilege(role_name, relation, privilege) THEN
          RAISE EXCEPTION 'Unexpected % privilege for % on %', privilege, role_name, relation;
        END IF;
      END LOOP;
      IF current_setting('server_version_num')::integer >= 170000
        AND pg_catalog.has_table_privilege(role_name, relation, 'MAINTAIN') THEN
        RAISE EXCEPTION 'Unexpected MAINTAIN privilege for % on %', role_name, relation;
      END IF;
    END LOOP;
    FOREACH privilege IN ARRAY ARRAY['INSERT', 'UPDATE', 'DELETE'] LOOP
      IF pg_catalog.has_table_privilege('anon', relation, privilege)
        OR NOT pg_catalog.has_table_privilege('authenticated', relation, privilege) THEN
        RAISE EXCEPTION 'Unexpected client % privileges on %', privilege, relation;
      END IF;
    END LOOP;
    IF NOT pg_catalog.has_table_privilege('anon', relation, 'SELECT')
      OR NOT pg_catalog.has_table_privilege('authenticated', relation, 'SELECT') THEN
      RAISE EXCEPTION 'Missing read privilege on %', relation;
    END IF;
  END LOOP;

  IF to_regclass('public.public_items') IS NULL THEN
    RAISE EXCEPTION 'Expected public.public_items to exist';
  END IF;

  relation := 'public.public_items'::regclass;
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class AS c,
         LATERAL pg_catalog.aclexplode(COALESCE(c.relacl, pg_catalog.acldefault('r', c.relowner))) AS acl
    WHERE c.oid = relation AND acl.grantee = 0
  ) THEN
    RAISE EXCEPTION 'Unexpected direct PUBLIC grant on public.public_items';
  END IF;
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF NOT pg_catalog.has_table_privilege(role_name, 'public.public_items'::regclass, 'SELECT') THEN
      RAISE EXCEPTION 'Missing SELECT privilege for % on public.public_items', role_name;
    END IF;
    FOREACH privilege IN ARRAY ARRAY['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'TRIGGER', 'REFERENCES'] LOOP
      IF pg_catalog.has_table_privilege(role_name, 'public.public_items'::regclass, privilege) THEN
        RAISE EXCEPTION 'Unexpected % privilege for % on public.public_items', privilege, role_name;
      END IF;
    END LOOP;
  END LOOP;
END
$$;

SELECT 'client_table_privileges_ok' AS check_result;
