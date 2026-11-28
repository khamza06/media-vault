-- Forward-only correction: source event UUIDs may exist in multiple private vaults.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';

-- No row rewrites/deletions. No foreign keys reference progress_events(id).
-- Keep original UUIDs so tied timestamps retain their original ordering.
ALTER TABLE public.progress_events DROP CONSTRAINT progress_events_pkey,
  ADD CONSTRAINT progress_events_pkey PRIMARY KEY (user_id, id);

CREATE OR REPLACE FUNCTION public.restore_progress_events(p_events jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = '' SET lock_timeout = '3s' SET statement_timeout = '15s' AS $$
DECLARE
  owner_id uuid := auth.uid();
  entry jsonb;
  event_id uuid;
  target_id uuid;
  target_type text;
  from_value integer;
  to_value integer;
  event_time timestamptz;
  inserted_id uuid;
  restored integer := 0;
  skipped integer := 0;
BEGIN
  IF owner_id IS NULL THEN RAISE EXCEPTION 'Sign in required' USING ERRCODE = '42501'; END IF;
  IF p_events IS NULL OR pg_catalog.jsonb_typeof(p_events) <> 'array' THEN
    RAISE EXCEPTION 'Invalid history batch' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.jsonb_array_length(p_events) > 500 OR pg_catalog.octet_length(p_events::text) > 750000 THEN
    RAISE EXCEPTION 'History batch too large' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(p_events) AS e(value)
      WHERE pg_catalog.jsonb_typeof(e.value) <> 'object') THEN
    RAISE EXCEPTION 'Invalid history event' USING ERRCODE = '22023';
  END IF;
  IF (SELECT pg_catalog.count(*) FROM pg_catalog.jsonb_array_elements(p_events)) <>
     (SELECT pg_catalog.count(DISTINCT e.value->>'id') FROM pg_catalog.jsonb_array_elements(p_events) AS e(value)) THEN
    RAISE EXCEPTION 'Duplicate or missing event identity' USING ERRCODE = '22023';
  END IF;

  FOR entry IN SELECT value FROM pg_catalog.jsonb_array_elements(p_events) LOOP
    IF entry - ARRAY['id','item_id','media_type','from_progress','to_progress','occurred_at']::text[] <> '{}'::jsonb
      OR pg_catalog.jsonb_typeof(entry->'id') IS DISTINCT FROM 'string'
      OR pg_catalog.jsonb_typeof(entry->'item_id') IS DISTINCT FROM 'string'
      OR pg_catalog.jsonb_typeof(entry->'media_type') IS DISTINCT FROM 'string'
      OR pg_catalog.jsonb_typeof(entry->'from_progress') IS DISTINCT FROM 'number'
      OR pg_catalog.jsonb_typeof(entry->'to_progress') IS DISTINCT FROM 'number'
      OR pg_catalog.jsonb_typeof(entry->'occurred_at') IS DISTINCT FROM 'string'
      OR (entry->>'from_progress') !~ '^(0|[1-9][0-9]*)$'
      OR (entry->>'to_progress') !~ '^(0|[1-9][0-9]*)$'
      OR (entry->>'occurred_at') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$' THEN
      RAISE EXCEPTION 'Invalid history fields' USING ERRCODE = '22023';
    END IF;
    event_id := (entry->>'id')::uuid;
    target_id := (entry->>'item_id')::uuid;
    from_value := (entry->>'from_progress')::integer;
    to_value := (entry->>'to_progress')::integer;
    event_time := (entry->>'occurred_at')::timestamptz;
    IF from_value < 0 OR to_value < 0 OR from_value = to_value OR NOT pg_catalog.isfinite(event_time) THEN
      RAISE EXCEPTION 'Invalid progress history' USING ERRCODE = '22023';
    END IF;

    -- Explicit ownership is essential: this definer function intentionally bypasses event INSERT RLS.
    SELECT i.type INTO target_type FROM public.items AS i
      WHERE i.id = target_id AND i.user_id = owner_id FOR KEY SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'History target unavailable' USING ERRCODE = '42501'; END IF;
    IF (entry->>'media_type') NOT IN ('Anime','Manga','Manhwa','Manhua','Movie','TV Series','Book') THEN
      RAISE EXCEPTION 'History media type mismatch' USING ERRCODE = '22023';
    END IF;

    inserted_id := NULL;
    INSERT INTO public.progress_events(id,user_id,item_id,media_type,from_progress,to_progress,occurred_at)
      VALUES(event_id,owner_id,target_id,entry->>'media_type',from_value,to_value,event_time)
      ON CONFLICT (user_id, id) DO NOTHING RETURNING id INTO inserted_id;
    IF inserted_id IS NOT NULL THEN
      restored := restored + 1;
    ELSE
      -- Event identity belongs to the receiving owner; only exact owner replay skips.
      IF NOT EXISTS (SELECT 1 FROM public.progress_events AS e
        WHERE e.id=event_id AND e.user_id=owner_id AND e.item_id=target_id AND e.media_type=entry->>'media_type'
          AND e.from_progress=from_value AND e.to_progress=to_value AND e.occurred_at=event_time) THEN
        RAISE EXCEPTION 'History identity conflict' USING ERRCODE = '23505';
      END IF;
      skipped := skipped + 1;
    END IF;
  END LOOP;
  RETURN pg_catalog.jsonb_build_object('restored',restored,'skipped',skipped);
END;
$$;
ALTER FUNCTION public.restore_progress_events(jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.restore_progress_events(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.restore_progress_events(jsonb) TO authenticated;
-- Preserve owner SELECT only; the authenticated RPC is the sole new write capability.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.progress_events FROM anon, authenticated;
COMMENT ON FUNCTION public.restore_progress_events(jsonb) IS
  'Owner-scoped, insert-only private history restore. auth.uid assigns ownership, exact UUID replay skips, owner conflicts abort the batch. Does not update item progress or dates.';
NOTIFY pgrst, 'reload schema';
COMMIT;
