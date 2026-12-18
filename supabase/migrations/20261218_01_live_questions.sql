-- 방송질문 모집: 궁금해요 게시판의 '방송질문' 카테고리를 대체하는 설문형 질문 접수
-- 질문·작성자는 관리자만 볼 수 있다. 테이블 직접 접근은 전부 막고 RPC로만 다룬다.
-- 모집은 한 번에 하나만 진행한다 (진행중 = closes_at > now()).

CREATE TABLE IF NOT EXISTS live_question_rounds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 60),
  intro text,
  topics text[] NOT NULL CHECK (cardinality(topics) BETWEEN 1 AND 10),
  grades text[] NOT NULL DEFAULT '{}' CHECK (grades <@ ARRAY['SILVER', 'GOLD', 'IMODEL', 'VIP']), -- 비어 있으면 전체 회원
  live_at timestamptz,
  closes_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS live_questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  round_id uuid NOT NULL REFERENCES live_question_rounds(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  topic text NOT NULL,
  content text NOT NULL CHECK (length(trim(content)) BETWEEN 1 AND 500),
  show_nickname boolean NOT NULL,
  adopt_kind text CHECK (adopt_kind IN ('adopted', 'best')),
  adopted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_live_questions_round_user ON live_questions(round_id, user_id);

ALTER TABLE live_question_rounds ENABLE ROW LEVEL SECURITY;
ALTER TABLE live_questions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON live_question_rounds, live_questions FROM public, anon, authenticated;

-- 모집 대상 여부: 업체·탈퇴 계정 제외, 등급 미지정이면 전체 (화면의 isRoundTarget과 같은 규칙)
CREATE OR REPLACE FUNCTION _live_question_eligible(p_user_id uuid, p_grades text[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM users u
    WHERE u.id = p_user_id AND coalesce(u.user_type, 'model') = 'model'
      AND (cardinality(p_grades) = 0
           OR CASE WHEN coalesce(u.grade, '') IN ('', 'BASIC') THEN 'SILVER' ELSE u.grade END = ANY(p_grades)));
$$;

-- 회원: 지금 진행중인 모집 (없으면 NULL)
CREATE OR REPLACE FUNCTION live_question_current(p_nickname text, p_hash text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r live_question_rounds; v_user uuid;
BEGIN
  SELECT * INTO r FROM live_question_rounds WHERE closes_at > now() ORDER BY created_at DESC LIMIT 1;
  IF r.id IS NULL THEN RETURN NULL; END IF;
  SELECT i INTO v_user FROM _my_user_ids(p_nickname, p_hash) i LIMIT 1;
  RETURN jsonb_build_object(
    'id', r.id, 'title', r.title, 'intro', r.intro, 'topics', r.topics,
    'live_at', r.live_at, 'closes_at', r.closes_at,
    'eligible', v_user IS NOT NULL AND _live_question_eligible(v_user, r.grades),
    'my_count', (SELECT count(*) FROM live_questions q WHERE q.round_id = r.id AND q.user_id = v_user));
END $$;

-- 회원: 질문 보내기 (모집당 3개). 보낸 뒤의 내 질문 수를 돌려준다.
CREATE OR REPLACE FUNCTION live_question_submit(
  p_nickname text, p_hash text, p_round_id uuid, p_topic text, p_content text, p_show_nickname boolean) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r live_question_rounds; v_user uuid; v_count int;
BEGIN
  SELECT i INTO v_user FROM _my_user_ids(p_nickname, p_hash) i LIMIT 1;
  IF v_user IS NULL THEN RAISE EXCEPTION 'unauthorized' USING ERRCODE = '42501'; END IF;

  SELECT * INTO r FROM live_question_rounds WHERE id = p_round_id;
  IF r.id IS NULL OR r.closes_at <= now() THEN RAISE EXCEPTION 'round_closed'; END IF;
  IF NOT _live_question_eligible(v_user, r.grades) THEN RAISE EXCEPTION 'not_eligible'; END IF;
  IF p_topic IS NULL OR NOT p_topic = ANY(r.topics) THEN RAISE EXCEPTION 'bad_topic'; END IF;

  -- 연타로 3개를 넘기지 못하게 같은 회원의 제출을 줄 세운다
  PERFORM pg_advisory_xact_lock(hashtext(p_round_id::text || v_user::text));
  SELECT count(*) INTO v_count FROM live_questions WHERE round_id = p_round_id AND user_id = v_user;
  IF v_count >= 3 THEN RAISE EXCEPTION 'limit_reached'; END IF;

  INSERT INTO live_questions (round_id, user_id, topic, content, show_nickname)
  VALUES (p_round_id, v_user, p_topic, trim(p_content), p_show_nickname);
  RETURN v_count + 1;
END $$;

-- 관리자: 모집 목록 + 질문
CREATE OR REPLACE FUNCTION live_question_admin_list(p_admin_key text) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM _qna_assert_admin(p_admin_key);
  RETURN QUERY
    SELECT to_jsonb(r) || jsonb_build_object('questions', coalesce((
      SELECT jsonb_agg(to_jsonb(q) || jsonb_build_object('nickname', u.nickname) ORDER BY q.created_at DESC)
      FROM live_questions q JOIN users u ON u.id = q.user_id WHERE q.round_id = r.id), '[]'::jsonb))
    FROM live_question_rounds r ORDER BY r.created_at DESC;
END $$;

CREATE OR REPLACE FUNCTION live_question_admin_create(
  p_admin_key text, p_title text, p_intro text, p_topics text[], p_grades text[],
  p_live_at timestamptz, p_closes_at timestamptz) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id uuid;
BEGIN
  PERFORM _qna_assert_admin(p_admin_key);
  PERFORM pg_advisory_xact_lock(hashtext('live_question_rounds'));
  IF EXISTS (SELECT 1 FROM live_question_rounds WHERE closes_at > now()) THEN RAISE EXCEPTION 'round_open'; END IF;
  IF p_closes_at <= now() THEN RAISE EXCEPTION 'bad_deadline'; END IF;
  INSERT INTO live_question_rounds (title, intro, topics, grades, live_at, closes_at)
  VALUES (trim(p_title), nullif(trim(p_intro), ''), p_topics, coalesce(p_grades, '{}'), p_live_at, p_closes_at)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION live_question_admin_close(p_admin_key text, p_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM _qna_assert_admin(p_admin_key);
  UPDATE live_question_rounds SET closes_at = now() WHERE id = p_id AND closes_at > now();
  RETURN FOUND;
END $$;

-- 관리자: 채택. 미채택 질문만 표시하고 통합 ID를 돌려준다 (이미 채택이면 NULL → 포인트 중복지급 차단)
CREATE OR REPLACE FUNCTION live_question_admin_adopt(p_admin_key text, p_id uuid, p_kind text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_master text;
BEGIN
  PERFORM _qna_assert_admin(p_admin_key);
  SELECT u.master_user_id INTO v_master FROM live_questions q JOIN users u ON u.id = q.user_id WHERE q.id = p_id;
  IF coalesce(v_master, '') = '' THEN RAISE EXCEPTION 'member not found'; END IF;
  UPDATE live_questions SET adopt_kind = p_kind, adopted_at = now() WHERE id = p_id AND adopt_kind IS NULL;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN v_master;
END $$;

-- 관리자: 포인트 지급이 실패했을 때 채택 표시 되돌리기
CREATE OR REPLACE FUNCTION live_question_admin_unadopt(p_admin_key text, p_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM _qna_assert_admin(p_admin_key);
  UPDATE live_questions SET adopt_kind = NULL, adopted_at = NULL WHERE id = p_id;
  RETURN FOUND;
END $$;

-- 새 함수는 anon 실행권한이 자동으로 붙으므로 먼저 전부 회수한다
REVOKE ALL ON FUNCTION _live_question_eligible(uuid, text[]) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION live_question_current(text, text) FROM public;
REVOKE ALL ON FUNCTION live_question_submit(text, text, uuid, text, text, boolean) FROM public;
REVOKE ALL ON FUNCTION live_question_admin_list(text) FROM public;
REVOKE ALL ON FUNCTION live_question_admin_create(text, text, text, text[], text[], timestamptz, timestamptz) FROM public;
REVOKE ALL ON FUNCTION live_question_admin_close(text, uuid) FROM public;
REVOKE ALL ON FUNCTION live_question_admin_adopt(text, uuid, text) FROM public;
REVOKE ALL ON FUNCTION live_question_admin_unadopt(text, uuid) FROM public;
GRANT EXECUTE ON FUNCTION
  live_question_current(text, text),
  live_question_submit(text, text, uuid, text, text, boolean),
  live_question_admin_list(text),
  live_question_admin_create(text, text, text, text[], text[], timestamptz, timestamptz),
  live_question_admin_close(text, uuid),
  live_question_admin_adopt(text, uuid, text),
  live_question_admin_unadopt(text, uuid)
TO anon, authenticated;

-- 궁금해요 글에 실명이 저장돼 있던 것을 닉네임으로 교체
UPDATE qna_posts q SET user_name = u.nickname
FROM users u
WHERE (u.id::text = q.user_id OR u.nickname = q.user_id) AND q.user_name = u.name AND u.nickname <> u.name;
