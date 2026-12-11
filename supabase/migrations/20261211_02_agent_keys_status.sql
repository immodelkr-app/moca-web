-- AI 비서(Muse 등) 전용 API 키 + 1단계 현황 조회 RPC.
-- 키는 해시만 저장. 발급/끄기는 SQL로만 (앱·anon에는 권한 없음):
--   발급: select agent_issue_key('muse', array['read']);   -> 평문 키는 이때 한 번만 보임
--   끄기: update agent_keys set enabled = false where name = 'muse';
-- scopes: read(현황) / approve(2단계) / share(3단계) - 단계가 붙을 때 키에 권한을 추가한다.

CREATE TABLE IF NOT EXISTS agent_keys (
  id bigserial PRIMARY KEY,
  name text NOT NULL,
  key_hash text NOT NULL UNIQUE,
  scopes text[] NOT NULL DEFAULT array['read'],
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz
);
ALTER TABLE agent_keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON agent_keys FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION _agent_assert(p_key text, p_scope text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_name text;
BEGIN
  UPDATE agent_keys SET last_used_at = now()
   WHERE key_hash = encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex')
     AND enabled AND p_scope = ANY(scopes) AND coalesce(length(p_key), 0) >= 32
  RETURNING name INTO v_name;
  IF v_name IS NULL THEN RAISE EXCEPTION 'unauthorized' USING ERRCODE = '42501'; END IF;
  RETURN v_name;
END $$;

CREATE OR REPLACE FUNCTION agent_issue_key(p_name text, p_scopes text[]) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE v_key text := 'moca_ak_' || encode(gen_random_bytes(32), 'hex');
BEGIN
  INSERT INTO agent_keys (name, key_hash, scopes) VALUES (p_name, encode(sha256(convert_to(v_key, 'UTF8')), 'hex'), p_scopes);
  RETURN v_key;
END $$;

-- 전화번호는 뒷 4자리만
CREATE OR REPLACE FUNCTION _mask_phone(p text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN length(regexp_replace(coalesce(p, ''), '\D', '', 'g')) >= 4
    THEN '***-****-' || right(regexp_replace(p, '\D', '', 'g'), 4) END;
$$;

-- 현황: 최근 p_days일(한국시간 오늘 0시 기준) 가입자/클래스 신청/등급 신청/캐스팅 등록.
-- 대기 중인 클래스 신청·등급 신청은 기간과 상관없이 모두 포함한다.
CREATE OR REPLACE FUNCTION agent_status(p_key text, p_days int DEFAULT 1) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_since timestamptz;
BEGIN
  PERFORM _agent_assert(p_key, 'read');
  v_since := (date_trunc('day', now() AT TIME ZONE 'Asia/Seoul') - make_interval(days => least(greatest(coalesce(p_days, 1), 1), 30) - 1))
             AT TIME ZONE 'Asia/Seoul';
  RETURN jsonb_build_object(
    'since', v_since,
    'signups', (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'nickname', nickname, 'name', name, 'grade', grade, 'user_type', user_type,
        'phone', _mask_phone(phone), 'created_at', created_at) ORDER BY created_at DESC), '[]')
      FROM users WHERE created_at >= v_since),
    'class_applications', (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', a.id, 'class', c.title, 'nickname', u.nickname, 'name', u.name,
        'phone', _mask_phone(coalesce(a.user_phone, u.phone)), 'approval_status', a.approval_status,
        'payment_status', a.payment_status, 'price', a.applied_price, 'created_at', a.created_at) ORDER BY a.created_at DESC), '[]')
      FROM class_applications a LEFT JOIN classes c ON c.id = a.class_id LEFT JOIN users u ON u.id = a.user_id
      WHERE a.created_at >= v_since OR a.approval_status = 'pending'),
    'grade_requests', (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', id, 'nickname', user_nickname, 'name', member_name, 'phone', _mask_phone(member_phone),
        'plan_months', plan_months, 'price', price, 'status', status, 'created_at', created_at) ORDER BY created_at DESC), '[]')
      FROM upgrade_requests WHERE created_at >= v_since OR status <> 'approved'),
    'castings', (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', id, 'title', title, 'category', category, 'source', coalesce(source_name, source_type),
        'deadline', deadline, 'status', status, 'created_at', created_at) ORDER BY created_at DESC), '[]')
      FROM model_castings WHERE created_at >= v_since)
  );
END $$;

-- Supabase는 새 함수에 anon/authenticated 실행 권한을 자동 부여 -> 명시적으로 회수
REVOKE ALL ON FUNCTION _agent_assert(text, text), agent_issue_key(text, text[]), _mask_phone(text) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION agent_status(text, int) FROM public;
GRANT EXECUTE ON FUNCTION agent_status(text, int) TO anon, authenticated;
