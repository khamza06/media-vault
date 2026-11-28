-- Book metadata is curated separately. Existing catalog identifiers and personal links remain valid.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';

CREATE TABLE public.catalog_book_details (
  catalog_id uuid PRIMARY KEY REFERENCES public.catalog_works(id) ON DELETE CASCADE,
  grant_id uuid NOT NULL REFERENCES media_vault_private.catalog_grants(id) ON DELETE RESTRICT,
  authors text[] NOT NULL DEFAULT '{}' CHECK (cardinality(authors) <= 16 AND array_position(authors, NULL) IS NULL),
  description text CHECK (char_length(btrim(description)) BETWEEN 1 AND 3000),
  language_tag text CHECK (char_length(language_tag) <= 40 AND language_tag ~ '^[a-z]{2,3}(-[a-z0-9]{2,8})*$'),
  publisher text CHECK (char_length(btrim(publisher)) BETWEEN 1 AND 200),
  publication_date text CHECK (publication_date ~ '^[0-9]{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12][0-9]|3[01]))?)?$'),
  format text CHECK (char_length(btrim(format)) BETWEEN 1 AND 80),
  page_count integer CHECK (page_count BETWEEN 1 AND 20000),
  cover_path text CHECK (char_length(cover_path) <= 160 AND cover_path ~ '^/book-covers/[a-zA-Z0-9_-]+\.(avif|webp|png|jpe?g)$')
);
CREATE INDEX catalog_book_details_grant_idx ON public.catalog_book_details(grant_id);
CREATE TRIGGER catalog_book_details_admission BEFORE INSERT OR UPDATE ON public.catalog_book_details
  FOR EACH ROW EXECUTE FUNCTION media_vault_private.check_catalog_admission();

ALTER TABLE public.catalog_book_details ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.catalog_book_details FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.catalog_book_details TO authenticated;
CREATE POLICY "Reviewed book metadata of visible works and editions" ON public.catalog_book_details
  FOR SELECT TO authenticated USING (
    public.catalog_grant_is_active(grant_id) AND EXISTS (
      SELECT 1 FROM public.catalog_works w
      WHERE w.id = catalog_id AND w.media_type = 'Book' AND (
        w.work_kind = 'work' OR (w.work_kind = 'edition' AND EXISTS (
          SELECT 1 FROM public.catalog_works parent
          WHERE parent.id = w.parent_work_id AND parent.media_type = 'Book' AND parent.work_kind = 'work'
        ))
      )
    )
  );

-- Projection for one already-visible label. The ISBN row has its own reviewed grant.
CREATE FUNCTION public.catalog_book_record(p_id uuid, p_isbn13 text, p_isbn10 text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT pg_catalog.jsonb_build_object(
    'id', w.id, 'parentId', CASE WHEN w.work_kind = 'edition' THEN w.parent_work_id END, 'title', w.title,
    'aliases', coalesce((
      SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', a.id, 'title', a.title, 'language', a.language_tag)
        ORDER BY CASE WHEN a.language_tag IN ('en', 'ru') THEN 0 ELSE 1 END, a.language_tag, a.title_key, a.id)
      FROM (
        SELECT ca.id, ca.title, ca.language_tag, ca.title_key FROM public.catalog_aliases ca WHERE ca.work_id = w.id
        ORDER BY CASE WHEN ca.language_tag IN ('en', 'ru') THEN 0 ELSE 1 END, ca.language_tag, ca.title_key, ca.id LIMIT 24
      ) a
    ), '[]'::jsonb),
    'authors', coalesce(d.authors, '{}'::text[]), 'description', d.description, 'language', d.language_tag,
    'publisher', d.publisher, 'publicationDate', d.publication_date, 'format', d.format, 'pageCount', d.page_count,
    'coverPath', d.cover_path, 'isbn', identifier.external_id, 'isbnSourceId', identifier.id
  )
  FROM public.catalog_works w
  LEFT JOIN public.catalog_book_details d ON d.catalog_id = w.id
  LEFT JOIN LATERAL (
    SELECT ei.id, ei.external_id FROM public.catalog_external_ids ei
    WHERE ei.work_id = w.id AND w.work_kind = 'edition' AND ei.namespace = 'isbn' AND ei.entity_kind = 'edition'
      AND ei.external_id ~ '^(97[89][0-9]{10}|[0-9]{9}[0-9X])$'
      AND (p_isbn13 IS NULL OR ei.external_id IN (p_isbn13, p_isbn10))
    ORDER BY length(ei.external_id) DESC, ei.external_id LIMIT 1
  ) identifier ON true
  WHERE w.id = p_id AND w.media_type = 'Book' AND (
    w.work_kind = 'work' OR (w.work_kind = 'edition' AND EXISTS (
      SELECT 1 FROM public.catalog_works parent
      WHERE parent.id = w.parent_work_id AND parent.media_type = 'Book' AND parent.work_kind = 'work'
    ))
  );
