-- Private user-selected references, not metadata permissions or shared admission.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='15s';

CREATE UNIQUE INDEX items_work_link_owner_type_idx ON public.items(id,user_id,type);
CREATE TABLE public.item_work_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id uuid NOT NULL UNIQUE,
  user_id uuid NOT NULL,
  source text NOT NULL CHECK(source IN ('local','wikidata')),
  work_id text NOT NULL,
  media_type text NOT NULL CHECK(media_type IN ('Anime','Manga','Manhwa','Manhua','Movie','TV Series','Book')),
  FOREIGN KEY(item_id,user_id,media_type) REFERENCES public.items(id,user_id,type) ON DELETE CASCADE ON UPDATE RESTRICT,
  UNIQUE(user_id,source,work_id,media_type),
  CHECK ((source='local' AND work_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
    OR (source='wikidata' AND work_id ~ '^Q[1-9][0-9]{0,14}$'))
);
ALTER TABLE public.item_work_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.item_work_links FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,DELETE ON public.item_work_links TO authenticated;
CREATE POLICY "Read own work links" ON public.item_work_links FOR SELECT TO authenticated
  USING(user_id=(SELECT auth.uid()));
CREATE POLICY "Insert own typed work links" ON public.item_work_links FOR INSERT TO authenticated
  WITH CHECK(user_id=(SELECT auth.uid()) AND EXISTS(SELECT 1 FROM public.items i
    WHERE i.id=item_id AND i.user_id=auth.uid() AND i.type=media_type));
CREATE POLICY "Delete own work links" ON public.item_work_links FOR DELETE TO authenticated
  USING(user_id=(SELECT auth.uid()));

CREATE FUNCTION public.check_personal_work_link() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  -- Normal users cannot attach an invisible/revoked work, or mislabel its type.
  IF NEW.source='local' AND NOT EXISTS(SELECT 1 FROM public.catalog_works w
    WHERE w.id::text=NEW.work_id AND w.media_type=NEW.media_type) THEN
    RAISE EXCEPTION 'Local work unavailable or type mismatch' USING ERRCODE='22023';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.check_personal_work_link() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER validate_personal_work_link BEFORE INSERT ON public.item_work_links
  FOR EACH ROW EXECUTE FUNCTION public.check_personal_work_link();

CREATE FUNCTION public.create_independent_item(p_item jsonb,p_source text,p_work_id text)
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
  INSERT INTO public.items(user_id,title,type,status,progress,total_progress,rating,notes,favorite,
    image_url,genres,started_at,completed_at,last_progress_at,created_at,
    external_source,external_id,external_rating_label,external_rating_value)
  VALUES(owner_id,p_item->>'title',media,p_item->>'status',coalesce((p_item->>'progress')::integer,0),
    (p_item->>'total_progress')::integer,(p_item->>'rating')::numeric,p_item->>'notes',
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
REVOKE ALL ON FUNCTION public.create_independent_item(jsonb,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.create_independent_item(jsonb,text,text) TO authenticated;
COMMENT ON TABLE public.item_work_links IS 'Owner-only user-selected identities. No title matching, rights promotion, shared publication or cross-source equivalence. Existing items remain unlinked.';
NOTIFY pgrst,'reload schema';
COMMIT;
