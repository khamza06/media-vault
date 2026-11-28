-- ISOLATED TEST DATABASE ONLY. This contains synthetic Supabase infrastructure, not production data.
DO $$ BEGIN
  IF current_database() <> 'media_vault_phase3c' THEN RAISE EXCEPTION 'Dedicated fixture database required'; END IF;
  IF to_regclass('public.items') IS NOT NULL THEN RAISE EXCEPTION 'Fixture requires an empty application schema'; END IF;
END $$;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce(nullif(pg_catalog.current_setting('request.jwt.claim.sub', true),''),
    nullif(pg_catalog.current_setting('request.jwt.claims', true),'')::jsonb->>'sub')::uuid
$$;
CREATE SCHEMA storage;
CREATE TABLE storage.buckets(id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text, name text);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION storage.foldername(text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT (string_to_array($1,'/'))[1:greatest(array_length(string_to_array($1,'/'),1)-1,0)]
$$;
GRANT USAGE ON SCHEMA public, auth, storage TO anon, authenticated;
