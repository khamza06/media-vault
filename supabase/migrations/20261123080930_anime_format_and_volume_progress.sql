BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';

-- NULL represents untracked volumes or a format that has not been verified.
ALTER TABLE public.items ADD COLUMN IF NOT EXISTS volume_progress integer;
ALTER TABLE public.catalog_works ADD COLUMN IF NOT EXISTS anime_format text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.items'::regclass AND conname = 'items_volume_progress_check'
  ) THEN
    ALTER TABLE public.items ADD CONSTRAINT items_volume_progress_check CHECK (
      volume_progress IS NULL OR (type IN ('Manga', 'Manhwa', 'Manhua') AND volume_progress >= 0)
    );
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.catalog_works'::regclass AND conname = 'catalog_works_anime_format_check'
  ) THEN
    ALTER TABLE public.catalog_works ADD CONSTRAINT catalog_works_anime_format_check CHECK (
      anime_format IS NULL OR (
        media_type = 'Anime' AND (
          (anime_format = 'season' AND work_kind = 'season') OR
          (anime_format IN ('film', 'series') AND work_kind IN ('work', 'adaptation'))
        )
      )
    );
  END IF;
END $$;

-- Same invoker, signature and privileges. Old clients omit the optional JSON field.
CREATE OR REPLACE FUNCTION public.create_independent_item(p_item jsonb,p_source text,p_work_id text)
RETURNS TABLE(item_id uuid,already_exists boolean)
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE owner_id uuid:=auth.uid(); saved_id uuid; media text:=p_item->>'type';
BEGIN
  IF owner_id IS NULL THEN RAISE EXCEPTION 'Sign in required' USING ERRCODE='42501'; END IF;
  IF p_source IS NULL OR p_work_id IS NULL OR media IS NULL OR jsonb_typeof(p_item)<>'object'
    OR media NOT IN ('Anime','Manga','Manhwa','Manhua','Movie','TV Series','Book')
    OR NOT ((p_source='local' AND p_work_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
      OR (p_source='wikidata' AND p_work_id ~ '^Q[1-9][0-9]{0,14}$')) THEN
    RAISE EXCEPTION 'Invalid independent identity' USING ERRCODE='22023';
  END IF;
  -- Per-owner identity lock, plus uniqueness: retries/concurrent saves create no orphan item.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(owner_id::text||':'||p_source||':'||p_work_id||':'||media,0));
  SELECT l.item_id INTO saved_id FROM public.item_work_links l
    WHERE l.user_id=owner_id AND l.source=p_source AND l.work_id=p_work_id AND l.media_type=media;
  IF saved_id IS NOT NULL THEN RETURN QUERY SELECT saved_id,true; RETURN; END IF;
  IF length(btrim(coalesce(p_item->>'title',''))) NOT BETWEEN 1 AND 300 THEN
    RAISE EXCEPTION 'Invalid personal title' USING ERRCODE='22023';
  END IF;
  INSERT INTO public.items(user_id,title,type,status,progress,total_progress,volume_progress,rating,notes,favorite,
    image_url,genres,started_at,completed_at,last_progress_at,created_at,
    external_source,external_id,external_rating_label,external_rating_value)
  VALUES(owner_id,p_item->>'title',media,p_item->>'status',coalesce((p_item->>'progress')::integer,0),
    (p_item->>'total_progress')::integer,(p_item->>'volume_progress')::integer,(p_item->>'rating')::numeric,p_item->>'notes',
    coalesce((p_item->>'favorite')::boolean,false),p_item->>'image_url',
    ARRAY(SELECT jsonb_array_elements_text(coalesce(p_item->'genres','[]'::jsonb))),
    (p_item->>'started_at')::date,(p_item->>'completed_at')::date,(p_item->>'last_progress_at')::timestamptz,
    coalesce((p_item->>'created_at')::timestamptz,pg_catalog.now()),
    p_item->>'external_source',p_item->>'external_id',p_item->>'external_rating_label',
    (p_item->>'external_rating_value')::numeric) RETURNING id INTO saved_id;
  INSERT INTO public.item_work_links(item_id,user_id,source,work_id,media_type)
    VALUES(saved_id,owner_id,p_source,p_work_id,media);
  RETURN QUERY SELECT saved_id,false;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
