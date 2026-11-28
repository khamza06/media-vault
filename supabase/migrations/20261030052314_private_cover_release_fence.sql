-- Reversible access restriction only: preserve every object and personal row.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='15s';
UPDATE storage.buckets SET public=false WHERE id='media-covers';
-- Restrictive fence composes with existing permissive policies. Owner writes remain.
CREATE POLICY "Private media cover read fence" ON storage.objects AS RESTRICTIVE
FOR SELECT TO anon,authenticated USING(
 bucket_id<>'media-covers' OR ((SELECT auth.uid()) IS NOT NULL AND (storage.foldername(name))[1]=(SELECT auth.uid())::text)
);
COMMENT ON POLICY "Private media cover read fence" ON storage.objects IS 'Release privacy fence; no object deletion. Legacy public URL references are retained. Owner-authenticated retrieval only; public publication requires a separate reviewed design.';
COMMIT;
