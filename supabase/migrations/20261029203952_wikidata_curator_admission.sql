-- No seed, network, legacy copy, tracking mutation or ordinary-user write capability.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='15s';
CREATE TABLE media_vault_private.wikidata_reviews (
  work_id uuid PRIMARY KEY REFERENCES public.catalog_works(id) ON DELETE RESTRICT,
  qid text NOT NULL UNIQUE CHECK(qid ~ '^Q[1-9][0-9]{0,14}$'),
  revision bigint NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
  grant_id uuid NOT NULL REFERENCES media_vault_private.catalog_grants(id) ON DELETE RESTRICT,
  release_year smallint CHECK(release_year BETWEEN 1 AND 9999),
  relationships jsonb NOT NULL,
  classification text[] NOT NULL
);
ALTER TABLE media_vault_private.wikidata_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON media_vault_private.wikidata_reviews FROM PUBLIC,anon,authenticated;

-- This is a SQL curator workflow, deliberately not a publicly callable approval API.
-- The trusted curator must inspect the source revision and approve classification/rights.
CREATE FUNCTION media_vault_private.admit_wikidata_work(p_facts jsonb,p_catalog_key text,p_reviewed_by text,p_approved boolean)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE grant_uuid uuid; work_uuid uuid; lang record; value jsonb; rel jsonb; title_value text;
  classification_values text[]; review_year smallint;
