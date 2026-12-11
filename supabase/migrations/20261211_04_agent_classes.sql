-- AI 비서 클래스 조회 (read 권한). 모집중(active) 먼저, 그다음 최근 수정순. 최대 p_limit개(1~50).
-- 클래스에는 숨김 상태가 없음: status = active(모집중) / completed(종료).
CREATE OR REPLACE FUNCTION agent_classes(p_key text, p_limit int DEFAULT 20) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM _agent_assert(p_key, 'read');
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'title', c.title,
      'status', coalesce(c.status, 'active'),
      'status_label', CASE WHEN c.status = 'completed' THEN '종료' ELSE '모집중' END,
      'price', c.price_info,
      'prices_by_grade', (SELECT coalesce(jsonb_agg(jsonb_build_object('grade', p.grade_label, 'price', p.price)), '[]')
                          FROM class_pricing p WHERE p.class_id = c.id),
      'start_date', c.start_date, 'end_date', c.end_date,
      'schedule', coalesce(nullif(c.class_date, ''), to_char(c.start_time, 'HH24:MI')),
      'event_datetime', c.event_datetime, 'location', c.location, 'capacity', c.capacity,
      'applicants', (SELECT count(*) FROM class_applications a WHERE a.class_id = c.id AND a.approval_status <> 'cancelled'),
      'apply_url', 'https://immoca.kr/s/class/' || c.id,
      'created_at', c.created_at, 'updated_at', coalesce(c.updated_at, c.created_at))
      ORDER BY (coalesce(c.status, 'active') = 'active') DESC, coalesce(c.updated_at, c.created_at) DESC), '[]')
    FROM (SELECT * FROM classes
          ORDER BY (coalesce(status, 'active') = 'active') DESC, coalesce(updated_at, created_at) DESC
          LIMIT least(greatest(coalesce(p_limit, 20), 1), 50)) c);
END $$;
REVOKE ALL ON FUNCTION agent_classes(text, int) FROM public;
GRANT EXECUTE ON FUNCTION agent_classes(text, int) TO anon, authenticated;

-- 클래스 수정 시 updated_at 자동 갱신 (앱 updateClass가 안 넣어서 생성시각에 멈춰 있었음 -> AI 비서가 변경을 알 수 있게)
CREATE OR REPLACE FUNCTION _touch_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
DROP TRIGGER IF EXISTS classes_touch_updated_at ON classes;
CREATE TRIGGER classes_touch_updated_at BEFORE UPDATE ON classes FOR EACH ROW EXECUTE FUNCTION _touch_updated_at();
