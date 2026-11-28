-- Disposable PostgreSQL only. Pass verified-book-editions.json as the psql variable book_fixture.
BEGIN;
INSERT INTO auth.users(id) VALUES
('30000000-0000-4000-8000-000000000021'),
('30000000-0000-4000-8000-000000000022');

CREATE TEMP TABLE fixture_works AS
SELECT value AS data FROM jsonb_array_elements((:'book_fixture'::jsonb)->'works');
CREATE TEMP TABLE fixture_editions AS
SELECT (w.data->>'id')::uuid AS work_id, edition AS data
FROM fixture_works w CROSS JOIN LATERAL jsonb_array_elements(w.data->'editions') AS edition;
GRANT SELECT ON fixture_works, fixture_editions TO authenticated;

-- Synthetic, transaction-local admission solely for exercising catalog policy.
INSERT INTO media_vault_private.catalog_grants
  (id,source_kind,source_reference,rights_basis,scope_note,reviewed_by,reviewed_at,permissions)
VALUES ('10000000-0000-4000-8000-000000000021','original','local test setup','test-only','rollback all rows',
        'fixture',now(),ARRAY['display','search','personal-copy']);

INSERT INTO public.catalog_works (id,catalog_key,media_type,work_kind,parent_work_id,title,grant_id)
SELECT (data->>'id')::uuid, 'test-book:' || (data->>'key'), 'Book', 'work', NULL, data->>'title',
       '10000000-0000-4000-8000-000000000021'::uuid FROM fixture_works
UNION ALL
SELECT (data->>'id')::uuid, 'test-edition:' || (data->>'isbn13'), 'Book', 'edition', work_id, data->>'title',
       '10000000-0000-4000-8000-000000000021'::uuid FROM fixture_editions;

INSERT INTO public.catalog_aliases (id,work_id,language_tag,title,grant_id)
SELECT (alias->>'id')::uuid, (w.data->>'id')::uuid, alias->>'language', alias->>'title',
       '10000000-0000-4000-8000-000000000021'
FROM fixture_works w CROSS JOIN LATERAL jsonb_array_elements(w.data->'aliases') AS alias;

INSERT INTO public.catalog_book_details
  (catalog_id,grant_id,authors,language_tag,publisher,publication_date,format,page_count)
SELECT (data->>'id')::uuid,'10000000-0000-4000-8000-000000000021'::uuid,
       ARRAY(SELECT jsonb_array_elements_text(data->'authors')), data->>'language',
       NULL, NULL, NULL, NULL::integer FROM fixture_works
UNION ALL
SELECT (data->>'id')::uuid,'10000000-0000-4000-8000-000000000021'::uuid,
       '{}'::text[], data->>'language', data->>'publisher', data->>'publicationDate', data->>'format',
       (data->>'pageCount')::integer FROM fixture_editions;

INSERT INTO public.catalog_external_ids (id,work_id,namespace,entity_kind,external_id,verified_at,grant_id)
SELECT (data->>'isbnId')::uuid,(data->>'id')::uuid,'isbn','edition',data->>'isbn13',now(),
       '10000000-0000-4000-8000-000000000021' FROM fixture_editions;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','30000000-0000-4000-8000-000000000021',true);

DO $$
DECLARE
  fixture_work record;
  fixture_edition record;
  found record;
  first_item record;
  duplicate record;
  second_item record;
  first_edition text;
  second_edition text;
