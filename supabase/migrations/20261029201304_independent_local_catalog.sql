-- Independent, empty catalog. No personal rows, legacy copying, provider requests or backfill.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';

-- Evidence is curator-only, not a client-supplied license assertion.
CREATE TABLE media_vault_private.catalog_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_kind text NOT NULL CHECK (source_kind IN ('original','public-domain','licensed')),
  source_reference text NOT NULL CHECK (char_length(btrim(source_reference)) BETWEEN 1 AND 1000),
  rights_basis text NOT NULL CHECK (char_length(btrim(rights_basis)) BETWEEN 1 AND 2000),
  scope_note text NOT NULL CHECK (char_length(btrim(scope_note)) BETWEEN 1 AND 2000),
  reviewed_by text NOT NULL CHECK (char_length(btrim(reviewed_by)) BETWEEN 1 AND 200),
  reviewed_at timestamptz NOT NULL CHECK (isfinite(reviewed_at)),
  permissions text[] NOT NULL CHECK (permissions @> ARRAY['display','search','personal-copy']::text[]
    AND permissions <@ ARRAY['display','search','personal-copy']::text[]),
  expires_at timestamptz,
  revoked_at timestamptz,
  CHECK (expires_at IS NULL OR (isfinite(expires_at) AND expires_at > reviewed_at))
);
ALTER TABLE media_vault_private.catalog_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON media_vault_private.catalog_grants FROM PUBLIC, anon, authenticated;

-- Only a boolean is public; evidence/reviewer details remain in the private schema.
CREATE FUNCTION public.catalog_grant_is_active(p_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM media_vault_private.catalog_grants g WHERE g.id=p_id
    AND g.revoked_at IS NULL AND g.reviewed_at <= pg_catalog.statement_timestamp()
    AND (g.expires_at IS NULL OR g.expires_at > pg_catalog.statement_timestamp())
    AND g.permissions @> ARRAY['display','search','personal-copy']::text[])
