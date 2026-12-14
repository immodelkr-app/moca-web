-- 방송질문 채택: 채택 표시 + 포인트 중복지급 방지
-- adopt_kind: NULL(미채택) | 'adopted'(2,000P) | 'best'(5,000P). 금액은 어드민 화면 상수.
ALTER TABLE qna_posts
  ADD COLUMN IF NOT EXISTS adopt_kind text CHECK (adopt_kind IN ('adopted', 'best')),
  ADD COLUMN IF NOT EXISTS adopted_at timestamptz;
-- anon/authenticated INSERT 권한은 사용자 컬럼에만 있어 새 컬럼은 직접 쓸 수 없다

-- 목록에 채택 배지용 컬럼 추가 (반환형 변경이라 DROP 후 재생성)
DROP FUNCTION IF EXISTS qna_list(text, text, text);
CREATE FUNCTION qna_list(p_category text DEFAULT NULL, p_nickname text DEFAULT NULL, p_password_hash text DEFAULT NULL)
RETURNS TABLE(id uuid, user_name text, category text, title text, is_locked boolean, is_owner boolean, is_hidden boolean, has_reply boolean, created_at timestamptz, adopt_kind text)
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT q.id,
         CASE WHEN q.is_locked AND NOT o.owner THEN NULL ELSE q.user_name END,
         q.category,
         CASE WHEN q.is_locked AND NOT o.owner THEN NULL ELSE q.title END,
         q.is_locked,
         o.owner,
         q.is_locked AND NOT o.owner,
         q.admin_reply IS NOT NULL AND q.admin_reply <> '',
         q.created_at,
         q.adopt_kind
  FROM qna_posts q
  CROSS JOIN LATERAL (SELECT _qna_is_owner(q.user_id, p_nickname, p_password_hash) AS owner) o
  WHERE p_category IS NULL OR q.category = p_category
  ORDER BY q.created_at DESC;
$$;

-- 채택: 아직 미채택인 글만 표시하고 작성자의 통합 ID를 돌려준다.
-- 이미 채택된 글이면 0행 → 화면에서 포인트를 다시 주지 않는다.
CREATE OR REPLACE FUNCTION qna_admin_adopt(p_admin_key text, p_id uuid, p_kind text)
RETURNS TABLE(master_user_id text, user_name text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE v_master text;
BEGIN
  PERFORM _qna_assert_admin(p_admin_key);
  IF p_kind NOT IN ('adopted', 'best') THEN RAISE EXCEPTION 'invalid kind'; END IF;

  SELECT u.master_user_id INTO v_master
  FROM qna_posts q JOIN users u ON u.id::text = q.user_id OR u.nickname = q.user_id
  WHERE q.id = p_id AND u.master_user_id IS NOT NULL
  LIMIT 1;
  IF v_master IS NULL THEN RAISE EXCEPTION 'member not found'; END IF;

  RETURN QUERY
    UPDATE qna_posts q SET adopt_kind = p_kind, adopted_at = now()
    WHERE q.id = p_id AND q.adopt_kind IS NULL
    RETURNING v_master, q.user_name;
END;
$$;

-- 포인트 지급이 실패했을 때 채택 표시를 되돌려 다시 시도할 수 있게 한다
CREATE OR REPLACE FUNCTION qna_admin_unadopt(p_admin_key text, p_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
BEGIN
  PERFORM _qna_assert_admin(p_admin_key);
  UPDATE qna_posts SET adopt_kind = NULL, adopted_at = NULL WHERE id = p_id;
  RETURN FOUND;
END;
$$;
