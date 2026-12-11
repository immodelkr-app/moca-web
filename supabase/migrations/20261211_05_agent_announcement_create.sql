-- AI 비서 공지 등록: 초안(미리보기) → 사람 확인 → 확정, 2단계. 권한 scope 'announce' 필요.
-- agent_actions = 처리 기록(누가·언제·무엇을, 초안/확정/만료). 초안은 30분 안에 같은 키로만 확정 가능.
-- 공지 등록은 앱 공지 게시판에 글만 올라감(푸시 발송 없음).
-- 권한 주기: update agent_keys set scopes = array_append(scopes, 'announce') where name = 'pickle';

CREATE TABLE IF NOT EXISTS agent_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key_name text NOT NULL,
  action text NOT NULL,
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending',  -- pending / done
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '30 minutes',
  confirmed_at timestamptz
);
ALTER TABLE agent_actions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON agent_actions FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION agent_announcement_draft(p_key text, p_title text, p_content text, p_link_url text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_name text; v_title text := btrim(coalesce(p_title, '')); v_content text := btrim(coalesce(p_content, ''));
        v_link text := nullif(btrim(coalesce(p_link_url, '')), ''); v_id uuid; v_exp timestamptz;
BEGIN
  v_name := _agent_assert(p_key, 'announce');
  IF length(v_title) NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'title은 1~100자여야 합니다.' USING ERRCODE = '22023'; END IF;
  IF length(v_content) NOT BETWEEN 1 AND 5000 THEN RAISE EXCEPTION 'content는 1~5000자여야 합니다.' USING ERRCODE = '22023'; END IF;
  IF v_link IS NOT NULL AND v_link !~ '^https://' THEN RAISE EXCEPTION 'link_url은 https:// 로 시작해야 합니다.' USING ERRCODE = '22023'; END IF;
  INSERT INTO agent_actions (key_name, action, payload)
    VALUES (v_name, 'create_announcement', jsonb_build_object('title', v_title, 'content', v_content, 'link_url', v_link))
    RETURNING id, expires_at INTO v_id, v_exp;
  RETURN jsonb_build_object('action_id', v_id, 'expires_at', v_exp,
    'preview', jsonb_build_object('title', v_title, 'content', v_content, 'link_url', v_link),
    'next', '사용자에게 미리보기를 보여주고 "이대로 등록할까요?" 확인을 받은 뒤에만 confirm을 호출하세요. 아직 등록되지 않았습니다.');
END $$;

CREATE OR REPLACE FUNCTION agent_confirm_action(p_key text, p_action_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_name text; a agent_actions%ROWTYPE; v_ann_id bigint; v_result jsonb;
BEGIN
  v_name := _agent_assert(p_key, 'announce');
  SELECT * INTO a FROM agent_actions WHERE id = p_action_id AND key_name = v_name FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '해당 초안이 없습니다.' USING ERRCODE = '22023'; END IF;
  IF a.status <> 'pending' THEN RAISE EXCEPTION '이미 처리된 초안입니다.' USING ERRCODE = '22023'; END IF;
  IF a.expires_at < now() THEN RAISE EXCEPTION '초안이 만료됐습니다(30분). 다시 초안을 만들어 주세요.' USING ERRCODE = '22023'; END IF;

  IF a.action = 'create_announcement' THEN
    INSERT INTO moca_announcements (title, content, link_url)
      VALUES (a.payload->>'title', a.payload->>'content', a.payload->>'link_url')
      RETURNING id INTO v_ann_id;
    v_result := jsonb_build_object('announcement_id', v_ann_id, 'app_link', 'https://immoca.kr/home/message?id=' || v_ann_id);
  ELSE
    RAISE EXCEPTION '알 수 없는 작업입니다.' USING ERRCODE = '22023';
  END IF;

  UPDATE agent_actions SET status = 'done', confirmed_at = now(), result = v_result WHERE id = a.id;
  RETURN jsonb_build_object('done', true) || v_result;
END $$;

REVOKE ALL ON FUNCTION agent_announcement_draft(text, text, text, text), agent_confirm_action(text, uuid) FROM public;
GRANT EXECUTE ON FUNCTION agent_announcement_draft(text, text, text, text), agent_confirm_action(text, uuid) TO anon, authenticated;
