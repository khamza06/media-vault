-- Read-only server upload gate. Apply only by separate rollout authorization.
-- Existing public projection (#8), fence (#14), buckets and objects are unchanged.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';

CREATE FUNCTION public.private_cover_upload_ready()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT auth.uid() IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM storage.buckets b
      WHERE b.id = 'media-covers' AND b.public = false
        AND b.file_size_limit = 5242880
        AND b.allowed_mime_types = ARRAY['image/jpeg','image/png','image/webp','image/gif']::text[]
    )
    AND EXISTS (
      SELECT 1 FROM pg_catalog.pg_class c
      WHERE c.oid = 'storage.objects'::regclass AND c.relrowsecurity
    )
    AND EXISTS (
      SELECT 1 FROM pg_catalog.pg_policy p
      WHERE p.polrelid = 'storage.objects'::regclass
        AND p.polname = 'Private media cover read fence'
        AND NOT p.polpermissive AND p.polcmd = 'r'
        AND p.polroles @> ARRAY[
          (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'anon'),
          (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'authenticated')
        ]::oid[]
        -- Pin the actual predicate, not just its name. PostgreSQL 17 deparser
        -- output was captured in the isolated 7 -> 17 rehearsal. Any drift,
        -- including a future deparser change, deliberately fails closed.
        AND pg_catalog.pg_get_expr(p.polqual, p.polrelid) =
          $fence$((bucket_id <> 'media-covers'::text) OR ((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((storage.foldername(name))[1] = (( SELECT auth.uid() AS uid))::text)))$fence$
    );
$$;
ALTER FUNCTION public.private_cover_upload_ready() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.private_cover_upload_ready() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.private_cover_upload_ready() TO authenticated;
COMMENT ON FUNCTION public.private_cover_upload_ready() IS
  'Boolean-only read-only attestation of private media-covers configuration. No user records, object paths, tokens or keys returned. Exact fence drift blocks new upload signing.';
NOTIFY pgrst, 'reload schema';
COMMIT;
