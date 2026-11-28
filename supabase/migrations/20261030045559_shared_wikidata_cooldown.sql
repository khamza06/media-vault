-- Additive shared cooldown; no personal data, credentials or production seeding.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $$ BEGIN IF EXISTS(SELECT 1 FROM media_vault_private.wikidata_budget WHERE lease IS NOT NULL) THEN RAISE EXCEPTION 'Drain legacy discovery reservations before migration' USING ERRCODE='55000'; END IF; END $$;
ALTER TABLE media_vault_private.wikidata_budget ADD COLUMN cooldown_until timestamptz NOT NULL DEFAULT '-infinity', ADD COLUMN awaiting_finish boolean NOT NULL DEFAULT false;
CREATE TABLE media_vault_private.wikidata_worker_key(singleton boolean PRIMARY KEY CHECK(singleton),secret_hash bytea NOT NULL CHECK(octet_length(secret_hash)=32));
CREATE TABLE media_vault_private.wikidata_control_audit(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),actor text NOT NULL,action text NOT NULL,reason text NOT NULL);
ALTER TABLE media_vault_private.wikidata_worker_key ENABLE ROW LEVEL SECURITY;
ALTER TABLE media_vault_private.wikidata_control_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON media_vault_private.wikidata_worker_key,media_vault_private.wikidata_control_audit FROM PUBLIC,anon,authenticated,media_vault_catalog_curator;
CREATE FUNCTION media_vault_private.configure_wikidata_worker(p_secret text) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF p_secret IS NULL OR p_secret !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'A random 256-bit worker secret is required' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM media_vault_private.wikidata_budget WHERE lease IS NOT NULL) THEN RAISE EXCEPTION 'Configure only while idle' USING ERRCODE='55000'; END IF;
 INSERT INTO media_vault_private.wikidata_worker_key VALUES(true,sha256(convert_to(p_secret,'UTF8')))
 ON CONFLICT(singleton) DO UPDATE SET secret_hash=excluded.secret_hash;
 INSERT INTO media_vault_private.wikidata_control_audit(actor,action,reason) VALUES(session_user,'worker-key-configured','Operator configured server-only coordination identity; no secret logged.');
END $$;
CREATE FUNCTION media_vault_private.verify_wikidata_worker(p_secret text) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NULL OR p_secret IS NULL OR p_secret !~ '^[a-f0-9]{64}$' OR NOT EXISTS(SELECT 1 FROM media_vault_private.wikidata_worker_key WHERE singleton AND secret_hash=sha256(convert_to(p_secret,'UTF8'))) THEN
 RAISE EXCEPTION 'Verified worker required' USING ERRCODE='42501'; END IF;
END $$;
-- Revoke obsolete public access; wrappers call the old implementation as owner.
REVOKE ALL ON FUNCTION public.reserve_wikidata_discovery(),public.finish_wikidata_discovery(uuid) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.reserve_wikidata_discovery_v2(p_worker_secret text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b media_vault_private.wikidata_budget; t timestamptz; result jsonb; wait_seconds integer;
BEGIN
 PERFORM media_vault_private.verify_wikidata_worker(p_worker_secret);
 SELECT * INTO b FROM media_vault_private.wikidata_budget WHERE singleton FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Coordination unavailable'; END IF;
 t:=clock_timestamp();
 IF b.cooldown_until>t THEN
 wait_seconds:=CASE WHEN b.cooldown_until='infinity' THEN 86400 ELSE least(86400,greatest(1,ceil(extract(epoch FROM b.cooldown_until-t))))::integer END;
 RETURN jsonb_build_object('allowed',false,'reason','cooldown','retry_after',wait_seconds); END IF;
 -- Never let a crash or failed cooldown write silently reopen outbound access.
 IF b.awaiting_finish THEN RETURN jsonb_build_object('allowed',false,'reason',CASE WHEN b.lease_until>t THEN 'busy' ELSE 'unconfirmed' END,'retry_after',20); END IF;
 result:=public.reserve_wikidata_discovery();
 IF (result->>'allowed')::boolean THEN UPDATE media_vault_private.wikidata_budget SET awaiting_finish=true WHERE singleton; END IF;
 RETURN result;
END $$;
CREATE FUNCTION public.finish_wikidata_discovery_v2(p_worker_secret text,p_lease uuid,p_cooldown_until text DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b media_vault_private.wikidata_budget; requested timestamptz;
BEGIN
 PERFORM media_vault_private.verify_wikidata_worker(p_worker_secret);
 SELECT * INTO b FROM media_vault_private.wikidata_budget WHERE singleton FOR UPDATE;
 IF b.lease IS DISTINCT FROM p_lease OR b.owner_id IS DISTINCT FROM auth.uid() OR NOT b.awaiting_finish THEN RAISE EXCEPTION 'Active owned reservation required' USING ERRCODE='42501'; END IF;
 IF p_cooldown_until IS NOT NULL THEN
 IF p_cooldown_until ~ '^seconds:[0-9]{1,12}$' THEN
 requested:=clock_timestamp()+make_interval(secs=>greatest(1,substring(p_cooldown_until FROM 9)::double precision));
 ELSE requested:=p_cooldown_until::timestamptz; END IF;
 IF requested='-infinity' THEN RAISE EXCEPTION 'Invalid cooldown' USING ERRCODE='22023'; END IF;
 UPDATE media_vault_private.wikidata_budget SET cooldown_until=greatest(cooldown_until,requested,clock_timestamp()) WHERE singleton;
 END IF;
 PERFORM public.finish_wikidata_discovery(p_lease);
 UPDATE media_vault_private.wikidata_budget SET awaiting_finish=false WHERE singleton;
END $$;
CREATE FUNCTION media_vault_private.recover_wikidata_discovery(p_not_before timestamptz,p_reason text) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE b media_vault_private.wikidata_budget;
BEGIN
 IF p_not_before IS NULL OR p_not_before<clock_timestamp()+interval '1 minute' OR p_reason IS NULL OR char_length(btrim(p_reason)) NOT BETWEEN 10 AND 1000 THEN RAISE EXCEPTION 'Conservative future cooldown and recovery reason required' USING ERRCODE='22023'; END IF;
 SELECT * INTO b FROM media_vault_private.wikidata_budget WHERE singleton FOR UPDATE;
 IF b.lease_until>clock_timestamp() THEN RAISE EXCEPTION 'Worker may still be active' USING ERRCODE='55000'; END IF;
 UPDATE media_vault_private.wikidata_budget SET lease=NULL,owner_id=NULL,lease_until='-infinity',awaiting_finish=false,cooldown_until=greatest(cooldown_until,p_not_before) WHERE singleton;
 INSERT INTO media_vault_private.wikidata_control_audit(actor,action,reason) VALUES(session_user,'orphan-recovered',btrim(p_reason));
END $$;
REVOKE ALL ON FUNCTION media_vault_private.configure_wikidata_worker(text),media_vault_private.verify_wikidata_worker(text),media_vault_private.recover_wikidata_discovery(timestamptz,text) FROM PUBLIC,anon,authenticated,media_vault_catalog_curator;
REVOKE ALL ON FUNCTION public.reserve_wikidata_discovery_v2(text),public.finish_wikidata_discovery_v2(text,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_wikidata_discovery_v2(text),public.finish_wikidata_discovery_v2(text,uuid,text) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
