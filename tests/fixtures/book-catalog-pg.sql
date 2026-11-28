-- Synthetic records for a disposable PostgreSQL instance with the catalog migrations applied.
BEGIN;
INSERT INTO auth.users(id) VALUES
('30000000-0000-4000-8000-000000000001'),
('30000000-0000-4000-8000-000000000002');
INSERT INTO media_vault_private.catalog_grants
(id,source_kind,source_reference,rights_basis,scope_note,reviewed_by,reviewed_at,permissions)
VALUES
('10000000-0000-4000-8000-000000000001','original','test','test','test','test',now(),ARRAY['display','search','personal-copy']),
('10000000-0000-4000-8000-000000000002','original','test','test','test','test',now(),ARRAY['display','search','personal-copy']);

INSERT INTO public.catalog_works (id,catalog_key,media_type,work_kind,parent_work_id,title,grant_id) VALUES
('20000000-0000-4000-8000-000000000001','book:work','Book','work',NULL,'Original title','10000000-0000-4000-8000-000000000001'),
('20000000-0000-4000-8000-000000000002','book:print','Book','edition','20000000-0000-4000-8000-000000000001','Shared title','10000000-0000-4000-8000-000000000001'),
('20000000-0000-4000-8000-000000000003','book:digital','Book','edition','20000000-0000-4000-8000-000000000001','Shared title','10000000-0000-4000-8000-000000000001'),
('20000000-0000-4000-8000-000000000004','book:hidden','Book','edition','20000000-0000-4000-8000-000000000001','Revoked title','10000000-0000-4000-8000-000000000002');

INSERT INTO public.catalog_aliases (work_id,language_tag,title,grant_id)
VALUES ('20000000-0000-4000-8000-000000000001','ru','Исходное название','10000000-0000-4000-8000-000000000001');

INSERT INTO public.catalog_book_details (catalog_id,grant_id,authors,language_tag,format,page_count,cover_path) VALUES
('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001',ARRAY['Fictional Author'],'en',NULL,NULL,NULL),
('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','{}','en','Hardcover',310,'/book-covers/test-print.webp'),
('20000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','{}','ru','Ebook',234,NULL),
('20000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000002','{}','en','Print',400,NULL);

INSERT INTO public.catalog_external_ids (work_id,namespace,entity_kind,external_id,verified_at,grant_id) VALUES
('20000000-0000-4000-8000-000000000002','isbn','edition','0306406152',now(),'10000000-0000-4000-8000-000000000001'),
('20000000-0000-4000-8000-000000000003','isbn','edition','9780804429573',now(),'10000000-0000-4000-8000-000000000001'),
('20000000-0000-4000-8000-000000000004','isbn','edition','9791090636071',now(),'10000000-0000-4000-8000-000000000002');

UPDATE media_vault_private.catalog_grants SET revoked_at=now() WHERE id='10000000-0000-4000-8000-000000000002';

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','30000000-0000-4000-8000-000000000001',true);
DO $$
DECLARE
  match record;
  original_item record;
  same_item record;
  another_item record;
  first_edition constant text := '20000000-0000-4000-8000-000000000002';
  second_edition constant text := '20000000-0000-4000-8000-000000000003';
BEGIN
  IF has_function_privilege('anon','public.search_local_books(text,text,text,integer,integer,uuid)','EXECUTE')
    OR has_table_privilege('authenticated','public.catalog_book_details','INSERT') THEN
    RAISE EXCEPTION 'Unexpected catalog privilege';
  END IF;
  IF (SELECT count(*) FROM public.search_local_books('Original title',NULL,NULL,21,0,NULL)) <> 1
    OR (SELECT count(*) FROM public.search_local_books('Исходное',NULL,NULL,21,0,NULL)) <> 1
    OR (SELECT count(*) FROM public.search_local_books('Fictional Author',NULL,NULL,21,0,NULL)) <> 1
    OR EXISTS (SELECT FROM public.search_local_books('Fictional Author',NULL,NULL,21,1,NULL)) THEN
    RAISE EXCEPTION 'Title, author, alias or work pagination mismatch';
  END IF;
  SELECT * INTO STRICT match FROM public.search_local_books('Shared title',NULL,NULL,21,0,NULL);
  IF jsonb_array_length(match.editions) <> 2 OR match.editions->0->>'id' = match.editions->1->>'id' THEN
    RAISE EXCEPTION 'Edition grouping mismatch';
  END IF;
  SELECT * INTO STRICT match FROM public.search_local_books('',NULL,NULL,2,1,'20000000-0000-4000-8000-000000000001');
  IF jsonb_array_length(match.editions) <> 1 OR match.editions->0->>'id' IS DISTINCT FROM second_edition THEN
    RAISE EXCEPTION 'Edition pagination mismatch';
  END IF;
  SELECT * INTO STRICT match FROM public.search_local_books('ISBN 0-306-40615-2','9780306406157','0306406152',21,0,NULL);
  IF jsonb_array_length(match.editions) <> 1
    OR match.editions->0->>'id' IS DISTINCT FROM first_edition
    OR match.editions->0->>'coverPath' IS DISTINCT FROM '/book-covers/test-print.webp'
    OR EXISTS(SELECT FROM public.search_local_books('9791090636071','9791090636071',NULL,21,0,NULL)) THEN
    RAISE EXCEPTION 'Exact ISBN, edition cover or rights mismatch';
  END IF;
  SELECT * INTO STRICT original_item FROM public.create_independent_item(
    '{"type":"Book","title":"Owned title","notes":"Keep notes","status":"Reading","rating":8,"progress":5,"total_progress":310}', 'local', first_edition);
  SELECT * INTO STRICT same_item FROM public.create_independent_item(
    '{"type":"Book","title":"Changed title","notes":"Replace attempt","status":"Planning","rating":2,"progress":1}', 'local', first_edition);
  SELECT * INTO STRICT another_item FROM public.create_independent_item(
    '{"type":"Book","title":"Owned title","status":"Reading","progress":1}', 'local', second_edition);
  IF original_item.already_exists OR NOT same_item.already_exists OR same_item.item_id <> original_item.item_id
    OR another_item.already_exists OR another_item.item_id = original_item.item_id
    OR NOT EXISTS(SELECT FROM public.items WHERE id=original_item.item_id AND notes='Keep notes' AND rating=8 AND progress=5) THEN
    RAISE EXCEPTION 'Personal library identity or data preservation mismatch';
  END IF;
  PERFORM set_config('request.jwt.claim.sub','30000000-0000-4000-8000-000000000002',true);
  IF EXISTS(SELECT FROM public.item_work_links WHERE item_id=original_item.item_id) THEN
    RAISE EXCEPTION 'Another user can see the personal edition link';
  END IF;
END;
$$;
ROLLBACK;
SELECT 'BOOK_CATALOG_PG PASS' AS result;
