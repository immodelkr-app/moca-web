-- 수업 당일 오전 10시(KST) 알림: 참석 확정자에게 앱푸시, 푸시 토큰이 없는 사람에게만 문자
-- 켜기/끄기는 관리자 RPC로만 바꾼다 (classes 테이블은 anon 수정이 열려 있어 거기에 두지 않음). 기본은 꺼짐.
CREATE TABLE IF NOT EXISTS class_day_reminders (
  class_id uuid PRIMARY KEY REFERENCES classes(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- 같은 수업을 하루에 두 번 보내지 않기 위한 발송 기록
CREATE TABLE IF NOT EXISTS class_day_reminder_log (
  class_id uuid NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  class_day date NOT NULL,
  starts_at time NOT NULL,
  push_count int NOT NULL,
  sms_count int NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (class_id, class_day, starts_at)
);
ALTER TABLE class_day_reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE class_day_reminder_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON class_day_reminders, class_day_reminder_log FROM public, anon, authenticated;

-- 그날 수업이 있는 (알림 켠) 클래스의 참석 확정자. 오전 10시 전에 시작하는 수업은 이미 늦으므로 제외.
CREATE OR REPLACE FUNCTION _class_day_targets(p_day date)
RETURNS TABLE(class_id uuid, title text, location text, supplies text, starts_at time, nickname text, phone text, has_push boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH sessions AS (
    SELECT c.id, c.start_time AS t, NULL::text AS option_id FROM classes c
    WHERE c.schedule_type = 'weekly' AND extract(dow FROM p_day)::int = ANY(c.day_of_week)
      AND (c.start_date IS NULL OR p_day >= c.start_date) AND (c.end_date IS NULL OR p_day <= c.end_date)
    UNION ALL
    SELECT c.id, (c.event_datetime AT TIME ZONE 'Asia/Seoul')::time, NULL FROM classes c
    WHERE c.schedule_type = 'one_time' AND c.date_options IS NULL AND (c.event_datetime AT TIME ZONE 'Asia/Seoul')::date = p_day
    UNION ALL
    SELECT c.id, (o->>'time')::time, o->>'id' FROM classes c
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(c.date_options) = 'array' THEN c.date_options ELSE '[]' END) o
    WHERE c.schedule_type = 'one_time' AND (o->>'date')::date = p_day
  )
  SELECT DISTINCT c.id, c.title, c.location, c.supplies, s.t, u.nickname,
         nullif(regexp_replace(coalesce(nullif(u.phone, ''), a.user_phone, ''), '\D', '', 'g'), ''),
         EXISTS (SELECT 1 FROM user_push_tokens p WHERE p.user_id = u.id)
  FROM sessions s
  JOIN class_day_reminders r ON r.class_id = s.id
  JOIN classes c ON c.id = s.id AND coalesce(c.status, 'active') = 'active'
  JOIN class_applications a ON a.class_id = c.id AND a.approval_status = 'paid'
   AND (s.option_id IS NULL OR a.selected_dates @> jsonb_build_array(jsonb_build_object('id', s.option_id)))
  JOIN users u ON u.id = a.user_id AND coalesce(u.user_type, 'model') <> 'withdrawn'
  WHERE s.t > time '10:00';
$$;

CREATE OR REPLACE FUNCTION send_class_day_reminders(p_day date DEFAULT (now() AT TIME ZONE 'Asia/Seoul')::date) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r record; v_time text; v_token text;
  v_base constant text := 'https://zlbteyntcolscvsptxzf.supabase.co/functions/v1/';
  v_headers constant jsonb := '{"Content-Type": "application/json"}';
BEGIN
  FOR r IN
    SELECT t.class_id, t.title, t.location, t.supplies, t.starts_at,
           array_agg(DISTINCT t.nickname) FILTER (WHERE t.has_push) AS nicknames,
           array_agg(DISTINCT t.phone) FILTER (WHERE NOT t.has_push AND t.phone IS NOT NULL) AS phones
    FROM _class_day_targets(p_day) t GROUP BY 1, 2, 3, 4, 5
  LOOP
    INSERT INTO class_day_reminder_log (class_id, class_day, starts_at, push_count, sms_count)
    VALUES (r.class_id, p_day, r.starts_at, coalesce(cardinality(r.nicknames), 0), coalesce(cardinality(r.phones), 0))
    ON CONFLICT DO NOTHING;
    CONTINUE WHEN NOT FOUND;

    v_time := CASE WHEN r.starts_at < time '12:00' THEN '오전 ' ELSE '오후 ' END
      || ((extract(hour FROM r.starts_at)::int + 11) % 12 + 1) || '시'
      || CASE WHEN extract(minute FROM r.starts_at) > 0 THEN ' ' || extract(minute FROM r.starts_at)::int || '분' ELSE '' END;

    IF r.nicknames IS NOT NULL THEN
      PERFORM net.http_post(url := v_base || 'send-push', headers := v_headers, timeout_milliseconds := 30000,
        body := jsonb_build_object('table', 'targeted', 'record', jsonb_build_object(
          'title', '📚 오늘 ' || v_time || ' 수업이 있어요',
          'body', concat_ws(' · ', left(r.title, 40), nullif(trim(r.location), '')),
          'route', '/home/class/' || r.class_id, 'nicknames', to_jsonb(r.nicknames))));
    END IF;

    IF r.phones IS NOT NULL THEN
      -- 문자 함수는 관리자 확인을 거치므로 10분짜리 일회용 관리자 세션을 만들어 넘긴다
      v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
      INSERT INTO admin_sessions (token_hash, expires_at)
      VALUES (encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), now() + interval '10 minutes');
      PERFORM net.http_post(url := v_base || 'aligo-send', headers := v_headers, timeout_milliseconds := 30000,
        body := jsonb_build_object('type', 'sms', 'adminKey', v_token, 'phoneNumbers', to_jsonb(r.phones), 'message',
          concat_ws(E'\n', '[아임모델 MOCA] 오늘 수업 안내', '', '오늘 ' || v_time || ' 수업이 있습니다.', '',
            '■ 수업: ' || r.title, '■ 장소: ' || nullif(trim(r.location), ''), '■ 준비물: ' || nullif(trim(r.supplies), ''),
            '', '문의: 카카오채널 @아임모델')));
    END IF;
  END LOOP;
END $$;

-- 관리자: 알림 켠 클래스 id 목록 / 켜기·끄기
CREATE OR REPLACE FUNCTION class_day_reminder_list(p_admin_key text) RETURNS SETOF uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM _qna_assert_admin(p_admin_key);
  RETURN QUERY SELECT d.class_id FROM class_day_reminders d;
END $$;

CREATE OR REPLACE FUNCTION class_day_reminder_set(p_admin_key text, p_class_id uuid, p_on boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM _qna_assert_admin(p_admin_key);
  IF p_on THEN
    INSERT INTO class_day_reminders (class_id) VALUES (p_class_id) ON CONFLICT DO NOTHING;
  ELSE
    DELETE FROM class_day_reminders WHERE class_id = p_class_id;
  END IF;
END $$;

REVOKE ALL ON FUNCTION _class_day_targets(date) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION send_class_day_reminders(date) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION class_day_reminder_list(text) FROM public;
REVOKE ALL ON FUNCTION class_day_reminder_set(text, uuid, boolean) FROM public;
GRANT EXECUTE ON FUNCTION class_day_reminder_list(text), class_day_reminder_set(text, uuid, boolean) TO anon, authenticated;

-- 매일 01:00 UTC = 오전 10시 KST
SELECT cron.schedule('class-day-reminders', '0 1 * * *', 'select public.send_class_day_reminders();');