$$;
REVOKE ALL ON FUNCTION public.catalog_book_record(uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.catalog_book_record(uuid,text,text) TO authenticated;

CREATE FUNCTION public.search_local_books(
  p_query text, p_isbn13 text, p_isbn10 text, p_limit integer, p_offset integer, p_work_id uuid
) RETURNS TABLE(work jsonb, editions jsonb, "hasMoreEditions" boolean)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  needle text := lower(btrim(p_query));
  terms tsquery;
  matches uuid[];
  matching_work uuid;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 2 AND 21 OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 1980
    OR p_query IS NULL OR char_length(p_query) > 200 OR (p_isbn13 IS NOT NULL AND p_work_id IS NOT NULL)
    OR (p_isbn13 IS NULL AND p_work_id IS NULL AND char_length(needle) < 2)
    OR (p_isbn13 IS NOT NULL AND p_isbn13 !~ '^97[89][0-9]{10}$')
    OR (p_isbn10 IS NOT NULL AND (p_isbn13 IS NULL OR p_isbn10 !~ '^[0-9]{9}[0-9X]$'
      OR '978' || left(p_isbn10,9) <> left(p_isbn13,12))) THEN
    RAISE EXCEPTION 'Invalid book search bounds' USING ERRCODE = '22023';
  END IF;

  IF p_isbn13 IS NOT NULL THEN
    IF p_offset <> 0 THEN RETURN; END IF;
    SELECT array_agg(DISTINCT e.id) INTO matches FROM public.catalog_external_ids x
    JOIN public.catalog_works e ON e.id = x.work_id AND e.media_type = 'Book' AND e.work_kind = 'edition'
    JOIN public.catalog_works parent ON parent.id = e.parent_work_id AND parent.media_type = 'Book' AND parent.work_kind = 'work'
    WHERE x.namespace = 'isbn' AND x.entity_kind = 'edition' AND x.external_id IN (p_isbn13,p_isbn10);
    IF cardinality(matches) > 1 THEN
      RAISE EXCEPTION 'Conflicting catalog ISBN' USING ERRCODE = '22023';
    END IF;
    IF matches IS NULL THEN RETURN; END IF;
    SELECT e.parent_work_id INTO matching_work FROM public.catalog_works e WHERE e.id = matches[1];
    RETURN QUERY SELECT public.catalog_book_record(matching_work,NULL,NULL),
      pg_catalog.jsonb_build_array(public.catalog_book_record(matches[1],p_isbn13,p_isbn10)), false;
    RETURN;
  END IF;

  IF p_work_id IS NOT NULL THEN
    RETURN QUERY SELECT public.catalog_book_record(w.id,NULL,NULL), coalesce((
      SELECT pg_catalog.jsonb_agg(public.catalog_book_record(page.id,NULL,NULL) ORDER BY page.title_key,page.id)
      FROM (
        SELECT e.id,e.title_key FROM public.catalog_works e
        WHERE e.parent_work_id=w.id AND e.media_type='Book' AND e.work_kind='edition'
        ORDER BY e.title_key,e.id LIMIT p_limit OFFSET p_offset
      ) page
    ), '[]'::jsonb), false
    FROM public.catalog_works w WHERE w.id=p_work_id AND w.media_type='Book' AND w.work_kind='work';
    RETURN;
  END IF;

  terms := pg_catalog.plainto_tsquery('simple'::regconfig, needle);
  RETURN QUERY
  WITH scored AS (
    SELECT w.id,w.title_key, CASE
      WHEN w.title_key = needle THEN 0
      WHEN EXISTS (SELECT 1 FROM public.catalog_aliases a WHERE a.work_id=w.id AND a.title_key=needle) THEN 1
      WHEN EXISTS (SELECT 1 FROM unnest(d.authors) name WHERE lower(name)=needle) THEN 2
      WHEN left(w.title_key,char_length(needle))=needle THEN 3
      WHEN w.search_document @@ terms THEN 4
      WHEN EXISTS (SELECT 1 FROM public.catalog_aliases a WHERE a.work_id=w.id AND
        (left(a.title_key,char_length(needle))=needle OR a.search_document @@ terms)) THEN 5
      WHEN EXISTS (SELECT 1 FROM unnest(d.authors) name WHERE left(lower(name),char_length(needle))=needle
        OR pg_catalog.to_tsvector('simple'::regconfig,name) @@ terms) THEN 6
      WHEN EXISTS (SELECT 1 FROM public.catalog_works e WHERE e.parent_work_id=w.id AND e.media_type='Book' AND e.work_kind='edition'
        AND (left(e.title_key,char_length(needle))=needle OR e.search_document @@ terms
          OR EXISTS (SELECT 1 FROM public.catalog_aliases a WHERE a.work_id=e.id AND
            (left(a.title_key,char_length(needle))=needle OR a.search_document @@ terms)))) THEN 7
    END AS rank
    FROM public.catalog_works w LEFT JOIN public.catalog_book_details d ON d.catalog_id=w.id
    WHERE w.media_type='Book' AND w.work_kind='work'
  ), requested AS (
    SELECT id,title_key,rank FROM scored WHERE rank IS NOT NULL
    ORDER BY rank,title_key,id LIMIT p_limit OFFSET p_offset
  )
  SELECT public.catalog_book_record(r.id,NULL,NULL), coalesce((
      SELECT pg_catalog.jsonb_agg(public.catalog_book_record(page.id,NULL,NULL) ORDER BY page.title_key,page.id)
      FROM (
        SELECT e.id,e.title_key FROM public.catalog_works e WHERE e.parent_work_id=r.id AND e.media_type='Book' AND e.work_kind='edition'
        ORDER BY e.title_key,e.id LIMIT 4
      ) page
    ), '[]'::jsonb), EXISTS (
      SELECT 1 FROM public.catalog_works e WHERE e.parent_work_id=r.id AND e.media_type='Book' AND e.work_kind='edition'
      ORDER BY e.title_key,e.id LIMIT 1 OFFSET 4
    )
  FROM requested r ORDER BY r.rank,r.title_key,r.id;
END;
$$;
REVOKE ALL ON FUNCTION public.search_local_books(text,text,text,integer,integer,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.search_local_books(text,text,text,integer,integer,uuid) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