$$;
ALTER FUNCTION public.catalog_grant_is_active(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.catalog_grant_is_active(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.catalog_grant_is_active(uuid) TO anon, authenticated;

CREATE TABLE public.catalog_works (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Curator-assigned identity, not a title or provider ID. Reuse it on retries.
  catalog_key text NOT NULL UNIQUE CHECK (catalog_key ~ '^[a-z0-9][a-z0-9:._-]{2,159}$'),
  media_type text NOT NULL CHECK (media_type IN ('Anime','Manga','Manhwa','Manhua','Movie','TV Series','Book')),
  work_kind text NOT NULL DEFAULT 'work' CHECK (work_kind IN ('work','adaptation','season','edition')),
  parent_work_id uuid REFERENCES public.catalog_works(id) ON DELETE RESTRICT,
  title text NOT NULL CHECK (title=btrim(title) AND char_length(title) BETWEEN 1 AND 300),
  grant_id uuid NOT NULL REFERENCES media_vault_private.catalog_grants(id) ON DELETE RESTRICT,
  title_key text GENERATED ALWAYS AS (lower(title)) STORED,
  search_document tsvector GENERATED ALWAYS AS (to_tsvector('simple'::regconfig,title)) STORED,
  CHECK (parent_work_id IS DISTINCT FROM id)
);
CREATE INDEX catalog_works_type_title_idx ON public.catalog_works(media_type,title_key text_pattern_ops,id);
CREATE INDEX catalog_works_title_prefix_idx ON public.catalog_works(title_key text_pattern_ops);
CREATE INDEX catalog_works_search_idx ON public.catalog_works USING gin(search_document);
CREATE INDEX catalog_works_parent_idx ON public.catalog_works(parent_work_id);
CREATE INDEX catalog_works_grant_idx ON public.catalog_works(grant_id);

CREATE TABLE public.catalog_aliases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  work_id uuid NOT NULL REFERENCES public.catalog_works(id) ON DELETE RESTRICT,
  language_tag text NOT NULL CHECK (language_tag ~ '^[a-z]{2,3}(-[a-z0-9]{2,8})*$'),
  title text NOT NULL CHECK (title=btrim(title) AND char_length(title) BETWEEN 1 AND 300),
  title_key text GENERATED ALWAYS AS (lower(title)) STORED,
  search_document tsvector GENERATED ALWAYS AS (to_tsvector('simple'::regconfig,title)) STORED,
  grant_id uuid NOT NULL REFERENCES media_vault_private.catalog_grants(id) ON DELETE RESTRICT,
  UNIQUE(work_id,language_tag,title_key)
);
CREATE INDEX catalog_aliases_title_prefix_idx ON public.catalog_aliases(title_key text_pattern_ops);
CREATE INDEX catalog_aliases_search_idx ON public.catalog_aliases USING gin(search_document);
CREATE INDEX catalog_aliases_grant_idx ON public.catalog_aliases(grant_id);

CREATE TABLE public.catalog_external_ids (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  work_id uuid NOT NULL REFERENCES public.catalog_works(id) ON DELETE RESTRICT,
  namespace text NOT NULL CHECK (namespace ~ '^[a-z][a-z0-9_-]{1,39}$'),
  -- Keep namespaces/entities distinct: e.g. tmdb movie vs tv, work vs edition.
  entity_kind text NOT NULL CHECK (entity_kind ~ '^[a-z][a-z0-9_-]{1,39}$'),
  external_id text NOT NULL CHECK (external_id=btrim(external_id) AND char_length(external_id) BETWEEN 1 AND 160),
  verified_at timestamptz NOT NULL CHECK (isfinite(verified_at)),
  grant_id uuid NOT NULL REFERENCES media_vault_private.catalog_grants(id) ON DELETE RESTRICT,
  UNIQUE(namespace,entity_kind,external_id)
);
CREATE INDEX catalog_external_ids_work_idx ON public.catalog_external_ids(work_id);
CREATE INDEX catalog_external_ids_grant_idx ON public.catalog_external_ids(grant_id);

CREATE FUNCTION media_vault_private.check_catalog_admission() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.catalog_grant_is_active(NEW.grant_id) THEN
    RAISE EXCEPTION 'Catalog metadata requires an active reviewed rights grant' USING ERRCODE='23514';
  END IF;
  IF TG_TABLE_NAME='catalog_external_ids' THEN
    IF NEW.verified_at > pg_catalog.statement_timestamp() THEN
      RAISE EXCEPTION 'External identifier verification must be complete' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION media_vault_private.check_catalog_admission() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER catalog_works_admission BEFORE INSERT OR UPDATE ON public.catalog_works
  FOR EACH ROW EXECUTE FUNCTION media_vault_private.check_catalog_admission();
CREATE TRIGGER catalog_aliases_admission BEFORE INSERT OR UPDATE ON public.catalog_aliases
  FOR EACH ROW EXECUTE FUNCTION media_vault_private.check_catalog_admission();
CREATE TRIGGER catalog_external_ids_admission BEFORE INSERT OR UPDATE ON public.catalog_external_ids
  FOR EACH ROW EXECUTE FUNCTION media_vault_private.check_catalog_admission();

ALTER TABLE public.catalog_works ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.catalog_aliases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.catalog_external_ids ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.catalog_works, public.catalog_aliases, public.catalog_external_ids FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.catalog_works, public.catalog_aliases, public.catalog_external_ids TO anon, authenticated;
CREATE POLICY "Reviewed catalog works only" ON public.catalog_works FOR SELECT TO anon, authenticated
  USING (public.catalog_grant_is_active(grant_id));
CREATE POLICY "Reviewed aliases of visible works only" ON public.catalog_aliases FOR SELECT TO anon, authenticated
  USING (public.catalog_grant_is_active(grant_id) AND EXISTS (SELECT 1 FROM public.catalog_works w WHERE w.id=work_id));
CREATE POLICY "Verified identifiers of visible works only" ON public.catalog_external_ids FOR SELECT TO anon, authenticated
  USING (public.catalog_grant_is_active(grant_id) AND EXISTS (SELECT 1 FROM public.catalog_works w WHERE w.id=work_id));

CREATE FUNCTION public.search_local_catalog(p_query text, p_type text DEFAULT NULL, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0)
RETURNS TABLE(id uuid,title text,media_type text,work_kind text,alternative_titles text[])
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
DECLARE q text := btrim(p_query); prefix text;
BEGIN
  IF q IS NULL OR char_length(q) NOT BETWEEN 2 AND 200 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 21
    OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 1980
    OR (p_type IS NOT NULL AND p_type NOT IN ('Anime','Manga','Manhwa','Manhua','Movie','TV Series','Book')) THEN
    RAISE EXCEPTION 'Invalid local catalog search bounds' USING ERRCODE='22023';
  END IF;
  prefix := replace(replace(replace(lower(q),'\','\\'),'%','\%'),'_','\_') || '%';
  RETURN QUERY SELECT w.id,w.title,w.media_type,w.work_kind,
    ARRAY(SELECT a.title FROM public.catalog_aliases a WHERE a.work_id=w.id ORDER BY a.language_tag,a.title_key,a.id LIMIT 16)
  FROM public.catalog_works w WHERE (p_type IS NULL OR w.media_type=p_type) AND (
    w.title_key LIKE prefix OR w.search_document @@ pg_catalog.plainto_tsquery('simple'::regconfig,q)
    OR EXISTS (SELECT 1 FROM public.catalog_aliases a WHERE a.work_id=w.id AND
      (a.title_key LIKE prefix OR a.search_document @@ pg_catalog.plainto_tsquery('simple'::regconfig,q))))
  ORDER BY (w.title_key=lower(q)) DESC,w.title_key,w.id LIMIT p_limit OFFSET p_offset;
END $$;
REVOKE ALL ON FUNCTION public.search_local_catalog(text,text,integer,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.search_local_catalog(text,text,integer,integer) TO anon, authenticated;
COMMENT ON TABLE public.catalog_works IS 'Empty independent shared catalog. Trusted SQL curation only; no user notes or tracking, no legacy metadata backfill.';
COMMENT ON FUNCTION public.search_local_catalog(text,text,integer,integer) IS 'Bounded Unicode simple full-text/prefix search over RLS-visible, rights-reviewed titles and aliases. Never contacts providers.';
NOTIFY pgrst,'reload schema';
COMMIT;
