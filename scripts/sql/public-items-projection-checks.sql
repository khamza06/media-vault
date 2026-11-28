-- Disposable PostgreSQL 17 media_vault_phase3c only. Supply -v migration=/path/file.sql.
\set ON_ERROR_STOP on
DO $$ BEGIN
  IF current_database() <> 'media_vault_phase3c' OR current_setting('server_version_num')::integer / 10000 <> 17 THEN
    RAISE EXCEPTION 'Dedicated PostgreSQL 17 fixture database required';
  END IF;
END $$;

INSERT INTO auth.users(id) VALUES
  ('10000000-0000-4000-8000-000000000001'), ('10000000-0000-4000-8000-000000000002');
INSERT INTO public.profiles(id,is_public) VALUES
  ('10000000-0000-4000-8000-000000000001',true), ('10000000-0000-4000-8000-000000000002',false);
INSERT INTO public.items(id,user_id,title,type,notes,rating,progress,total_progress,image_url,external_id) VALUES
  ('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001',
   'Synthetic public title','Manga','synthetic private notes',8,3,60,'https://private.invalid/image','synthetic-id'),
  ('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002',
   'Synthetic private title','Manga','synthetic hidden notes',9,1,NULL,NULL,NULL);
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_attribute WHERE attrelid = 'public.items'::regclass AND attname = 'volume_progress') THEN
    UPDATE public.items SET volume_progress = 5 WHERE id = '20000000-0000-4000-8000-000000000001';
  END IF;
END $$;
INSERT INTO public.lists(id,user_id,name,is_public,slug) VALUES
  ('30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','Shared list',true,'shared'),
  ('30000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','Private list',false,'private'),
  ('30000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000002','Hidden profile list',true,'hidden');
INSERT INTO public.list_items(id,list_id,item_id,user_id) VALUES
  ('40000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001'),
  ('40000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001'),
  ('40000000-0000-4000-8000-000000000003','30000000-0000-4000-8000-000000000003','20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002'),
  ('40000000-0000-4000-8000-000000000004','30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001');

CREATE TEMP VIEW existing_contract AS
SELECT jsonb_build_object(
  'view', (SELECT jsonb_build_array(oid, relowner, relacl) FROM pg_class WHERE oid = 'public.public_items'::regclass),
  'columns', (SELECT jsonb_agg(jsonb_build_array(attname, atttypid, atttypmod) ORDER BY attnum)
    FROM pg_attribute WHERE attrelid = 'public.public_items'::regclass AND attnum > 0 AND NOT attisdropped),
  'items', (SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.items i),
  'preexisting_rls', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.oid) FROM pg_policy p
    WHERE p.polrelid IN ('public.items'::regclass, 'public.profiles'::regclass, 'public.list_items'::regclass)
      AND p.polname NOT IN ('Public items projection reads public profiles', 'Public items projection reads opted-in items')),
  'timestamp', (SELECT proconfig FROM pg_proc WHERE oid = 'public.set_updated_at()'::regprocedure)
) AS state;
CREATE TEMP TABLE contract_before AS TABLE existing_contract;

SET ROLE mv_local_migrator;
\i :migration
RESET ROLE;
DO $$ BEGIN
  IF (SELECT state FROM contract_before) IS DISTINCT FROM (SELECT state FROM existing_contract) THEN
    RAISE EXCEPTION 'API shape, owner/ACL, existing RLS, timestamps or fixture rows changed';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_class WHERE oid = 'public.public_items'::regclass
      AND reloptions @> ARRAY['security_invoker=true', 'security_barrier=true'])
     OR NOT EXISTS (SELECT FROM pg_class c JOIN pg_roles r ON r.oid = c.relowner
       WHERE c.oid = 'media_vault_public_projection.items'::regclass AND r.rolname = 'media_vault_public_items_reader'
         AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolcanlogin OR r.rolinherit OR r.rolcreaterole))
     OR has_table_privilege('media_vault_public_items_reader','public.items','SELECT, UPDATE, INSERT, DELETE')
     OR has_column_privilege('media_vault_public_items_reader','public.items','notes','SELECT')
     OR has_column_privilege('media_vault_public_items_reader','public.items','rating','SELECT')
     OR EXISTS (SELECT FROM pg_attribute a WHERE a.attrelid='public.items'::regclass AND a.attname='volume_progress'
       AND has_column_privilege('media_vault_public_items_reader', a.attrelid, a.attnum, 'SELECT'))
  THEN RAISE EXCEPTION 'Unexpected owner, invoker option or private column privileges'; END IF;
