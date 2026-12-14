-- AI 비서 회원 조회 (읽기 전용). 개인정보라 'read'와 분리한 'members' 권한 필요.
-- 전화번호는 뒷 4자리만, 이메일·주소·비밀번호는 내보내지 않음. 탈퇴(withdrawn) 회원은 제외.
-- 검색: 닉네임/이름 일부, 또는 전화번호 숫자(뒷자리 등). 등급·회원유형으로 거르기 가능.
-- 권한 주기: update agent_keys set scopes = array_append(scopes, 'members') where name = 'pickle';

CREATE OR REPLACE FUNCTION agent_members(p_key text, p_query text DEFAULT NULL, p_grade text DEFAULT NULL,
                                         p_user_type text DEFAULT NULL, p_limit int DEFAULT 20) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_q text := nullif(btrim(coalesce(p_query, '')), '');
        v_digits text := nullif(regexp_replace(coalesce(p_query, ''), '\D', '', 'g'), '');
        v_grade text := nullif(upper(btrim(coalesce(p_grade, ''))), '');
        v_type text := nullif(lower(btrim(coalesce(p_user_type, ''))), '');
BEGIN
  PERFORM _agent_assert(p_key, 'members');
  RETURN (
    WITH m AS (
      SELECT * FROM users u
       WHERE coalesce(u.user_type, 'model') <> 'withdrawn'
         AND (v_grade IS NULL OR u.grade = v_grade)
         AND (v_type IS NULL OR u.user_type = v_type)
         -- strpos: like 와일드카드(%, _) 해석 없이 부분일치
         AND (v_q IS NULL OR strpos(lower(coalesce(u.nickname, '')), lower(v_q)) > 0
                          OR strpos(lower(coalesce(u.name, '')), lower(v_q)) > 0
                          OR (length(v_digits) >= 4 AND strpos(regexp_replace(coalesce(u.phone, ''), '\D', '', 'g'), v_digits) > 0))
    )
    SELECT jsonb_build_object(
      'total', (SELECT count(*) FROM m),
      'grade_counts', (SELECT coalesce(jsonb_object_agg(g, n), '{}') FROM (SELECT coalesce(grade, '-') g, count(*) n FROM m GROUP BY 1) x),
      'members', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'nickname', nickname, 'name', name, 'phone', _mask_phone(phone),
          'grade', grade, 'grade_expires_at', grade_expires_at, 'user_type', user_type,
          'gender', gender, 'age', age, 'height', height, 'instagram_id', instagram_id,
          'marketing_consent', marketing_consent, 'last_platform', last_platform,
          'created_at', created_at, 'last_active_at', last_active_at) ORDER BY created_at DESC), '[]')
        FROM (SELECT * FROM m ORDER BY created_at DESC LIMIT least(greatest(coalesce(p_limit, 20), 1), 100)) p)
    ));
END $$;
REVOKE ALL ON FUNCTION agent_members(text, text, text, text, int) FROM public;
GRANT EXECUTE ON FUNCTION agent_members(text, text, text, text, int) TO anon, authenticated;

UPDATE agent_keys SET scopes = array_append(scopes, 'members') WHERE name = 'pickle' AND NOT ('members' = ANY(scopes));
