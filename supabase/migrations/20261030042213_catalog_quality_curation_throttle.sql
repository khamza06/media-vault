-- Additive only. No personal rows, legacy backfill or provider requests.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';

CREATE FUNCTION public.catalog_title_normalize(value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path='' AS $$
 SELECT CASE WHEN char_length(value)<=1000 THEN btrim(pg_catalog.regexp_replace(pg_catalog.translate(pg_catalog.lower(normalize(value,NFKC)),'ё','е'),'[[:space:][:punct:]]+',' ','g')) END;
$$;
REVOKE ALL ON FUNCTION public.catalog_title_normalize(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.catalog_title_normalize(text) TO anon,authenticated;
CREATE INDEX catalog_works_normalized_title ON public.catalog_works(public.catalog_title_normalize(title) text_pattern_ops);
CREATE INDEX catalog_aliases_normalized_title ON public.catalog_aliases(public.catalog_title_normalize(title) text_pattern_ops);
CREATE INDEX catalog_works_normalized_tokens ON public.catalog_works USING gin(pg_catalog.to_tsvector('simple'::regconfig,public.catalog_title_normalize(title)));
CREATE INDEX catalog_aliases_normalized_tokens ON public.catalog_aliases USING gin(pg_catalog.to_tsvector('simple'::regconfig,public.catalog_title_normalize(title)));
CREATE OR REPLACE FUNCTION public.search_local_catalog(p_query text,p_type text DEFAULT NULL,p_limit integer DEFAULT 20,p_offset integer DEFAULT 0)
RETURNS TABLE(id uuid,title text,media_type text,work_kind text,alternative_titles text[])
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE q text:=public.catalog_title_normalize(p_query); prefix text;
BEGIN
 IF q IS NULL OR char_length(btrim(p_query)) NOT BETWEEN 2 AND 200
 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 21 OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 1980
 OR (p_type IS NOT NULL AND p_type NOT IN ('Anime','Manga','Manhwa','Manhua','Movie','TV Series','Book')) THEN
  RAISE EXCEPTION 'Invalid local catalog search bounds' USING ERRCODE='22023'; END IF;
 IF char_length(q)<2 THEN RETURN; END IF;
 prefix:=replace(replace(replace(q,'\','\\'),'%','\%'),'_','\_')||'%';
 RETURN QUERY SELECT w.id,w.title,w.media_type,w.work_kind,
 ARRAY(SELECT a.title FROM public.catalog_aliases a WHERE a.work_id=w.id ORDER BY a.language_tag,a.title_key,a.id LIMIT 16)
 FROM public.catalog_works w WHERE (p_type IS NULL OR w.media_type=p_type) AND (
 public.catalog_title_normalize(w.title) LIKE prefix OR pg_catalog.to_tsvector('simple'::regconfig,public.catalog_title_normalize(w.title)) @@ pg_catalog.plainto_tsquery('simple'::regconfig,q)
 OR EXISTS(SELECT 1 FROM public.catalog_aliases a WHERE a.work_id=w.id AND
 (public.catalog_title_normalize(a.title) LIKE prefix OR pg_catalog.to_tsvector('simple'::regconfig,public.catalog_title_normalize(a.title)) @@ pg_catalog.plainto_tsquery('simple'::regconfig,q))))
 ORDER BY CASE WHEN public.catalog_title_normalize(w.title)=q THEN 0
 WHEN EXISTS(SELECT 1 FROM public.catalog_aliases a WHERE a.work_id=w.id AND public.catalog_title_normalize(a.title)=q) THEN 1
 WHEN public.catalog_title_normalize(w.title) LIKE prefix THEN 2 ELSE 3 END,w.title_key,w.id
 LIMIT p_limit OFFSET p_offset;
END $$;

-- SQL-only curator group: no login, no automatic membership, no Data API grant.
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='media_vault_catalog_curator') THEN
  CREATE ROLE media_vault_catalog_curator NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS;
 END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='media_vault_catalog_curator' AND (rolsuper OR rolbypassrls OR rolcanlogin OR rolcreaterole))
 OR pg_has_role('authenticated','media_vault_catalog_curator','MEMBER') OR pg_has_role('anon','media_vault_catalog_curator','MEMBER') THEN
  RAISE EXCEPTION 'Curator role must be a trusted isolated NOLOGIN group'; END IF;
END $$;
GRANT USAGE ON SCHEMA media_vault_private TO media_vault_catalog_curator;
CREATE TABLE media_vault_private.catalog_review_queue(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 facts jsonb NOT NULL CHECK(pg_column_size(facts)<=30000),
 catalog_key text NOT NULL CHECK(char_length(catalog_key) BETWEEN 1 AND 200),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
 submitted_at timestamptz NOT NULL DEFAULT now(),
 work_id uuid REFERENCES public.catalog_works(id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX catalog_review_pending_revision ON media_vault_private.catalog_review_queue((facts->>'qid'),(facts->>'revision')) WHERE status='pending';
CREATE TABLE media_vault_private.catalog_curation_audit(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 review_id uuid NOT NULL REFERENCES media_vault_private.catalog_review_queue(id) ON DELETE RESTRICT,
 action text NOT NULL CHECK(action IN ('submitted','approved','rejected')),
 actor text NOT NULL, actor_role text NOT NULL,
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 reason text NOT NULL, field_rights jsonb NOT NULL,
 work_id uuid REFERENCES public.catalog_works(id) ON DELETE RESTRICT
);
ALTER TABLE media_vault_private.catalog_review_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE media_vault_private.catalog_curation_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON media_vault_private.catalog_review_queue,media_vault_private.catalog_curation_audit FROM PUBLIC,anon,authenticated,media_vault_catalog_curator;

CREATE FUNCTION media_vault_private.queue_catalog_candidate(p_facts jsonb,p_catalog_key text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result uuid;
BEGIN
 IF p_facts IS NULL OR jsonb_typeof(p_facts)<>'object' OR octet_length(p_facts::text)>30000
 OR p_facts-ARRAY['qid','revision','labels','aliases','title','alternativeTitles','mediaType','workKind','year','relationships','classification']::text[]<>'{}'::jsonb
 OR jsonb_typeof(p_facts->'qid') IS DISTINCT FROM 'string' OR (p_facts->>'qid') !~ '^Q[1-9][0-9]{0,14}$'
 OR jsonb_typeof(p_facts->'revision') IS DISTINCT FROM 'number' OR (p_facts->>'revision') !~ '^[1-9][0-9]{0,15}$' THEN
 RAISE EXCEPTION 'Only bounded structured candidate facts accepted' USING ERRCODE='22023'; END IF;
 INSERT INTO media_vault_private.catalog_review_queue(facts,catalog_key) VALUES(p_facts,p_catalog_key) RETURNING id INTO result;
 INSERT INTO media_vault_private.catalog_curation_audit(review_id,action,actor,actor_role,reason,field_rights)
 VALUES(result,'submitted',session_user,current_setting('role'),'Pending explicit source, identity and rights review','{}');
 RETURN result;
END $$;
CREATE FUNCTION media_vault_private.review_catalog_candidates(p_id uuid DEFAULT NULL)
RETURNS TABLE(review_id uuid,facts jsonb,catalog_key text,status text,submitted_at timestamptz,work_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT q.id,q.facts,q.catalog_key,q.status,q.submitted_at,q.work_id FROM media_vault_private.catalog_review_queue q
 WHERE (p_id IS NOT NULL AND q.id=p_id) OR (p_id IS NULL AND q.status='pending') ORDER BY q.submitted_at,q.id LIMIT 20;
$$;
CREATE FUNCTION media_vault_private.decide_catalog_candidate(p_review_id uuid,p_decision text,p_field_rights jsonb,p_reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE q media_vault_private.catalog_review_queue; result uuid; expected jsonb;
BEGIN
 IF p_decision IS NULL OR p_decision NOT IN ('approved','rejected') OR p_reason IS NULL OR char_length(btrim(p_reason)) NOT BETWEEN 10 AND 1000 THEN
 RAISE EXCEPTION 'Explicit decision and substantive review reason required' USING ERRCODE='22023'; END IF;
 SELECT * INTO q FROM media_vault_private.catalog_review_queue WHERE id=p_review_id FOR UPDATE;
 IF NOT FOUND OR q.status<>'pending' THEN RAISE EXCEPTION 'Pending review required' USING ERRCODE='22023'; END IF;
 IF p_decision='approved' THEN
 expected:='{"title":"CC0-1.0","labels":"CC0-1.0","aliases":"CC0-1.0","qid":"CC0-1.0","revision":"CC0-1.0","mediaType":"CC0-1.0","workKind":"CC0-1.0","year":"CC0-1.0","relationships":"CC0-1.0","classification":"CC0-1.0"}';
 IF p_field_rights IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Every persisted field requires reviewed CC0 rights; uncertain content must be rejected' USING ERRCODE='23514'; END IF;
 result:=media_vault_private.admit_wikidata_work(q.facts,q.catalog_key,session_user||' / '||current_setting('role'),true);
 ELSE
 IF p_field_rights IS DISTINCT FROM '{}'::jsonb THEN RAISE EXCEPTION 'Rejected candidate has no persistence rights' USING ERRCODE='23514'; END IF;
 END IF;
 UPDATE media_vault_private.catalog_review_queue SET status=p_decision,work_id=result WHERE id=q.id;
 INSERT INTO media_vault_private.catalog_curation_audit(review_id,action,actor,actor_role,reason,field_rights,work_id)
 VALUES(q.id,p_decision,session_user,current_setting('role'),btrim(p_reason),p_field_rights,result);
 RETURN result;
END $$;
CREATE FUNCTION media_vault_private.catalog_review_audit(p_review_id uuid)
RETURNS SETOF media_vault_private.catalog_curation_audit LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT * FROM media_vault_private.catalog_curation_audit WHERE review_id=p_review_id ORDER BY id LIMIT 3;
$$;
REVOKE ALL ON FUNCTION media_vault_private.queue_catalog_candidate(jsonb,text),media_vault_private.review_catalog_candidates(uuid),media_vault_private.decide_catalog_candidate(uuid,text,jsonb,text),media_vault_private.catalog_review_audit(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION media_vault_private.queue_catalog_candidate(jsonb,text),media_vault_private.review_catalog_candidates(uuid),media_vault_private.decide_catalog_candidate(uuid,text,jsonb,text),media_vault_private.catalog_review_audit(uuid) TO media_vault_catalog_curator;

-- One bounded global discovery lease across stateless instances. Private state holds
-- no search queries, titles, notes, ratings, emails or library contents.
CREATE TABLE media_vault_private.wikidata_budget(
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 lease uuid, owner_id uuid, lease_until timestamptz NOT NULL DEFAULT '-infinity',
 next_start timestamptz NOT NULL DEFAULT '-infinity'
);
INSERT INTO media_vault_private.wikidata_budget(singleton) VALUES(true);
CREATE TABLE media_vault_private.wikidata_user_budget(user_id uuid PRIMARY KEY,window_start timestamptz NOT NULL,used integer NOT NULL CHECK(used BETWEEN 0 AND 3));
ALTER TABLE media_vault_private.wikidata_budget ENABLE ROW LEVEL SECURITY;
ALTER TABLE media_vault_private.wikidata_user_budget ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON media_vault_private.wikidata_budget,media_vault_private.wikidata_user_budget FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.reserve_wikidata_discovery() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE uid uuid:=auth.uid(); t timestamptz:=clock_timestamp(); b media_vault_private.wikidata_budget; u media_vault_private.wikidata_user_budget; token uuid;
BEGIN
 IF uid IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
 SELECT * INTO b FROM media_vault_private.wikidata_budget WHERE singleton FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Wikidata budget unavailable'; END IF;
 IF greatest(b.lease_until,b.next_start)>t THEN
 RETURN jsonb_build_object('allowed',false,'retry_after',greatest(1,ceil(extract(epoch FROM greatest(b.lease_until,b.next_start)-t)))); END IF;
 -- Retain only recent numeric quota counters, not an indefinite user activity log.
 DELETE FROM media_vault_private.wikidata_user_budget WHERE window_start<t-interval '10 minutes';
 SELECT * INTO u FROM media_vault_private.wikidata_user_budget WHERE user_id=uid;
 IF FOUND AND u.window_start>t-interval '1 minute' AND u.used>=3 THEN
 RETURN jsonb_build_object('allowed',false,'retry_after',greatest(1,ceil(extract(epoch FROM u.window_start+interval '1 minute'-t)))); END IF;
 INSERT INTO media_vault_private.wikidata_user_budget(user_id,window_start,used) VALUES(uid,t,1)
 ON CONFLICT(user_id) DO UPDATE SET window_start=CASE WHEN wikidata_user_budget.window_start<=t-interval '1 minute' THEN t ELSE wikidata_user_budget.window_start END,
 used=CASE WHEN wikidata_user_budget.window_start<=t-interval '1 minute' THEN 1 ELSE wikidata_user_budget.used+1 END;
 token:=gen_random_uuid();
 UPDATE media_vault_private.wikidata_budget SET lease=token,owner_id=uid,lease_until=t+interval '20 seconds',next_start=t+interval '2 seconds' WHERE singleton;
 RETURN jsonb_build_object('allowed',true,'lease',token);
END $$;
CREATE FUNCTION public.finish_wikidata_discovery(p_lease uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
 UPDATE media_vault_private.wikidata_budget SET lease=NULL,owner_id=NULL,lease_until='-infinity'
 WHERE singleton AND lease=p_lease AND owner_id=auth.uid();
END $$;
REVOKE ALL ON FUNCTION public.reserve_wikidata_discovery(),public.finish_wikidata_discovery(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_wikidata_discovery(),public.finish_wikidata_discovery(uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
