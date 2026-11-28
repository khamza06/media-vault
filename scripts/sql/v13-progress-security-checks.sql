-- Synthetic chapter/volume semantics on the fully upgraded local database only.
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'media_vault_phase3c' THEN
    RAISE EXCEPTION 'Disposable fixture database required';
  END IF;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','90000000-0000-4000-8000-000000000002',true);

DO $$
DECLARE k text; target uuid; changed integer;
BEGIN
  FOREACH k IN ARRAY ARRAY['Manga','Manhwa','Manhua'] LOOP
    SELECT id INTO STRICT target FROM public.items WHERE user_id=auth.uid() AND type=k AND id::text LIKE '91000000-%';
    UPDATE public.items SET progress=12,volume_progress=2 WHERE id=target;
    UPDATE public.items SET progress=13 WHERE id=target;
    IF NOT EXISTS(SELECT FROM public.items WHERE id=target AND progress=13 AND volume_progress=2) THEN
      RAISE EXCEPTION 'Chapter update changed volume';
    END IF;
    UPDATE public.items SET volume_progress=3 WHERE id=target;
    IF NOT EXISTS(SELECT FROM public.items WHERE id=target AND progress=13 AND volume_progress=3
      AND notes=E'Synthetic private markdown\n**keep exact**' AND rating=8 AND favorite) THEN
      RAISE EXCEPTION 'Volume update changed another personal field';
    END IF;
    UPDATE public.items SET volume_progress=0 WHERE id=target;
    IF NOT EXISTS(SELECT FROM public.items WHERE id=target AND progress=13 AND volume_progress=0) THEN
      RAISE EXCEPTION 'Zero volume not retained';
    END IF;
    UPDATE public.items SET volume_progress=NULL WHERE id=target;
    BEGIN
      UPDATE public.items SET volume_progress=-1 WHERE id=target;
      RAISE EXCEPTION 'Negative volume accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
  END LOOP;
  BEGIN
    UPDATE public.items SET volume_progress=1 WHERE user_id=auth.uid() AND type='Book';
    RAISE EXCEPTION 'Book accepted private Manga volume';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  UPDATE public.items SET volume_progress=5 WHERE user_id <> auth.uid();
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 OR EXISTS(SELECT FROM public.items WHERE user_id <> auth.uid()) THEN
    RAISE EXCEPTION 'Cross-user read or update escaped RLS';
  END IF;
END $$;
SELECT 'PASS manga/manhwa/manhua independent progress, null/zero, constraints, private fields and foreign-user RLS';

SET LOCAL ROLE anon;
DO $$ BEGIN
  IF EXISTS (SELECT FROM public.items) THEN RAISE EXCEPTION 'Anonymous private row access'; END IF;
  IF EXISTS (SELECT FROM public.public_items WHERE rating IS NOT NULL) THEN RAISE EXCEPTION 'Public rating exposed'; END IF;
END $$;
SELECT 'PASS anonymous base-row isolation and public rating redaction';
ROLLBACK;