END $$;
\echo PASS view contract, prior security and fixture rows preserved

SET ROLE media_vault_public_items_reader;
DO $$ BEGIN
  IF NOT row_security_active('public.items'::regclass)
     OR (SELECT count(id) FROM public.items) <> 1
     OR EXISTS (SELECT id FROM public.items WHERE id = '20000000-0000-4000-8000-000000000002')
  THEN RAISE EXCEPTION 'Projection role can see rows outside public profiles'; END IF;
END $$;
RESET ROLE;
\echo PASS projection owner is subject to RLS and limited to public rows and columns

BEGIN;
SET LOCAL ROLE anon;
DO $$ BEGIN
  IF EXISTS (SELECT FROM public.items)
     OR (SELECT count(*) FROM public.public_items) <> 1
     OR NOT EXISTS (SELECT FROM public.public_items WHERE title = 'Saved Manga' AND progress = 3 AND rating IS NULL
       AND image_url IS NULL AND external_id IS NULL AND total_progress IS NULL AND genres = '{}')
     OR EXISTS (SELECT FROM public.public_items i WHERE to_jsonb(i) ?| ARRAY['notes','volume_progress'])
     OR (SELECT array_agg(id) FROM public.list_items) IS DISTINCT FROM ARRAY['40000000-0000-4000-8000-000000000001'::uuid]
  THEN RAISE EXCEPTION 'Anonymous projection or public list visibility failed'; END IF;
  BEGIN
    PERFORM id FROM media_vault_public_projection.items;
    RAISE EXCEPTION 'Anonymous role accessed the helper schema';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF has_table_privilege(current_user,'public.public_items','INSERT,UPDATE,DELETE')
     OR has_any_column_privilege(current_user,'public.public_items','INSERT,UPDATE')
  THEN RAISE EXCEPTION 'Anonymous role received write privileges on the view'; END IF;
END $$;
ROLLBACK;
\echo PASS anonymous public page and list work while private rows and fields stay hidden

BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claim.sub" = '10000000-0000-4000-8000-000000000002';
DO $$ BEGIN
  IF EXISTS (SELECT FROM public.items WHERE id='20000000-0000-4000-8000-000000000001')
     OR (SELECT count(*) FROM public.public_items) <> 1
     OR EXISTS (SELECT FROM public.public_items WHERE rating IS NOT NULL)
     OR NOT EXISTS (SELECT FROM public.list_items WHERE id='40000000-0000-4000-8000-000000000001')
  THEN RAISE EXCEPTION 'Signed-in non-owner public access or base ownership failed'; END IF;
END $$;
ROLLBACK;
\echo PASS authenticated non-owner only sees the redacted public projection

BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claim.sub" = '10000000-0000-4000-8000-000000000001';
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM public.items WHERE title='Synthetic public title' AND rating=8 AND notes='synthetic private notes')
     OR NOT EXISTS (SELECT FROM public.list_items WHERE id='40000000-0000-4000-8000-000000000002')
     OR EXISTS (SELECT FROM public.public_items WHERE rating IS NOT NULL)
  THEN RAISE EXCEPTION 'Owner private records or public redaction changed'; END IF;
  UPDATE public.profiles SET is_public = false WHERE id='10000000-0000-4000-8000-000000000001';
END $$;
RESET ROLE;
SET LOCAL ROLE anon;
DO $$ BEGIN
  IF EXISTS (SELECT FROM public.public_items) OR EXISTS (SELECT FROM public.list_items)
  THEN RAISE EXCEPTION 'A profile that opted out remains public'; END IF;
END $$;
ROLLBACK;
\echo PASS owner private data stays intact and opt-out takes effect immediately

BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claim.sub" = '10000000-0000-4000-8000-000000000001';
DELETE FROM public.items WHERE id='20000000-0000-4000-8000-000000000001';
RESET ROLE;
SET LOCAL ROLE anon;
DO $$ BEGIN
  IF EXISTS (SELECT FROM public.public_items) OR EXISTS (SELECT FROM public.list_items)
  THEN RAISE EXCEPTION 'Deleted item or its list association is still public'; END IF;
END $$;
ROLLBACK;
\echo PASS deleted items disappear from the public view and public list