BEGIN
  IF p_approved IS DISTINCT FROM true OR p_reviewed_by IS NULL OR char_length(btrim(p_reviewed_by)) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Explicit trusted curator approval required' USING ERRCODE='23514';
  END IF;
  IF p_facts IS NULL OR pg_catalog.jsonb_typeof(p_facts)<>'object' OR pg_catalog.octet_length(p_facts::text)>30000 THEN
    RAISE EXCEPTION 'Invalid curated facts' USING ERRCODE='22023';
  END IF;
  IF p_facts-ARRAY['qid','revision','labels','aliases','title','alternativeTitles','mediaType','workKind','year','relationships','classification']::text[]<>'{}'::jsonb
    OR pg_catalog.jsonb_typeof(p_facts->'qid') IS DISTINCT FROM 'string'
    OR (p_facts->>'qid') !~ '^Q[1-9][0-9]{0,14}$'
    OR pg_catalog.jsonb_typeof(p_facts->'revision') IS DISTINCT FROM 'number'
    OR (p_facts->>'revision') !~ '^[1-9][0-9]{0,15}$'
    OR (p_facts->>'revision')::numeric>9007199254740991
    OR pg_catalog.jsonb_typeof(p_facts->'title') IS DISTINCT FROM 'string'
    OR pg_catalog.jsonb_typeof(p_facts->'mediaType') IS DISTINCT FROM 'string'
    OR pg_catalog.jsonb_typeof(p_facts->'workKind') IS DISTINCT FROM 'string'
    OR pg_catalog.jsonb_typeof(p_facts->'labels') IS DISTINCT FROM 'object'
    OR pg_catalog.jsonb_typeof(p_facts->'aliases') IS DISTINCT FROM 'object'
    OR pg_catalog.jsonb_typeof(p_facts->'relationships') IS DISTINCT FROM 'array'
    OR pg_catalog.jsonb_typeof(p_facts->'classification') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Unapproved or invalid curated fields' USING ERRCODE='22023';
  END IF;
  IF pg_catalog.jsonb_array_length(p_facts->'relationships')>8
    OR pg_catalog.jsonb_array_length(p_facts->'classification') NOT BETWEEN 1 AND 20 THEN
    RAISE EXCEPTION 'Curated facts exceed bounds' USING ERRCODE='22023';
  END IF;
  FOR value IN SELECT * FROM pg_catalog.jsonb_array_elements(p_facts->'classification') LOOP
    IF pg_catalog.jsonb_typeof(value)<>'string' OR (value#>>'{}') !~ '^P(31|136):Q[1-9][0-9]{0,14}$' THEN
      RAISE EXCEPTION 'Invalid classification evidence' USING ERRCODE='22023';
    END IF;
  END LOOP;
  FOR rel IN SELECT * FROM pg_catalog.jsonb_array_elements(p_facts->'relationships') LOOP
    IF pg_catalog.jsonb_typeof(rel)<>'object' OR rel-ARRAY['property','qid']::text[]<>'{}'::jsonb
      OR pg_catalog.jsonb_typeof(rel->'property') IS DISTINCT FROM 'string'
      OR (rel->>'property') NOT IN ('P144','P179','P629')
      OR pg_catalog.jsonb_typeof(rel->'qid') IS DISTINCT FROM 'string'
      OR (rel->>'qid') !~ '^Q[1-9][0-9]{0,14}$' THEN
      RAISE EXCEPTION 'Invalid work relationship' USING ERRCODE='22023';
    END IF;
  END LOOP;
  IF p_facts->'year' IS DISTINCT FROM 'null'::jsonb THEN
    IF pg_catalog.jsonb_typeof(p_facts->'year') IS DISTINCT FROM 'string' OR (p_facts->>'year') !~ '^[0-9]{4}$' THEN
      RAISE EXCEPTION 'Invalid release year' USING ERRCODE='22023';
    END IF;
    review_year:=(p_facts->>'year')::smallint;
    IF review_year<1 THEN RAISE EXCEPTION 'Invalid release year' USING ERRCODE='22023'; END IF;
  END IF;
  -- Validate every name, including aliases not chosen as canonical display title.
  FOR lang IN SELECT * FROM pg_catalog.jsonb_each(p_facts->'labels') LOOP
    IF lang.key NOT IN ('ru','en','ja','ko','zh') OR pg_catalog.jsonb_typeof(lang.value)<>'string'
      OR char_length(btrim(lang.value#>>'{}')) NOT BETWEEN 1 AND 300 OR (lang.value#>>'{}') ~ '[[:cntrl:]]' THEN
      RAISE EXCEPTION 'Invalid reviewed label' USING ERRCODE='22023';
    END IF;
  END LOOP;
  IF NOT EXISTS(SELECT 1 FROM pg_catalog.jsonb_each_text(p_facts->'labels') l WHERE l.value=p_facts->>'title') THEN
    RAISE EXCEPTION 'Canonical title must be a reviewed label' USING ERRCODE='22023';
  END IF;
  FOR lang IN SELECT * FROM pg_catalog.jsonb_each(p_facts->'aliases') LOOP
    IF lang.key NOT IN ('ru','en','ja','ko','zh') OR pg_catalog.jsonb_typeof(lang.value)<>'array' THEN
      RAISE EXCEPTION 'Invalid reviewed aliases' USING ERRCODE='22023';
    END IF;
    IF pg_catalog.jsonb_array_length(lang.value)>8 THEN RAISE EXCEPTION 'Too many aliases' USING ERRCODE='22023'; END IF;
    FOR value IN SELECT * FROM pg_catalog.jsonb_array_elements(lang.value) LOOP
      IF pg_catalog.jsonb_typeof(value)<>'string' OR char_length(btrim(value#>>'{}')) NOT BETWEEN 1 AND 300 OR (value#>>'{}') ~ '[[:cntrl:]]' THEN
        RAISE EXCEPTION 'Invalid reviewed alias' USING ERRCODE='22023';
      END IF;
    END LOOP;
  END LOOP;
  INSERT INTO media_vault_private.catalog_grants(source_kind,source_reference,rights_basis,scope_note,reviewed_by,reviewed_at,permissions)
  VALUES('public-domain','https://www.wikidata.org/w/index.php?title='||(p_facts->>'qid')||'&oldid='||(p_facts->>'revision'),
    'Wikidata structured data CC0 1.0: https://www.wikidata.org/wiki/Wikidata:Licensing',
    'Curator reviewed labels/aliases, QID, structured classification, year and relationship QIDs only. No articles, descriptions or artwork.',
    btrim(p_reviewed_by),pg_catalog.statement_timestamp(),ARRAY['display','search','personal-copy']) RETURNING id INTO grant_uuid;
  INSERT INTO public.catalog_works(catalog_key,media_type,work_kind,title,grant_id)
    VALUES(p_catalog_key,p_facts->>'mediaType',p_facts->>'workKind',p_facts->>'title',grant_uuid) RETURNING id INTO work_uuid;
  FOR lang IN SELECT * FROM pg_catalog.jsonb_each_text(p_facts->'labels') LOOP
    INSERT INTO public.catalog_aliases(work_id,language_tag,title,grant_id) VALUES(work_uuid,lang.key,btrim(lang.value::text),grant_uuid) ON CONFLICT(work_id,language_tag,title_key) DO NOTHING;
  END LOOP;
  FOR lang IN SELECT * FROM pg_catalog.jsonb_each(p_facts->'aliases') LOOP
    FOR value IN SELECT * FROM pg_catalog.jsonb_array_elements(lang.value) LOOP
      title_value:=btrim(value#>>'{}');
      INSERT INTO public.catalog_aliases(work_id,language_tag,title,grant_id) VALUES(work_uuid,lang.key,title_value,grant_uuid) ON CONFLICT(work_id,language_tag,title_key) DO NOTHING;
    END LOOP;
  END LOOP;
  INSERT INTO public.catalog_external_ids(work_id,namespace,entity_kind,external_id,verified_at,grant_id)
    VALUES(work_uuid,'wikidata','item',p_facts->>'qid',pg_catalog.statement_timestamp(),grant_uuid);
  SELECT array_agg(v#>>'{}') INTO classification_values FROM pg_catalog.jsonb_array_elements(p_facts->'classification') v;
  INSERT INTO media_vault_private.wikidata_reviews(work_id,qid,revision,grant_id,release_year,relationships,classification)
    VALUES(work_uuid,p_facts->>'qid',(p_facts->>'revision')::bigint,grant_uuid,review_year,p_facts->'relationships',classification_values);
  RETURN work_uuid;
END $$;
REVOKE ALL ON FUNCTION media_vault_private.admit_wikidata_work(jsonb,text,text,boolean) FROM PUBLIC,anon,authenticated;
COMMENT ON FUNCTION media_vault_private.admit_wikidata_work(jsonb,text,text,boolean) IS
  'Trusted curator SQL only. Explicit approval admits bounded CC0 structured facts atomically under an independent work UUID. Duplicate QIDs/keys abort without rewriting records.';
NOTIFY pgrst,'reload schema';
COMMIT;
