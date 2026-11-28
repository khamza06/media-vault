-- Forward-only read projection. No item/list/history writes or privilege expansion.
-- Legacy fields have no verified field-level provenance, including rows without IDs.
-- Application projections mirror this rule before/after database rollout.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '10s';

CREATE OR REPLACE VIEW public.public_items
WITH (security_barrier = true, security_invoker = false) AS
SELECT i.id, i.user_id,
  CASE WHEN i.type IN ('Anime', 'Manga', 'Manhwa', 'Manhua', 'Movie', 'TV Series', 'Book')
    THEN 'Saved ' || i.type ELSE 'Saved item' END::text AS title,
  i.type, i.status, i.progress, NULL::integer AS total_progress,
  i.last_progress_at, i.rating, NULL::text AS image_url,
  i.started_at, i.completed_at, i.favorite, ARRAY[]::text[] AS genres,
  NULL::text AS external_rating_label, NULL::numeric AS external_rating_value,
  NULL::text AS external_source, NULL::text AS external_id, i.created_at
FROM public.items AS i
JOIN public.profiles AS p ON p.id = i.user_id
WHERE p.is_public = true;

-- Intentional definer projection: same public-profile predicate, columns/types and SELECT-only grant.
-- Do not switch to base-table public reads, expose notes or use caller-supplied rights claims.
ALTER VIEW public.public_items OWNER TO postgres;
REVOKE ALL ON public.public_items FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.public_items TO anon, authenticated;
COMMENT ON VIEW public.public_items IS
  'Phase 3B: public-profile tracking only. Unknown-rights legacy metadata is masked, notes never selected. Base records and owner writes unchanged.';
NOTIFY pgrst, 'reload schema';
COMMIT;
