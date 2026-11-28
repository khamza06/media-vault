BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';
SET LOCAL search_path = pg_catalog;
-- Allow a PostgreSQL 17 CREATEROLE migration executor to transfer view ownership.
SET LOCAL createrole_self_grant = 'set';

DO $guard$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_class c
    WHERE c.oid = to_regclass('public.public_items') AND c.relkind = 'v'
      AND c.reloptions @> ARRAY['security_barrier=true', 'security_invoker=false']
      -- PG17 deparse hashes with search_path = pg_catalog: progress reconciliation and masked legacy metadata.
      AND md5(pg_get_viewdef(c.oid, false)) IN ('1097be860b9af53567b4ad60d165e5b6', '4b49ac3c81bfb80f3420657e91d3a5fd')
      AND NOT EXISTS (SELECT 1 FROM pg_rewrite r WHERE r.ev_class = c.oid AND r.rulename <> '_RETURN')
  ) OR (
    SELECT count(*) FROM pg_class WHERE oid IN ('public.items'::regclass, 'public.profiles'::regclass) AND relrowsecurity
  ) <> 2 OR EXISTS (
    SELECT 1 FROM pg_policy
    WHERE polrelid IN ('public.items'::regclass, 'public.profiles'::regclass)
      AND polcmd IN ('r', '*') AND 0 = ANY(polroles)
  ) THEN
    RAISE EXCEPTION 'PUBLIC_ITEMS_SCHEMA_UNRECOGNIZED: review exact view definition, options and base RLS';
  END IF;
END
$guard$;

CREATE ROLE media_vault_public_items_reader
  NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;

-- Fail if existing PUBLIC grants would give the new role more than the projection needs.
DO $guard$
BEGIN
  IF has_schema_privilege('media_vault_public_items_reader', 'public', 'CREATE') OR EXISTS (
    SELECT 1 FROM (VALUES ('public.items'), ('public.profiles')) AS base(name)
    WHERE has_table_privilege('media_vault_public_items_reader', name, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
       OR has_any_column_privilege('media_vault_public_items_reader', name, 'SELECT, INSERT, UPDATE, REFERENCES')
  ) THEN
    RAISE EXCEPTION 'PUBLIC_ITEMS_READER_INHERITS_UNEXPECTED_PRIVILEGES';
  END IF;
END
$guard$;

GRANT USAGE ON SCHEMA public TO media_vault_public_items_reader;
GRANT SELECT (id, user_id, type, status, progress, last_progress_at, started_at, completed_at, favorite, created_at)
  ON public.items TO media_vault_public_items_reader;
GRANT SELECT (id, is_public) ON public.profiles TO media_vault_public_items_reader;

CREATE POLICY "Public items projection reads public profiles" ON public.profiles
  FOR SELECT TO media_vault_public_items_reader USING (is_public);
CREATE POLICY "Public items projection reads opted-in items" ON public.items
  FOR SELECT TO media_vault_public_items_reader USING (
    EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = items.user_id AND p.is_public)
  );

CREATE SCHEMA media_vault_public_projection;
REVOKE ALL ON SCHEMA media_vault_public_projection FROM PUBLIC, anon, authenticated;

CREATE VIEW media_vault_public_projection.items
WITH (security_barrier = true, security_invoker = false) AS
SELECT i.id, i.user_id, i.type, i.status, i.progress, i.last_progress_at,
  i.started_at, i.completed_at, i.favorite, i.created_at
FROM public.items AS i;

-- SQL view references do not give API roles USAGE in the private schema.
REVOKE ALL ON media_vault_public_projection.items FROM PUBLIC, anon, authenticated;
GRANT SELECT ON media_vault_public_projection.items TO anon, authenticated;

-- Preserve the relation OID, column names and SQL types used by the Data API and list policy.
CREATE OR REPLACE VIEW public.public_items
WITH (security_barrier = true, security_invoker = true) AS
SELECT i.id, i.user_id,
  CASE WHEN i.type IN ('Anime', 'Manga', 'Manhwa', 'Manhua', 'Movie', 'TV Series', 'Book')
    THEN 'Saved ' || i.type ELSE 'Saved item' END::text AS title,
  i.type, i.status, i.progress, NULL::integer AS total_progress,
  i.last_progress_at, NULL::integer AS rating, NULL::text AS image_url,
  i.started_at, i.completed_at, i.favorite, ARRAY[]::text[] AS genres,
  NULL::text AS external_rating_label, NULL::numeric AS external_rating_value,
  NULL::text AS external_source, NULL::text AS external_id, i.created_at
FROM media_vault_public_projection.items AS i;

GRANT USAGE, CREATE ON SCHEMA media_vault_public_projection TO media_vault_public_items_reader;
ALTER VIEW media_vault_public_projection.items OWNER TO media_vault_public_items_reader;
REVOKE CREATE ON SCHEMA media_vault_public_projection FROM media_vault_public_items_reader;

DO $guard$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_roles r WHERE r.rolname IN ('anon', 'authenticated', 'authenticator', 'service_role')
      AND (pg_has_role(r.oid, 'media_vault_public_items_reader', 'MEMBER')
        OR has_schema_privilege(r.oid, 'media_vault_public_projection', 'USAGE, CREATE'))
  ) OR EXISTS (
    SELECT 1 FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
    WHERE c.oid = 'media_vault_public_projection.items'::regclass
      AND a.grantee <> c.relowner
      AND (a.grantee NOT IN ('anon'::regrole, 'authenticated'::regrole)
        OR a.privilege_type <> 'SELECT' OR a.is_grantable)
  ) THEN
    RAISE EXCEPTION 'PUBLIC_ITEMS_PRIVATE_PROJECTION_GRANTS_UNEXPECTED';
  END IF;
END
$guard$;

COMMENT ON VIEW public.public_items IS
  'Select-only public-profile tracking. Sensitive fields omitted or null; private helper runs with a column-limited role subject to RLS.';
NOTIFY pgrst, 'reload schema';
COMMIT;
