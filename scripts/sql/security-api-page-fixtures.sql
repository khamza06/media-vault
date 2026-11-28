-- Append to the disposable public-items-projection-checks.sql fixtures only.
DO $$ BEGIN
  IF current_database() <> 'media_vault_phase3c' THEN RAISE EXCEPTION 'Dedicated fixture database required'; END IF;
END $$;
UPDATE public.profiles SET username = 'smoke-owner', display_name = 'Smoke owner'
WHERE id = '10000000-0000-4000-8000-000000000001';
UPDATE public.profiles SET username = 'smoke-other', display_name = 'Smoke other'
WHERE id = '10000000-0000-4000-8000-000000000002';

INSERT INTO public.items(id,user_id,title,type,status,progress,rating,notes,created_at)
VALUES
  ('20000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','Secret source Anime','Anime','Watching',2,4,'PRIVATE EXTRA NOTE','2020-01-03 UTC'),
  ('20000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','Secret source Movie','Movie','Completed',1,6,'PRIVATE EXTRA NOTE','2020-01-02 UTC'),
  ('20000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000001','Secret source Book','Book','Reading',22,7,'PRIVATE EXTRA NOTE','2020-01-01 UTC'),
  ('20000000-0000-4000-8000-000000000006','10000000-0000-4000-8000-000000000001','Secret source Manhwa','Manhwa','Planning',0,NULL,NULL,'2020-01-04 UTC');

INSERT INTO public.list_items(id,list_id,item_id,user_id)
SELECT ('40000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid,
  '30000000-0000-4000-8000-000000000001',
  ('20000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid,
  '10000000-0000-4000-8000-000000000001'
FROM (VALUES (5),(6)) AS members(n);
