-- Forward-only configuration fence. No objects, references or tracking rows change.
-- Enforce declared limits at Storage itself: client/action metadata is untrusted.
UPDATE storage.buckets
SET public = false,
    file_size_limit = 5242880,
    allowed_mime_types = ARRAY['image/jpeg','image/png','image/webp','image/gif']
WHERE id = 'media-covers';