BEGIN
  FOR fixture_work IN SELECT data FROM fixture_works LOOP
    FOR found IN SELECT value AS term FROM jsonb_array_elements_text(
      jsonb_build_array(fixture_work.data->>'title', fixture_work.data->'authors'->>0) ||
      (SELECT jsonb_agg(a->>'title') FROM jsonb_array_elements(fixture_work.data->'aliases') AS a))
    LOOP
      IF NOT EXISTS (SELECT 1 FROM public.search_local_books(found.term,NULL,NULL,21,0,NULL) s
        WHERE s.work->>'id' = fixture_work.data->>'id' AND jsonb_array_length(s.editions)=2) THEN
        RAISE EXCEPTION 'Work text search or edition group mismatch';
      END IF;
    END LOOP;
  END LOOP;

  FOR fixture_edition IN SELECT work_id,data FROM fixture_editions LOOP
    SELECT * INTO STRICT found FROM public.search_local_books(fixture_edition.data->>'isbn10',
      fixture_edition.data->>'isbn13',fixture_edition.data->>'isbn10',21,0,NULL);
    IF found.work->>'id' IS DISTINCT FROM fixture_edition.work_id::text
      OR jsonb_array_length(found.editions) <> 1
      OR found.editions->0->>'id' IS DISTINCT FROM fixture_edition.data->>'id'
      OR found.editions->0->>'isbn' IS DISTINCT FROM fixture_edition.data->>'isbn13'
      OR found.editions->0->>'coverPath' IS NOT NULL THEN
      RAISE EXCEPTION 'Exact ISBN edition or placeholder data mismatch';
    END IF;
  END LOOP;

  SELECT data->>'id' INTO STRICT first_edition FROM fixture_editions WHERE data->>'isbn13'='9781408855652';
  SELECT data->>'id' INTO STRICT second_edition FROM fixture_editions WHERE data->>'isbn13'='9781408845646';
  SELECT * INTO STRICT first_item FROM public.create_independent_item(
    '{"type":"Book","title":"Harry Potter and the Philosopher''s Stone","notes":"Owner notes","status":"Reading","rating":9,"progress":21}',
    'local',first_edition);
  SELECT * INTO STRICT duplicate FROM public.create_independent_item(
    '{"type":"Book","title":"Retried draft","notes":"Do not overwrite","status":"Planning","rating":2,"progress":1}',
    'local',first_edition);
  SELECT * INTO STRICT second_item FROM public.create_independent_item(
    '{"type":"Book","title":"Harry Potter and the Philosopher''s Stone","status":"Planning","progress":0}',
    'local',second_edition);
  IF first_item.already_exists OR NOT duplicate.already_exists OR duplicate.item_id <> first_item.item_id
    OR second_item.already_exists OR second_item.item_id = first_item.item_id
    OR NOT EXISTS (SELECT 1 FROM public.items WHERE id=first_item.item_id AND notes='Owner notes' AND rating=9 AND progress=21) THEN
    RAISE EXCEPTION 'Duplicate or edition save changed personal data';
  END IF;
  PERFORM set_config('request.jwt.claim.sub','30000000-0000-4000-8000-000000000022',true);
  IF EXISTS (SELECT 1 FROM public.items WHERE id IN (first_item.item_id,second_item.item_id))
    OR EXISTS (SELECT 1 FROM public.item_work_links WHERE item_id IN (first_item.item_id,second_item.item_id)) THEN
    RAISE EXCEPTION 'Cross-owner edition or tracking visibility';
  END IF;
END;
$$;
RESET ROLE;

-- A parent and referenced grant are restricted. Deleting an edition cascades only its metadata.
DO $$
DECLARE
  parent uuid;
  edition uuid;
BEGIN
  SELECT (data->>'id')::uuid INTO STRICT parent FROM fixture_works WHERE data->>'key'='hobbit';
  SELECT (data->>'id')::uuid INTO STRICT edition FROM fixture_editions WHERE data->>'isbn13'='9785170838912';
  BEGIN
    DELETE FROM public.catalog_works WHERE id=parent;
    RAISE EXCEPTION 'Parent delete unexpectedly succeeded';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  BEGIN
    DELETE FROM media_vault_private.catalog_grants WHERE id='10000000-0000-4000-8000-000000000021';
    RAISE EXCEPTION 'Grant delete unexpectedly succeeded';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  DELETE FROM public.catalog_external_ids WHERE work_id=edition;
  DELETE FROM public.catalog_works WHERE id=edition;
  IF EXISTS (SELECT 1 FROM public.catalog_book_details WHERE catalog_id=edition)
    OR NOT EXISTS (SELECT 1 FROM public.catalog_book_details WHERE catalog_id=parent) THEN
    RAISE EXCEPTION 'Unexpected metadata cascade';
  END IF;
END;
$$;

ROLLBACK;
SELECT 'VERIFIED_BOOK_EDITIONS_PG PASS' AS result;
