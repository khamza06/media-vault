-- Disposable local fixture only, applied after migration 7 and before upgrade.
DO $$ BEGIN
  IF current_database() <> 'media_vault_phase3c'
    OR EXISTS (SELECT FROM information_schema.columns
      WHERE table_schema='public' AND table_name='items' AND column_name='volume_progress') THEN
    RAISE EXCEPTION 'Seven-migration disposable fixture required';
  END IF;
END $$;

INSERT INTO auth.users(id) VALUES ('90000000-0000-4000-8000-000000000003');
INSERT INTO public.profiles(id,display_name,is_public)
VALUES ('90000000-0000-4000-8000-000000000003','Synthetic second owner',false);

INSERT INTO public.items(id,user_id,title,type,status,progress,total_progress,notes,rating,favorite,genres)
SELECT ('91000000-0000-4000-8000-' || lpad((actor * 10 + media)::text,12,'0'))::uuid,
  ('90000000-0000-4000-8000-' || lpad((actor+2)::text,12,'0'))::uuid,
  'Synthetic preserved ' || kind,
  kind, CASE WHEN kind IN ('Manga','Manhwa','Manhua','Book') THEN 'Reading' ELSE 'Watching' END,
  CASE WHEN kind='Movie' THEN 0 ELSE 3 END,
  CASE WHEN kind='Movie' THEN 1 ELSE NULL END,
  E'Synthetic private markdown\n**keep exact**',
  CASE WHEN actor=0 THEN 8 ELSE NULL END,actor=0,ARRAY['Synthetic genre']
FROM (VALUES (0),(1)) AS actors(actor)
CROSS JOIN (VALUES (1,'Anime'),(2,'Manga'),(3,'Manhwa'),(4,'Manhua'),(5,'Movie'),(6,'TV Series'),(7,'Book')) AS media(media,kind);

INSERT INTO public.lists(id,user_id,name,is_public,slug)
SELECT ('92000000-0000-4000-8000-' || lpad((actor+1)::text,12,'0'))::uuid,
  ('90000000-0000-4000-8000-' || lpad((actor+2)::text,12,'0'))::uuid,
  'Synthetic preserved collection',false,'synthetic-upgrade-' || actor
FROM (VALUES (0),(1)) AS actors(actor);
INSERT INTO public.list_items(list_id,item_id,user_id)
SELECT ('92000000-0000-4000-8000-' || lpad((actor+1)::text,12,'0'))::uuid,
  ('91000000-0000-4000-8000-' || lpad((actor*10+media)::text,12,'0'))::uuid,
  ('90000000-0000-4000-8000-' || lpad((actor+2)::text,12,'0'))::uuid
FROM (VALUES (0),(1)) AS actors(actor) CROSS JOIN generate_series(1,7) AS media;

INSERT INTO public.progress_events(id,user_id,item_id,media_type,from_progress,to_progress,occurred_at)
VALUES
('93000000-0000-4000-8000-000000000001','90000000-0000-4000-8000-000000000002',
 '91000000-0000-4000-8000-000000000002','Manga',0,3,'2020-01-01T12:00:00Z'),
('93000000-0000-4000-8000-000000000002','90000000-0000-4000-8000-000000000003',
 '91000000-0000-4000-8000-000000000017','Book',1,3,'2020-01-02T12:00:00Z');
