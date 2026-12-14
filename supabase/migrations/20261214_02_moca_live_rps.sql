-- 모카TV 라이브 가위바위보 서바이벌 (숫자맞추기 대체)
-- 김대표(관리자) vs 시청자 전원. 라운드마다 10초 안에 선택 → 마감 후 관리자가 손을 고르면 판정.
-- 진 사람/비긴 사람/안 고른 사람은 탈락, 이긴 사람만 다음 라운드. 전원 탈락이면 그 라운드 무효(같은 멤버 재경기).
-- 김대표 손은 시청자 선택이 마감된 뒤에 정해지므로 숨길 값이 없다.
-- 모든 쓰기는 RPC로만: 시청자 제출은 서버가 마감/자격 판정, 관리자 동작은 관리자 토큰 검증.

CREATE TABLE IF NOT EXISTS public.moca_live_rps_game (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    live_id uuid NOT NULL REFERENCES public.moca_live_streams(id) ON DELETE CASCADE,
    prize_label text,
    winner_target int NOT NULL DEFAULT 2,
    status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'cancelled', 'archived')),
    round int NOT NULL DEFAULT 0,
    round_status text NOT NULL DEFAULT 'idle' CHECK (round_status IN ('idle', 'picking', 'revealed')),
    round_started_at timestamptz,
    round_closes_at timestamptz,
    host_pick text CHECK (host_pick IN ('rock', 'paper', 'scissors')),
    eligible_round int NOT NULL DEFAULT 0,      -- 이 라운드의 승자만 다음 라운드 참여 (0 = 누구나)
    survivor_count int,                          -- 현재 생존자 수 (무효 라운드면 이전 값 유지)
    last_round_participants int,
    last_round_survivors int,                    -- 0이면 직전 라운드 무효
    winner_nicknames text[],
    created_at timestamptz NOT NULL DEFAULT now(),
    closed_at timestamptz
);
CREATE INDEX IF NOT EXISTS idx_moca_live_rps_game_live ON public.moca_live_rps_game(live_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.moca_live_rps_entries (
    game_id uuid NOT NULL REFERENCES public.moca_live_rps_game(id) ON DELETE CASCADE,
    round int NOT NULL,
    user_nickname text NOT NULL,
    pick text NOT NULL CHECK (pick IN ('rock', 'paper', 'scissors')),
    result text CHECK (result IN ('win', 'lose', 'tie')),
    picked_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (game_id, round, user_nickname)
);

ALTER TABLE public.moca_live_rps_game ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.moca_live_rps_entries ENABLE ROW LEVEL SECURITY;
CREATE POLICY "rps_game_select" ON public.moca_live_rps_game FOR SELECT TO public USING (true);
CREATE POLICY "rps_entries_select" ON public.moca_live_rps_entries FOR SELECT TO public USING (true);
REVOKE INSERT, UPDATE, DELETE ON public.moca_live_rps_game, public.moca_live_rps_entries FROM anon, authenticated;

ALTER PUBLICATION supabase_realtime ADD TABLE public.moca_live_rps_game;

-- 시청자: 선택 제출 (마감 1초 여유, 직전 유효 라운드 승자만, 라운드당 1회)
CREATE OR REPLACE FUNCTION public.moca_live_rps_pick(p_game_id uuid, p_nickname text, p_pick text)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE g moca_live_rps_game;
BEGIN
    IF coalesce(trim(p_nickname), '') = '' THEN RETURN 'no_nickname'; END IF;
    IF p_pick NOT IN ('rock', 'paper', 'scissors') THEN RETURN 'bad_pick'; END IF;
    SELECT * INTO g FROM moca_live_rps_game WHERE id = p_game_id;
    IF g.id IS NULL OR g.status <> 'open' OR g.round_status <> 'picking' THEN RETURN 'not_open'; END IF;
    IF now() > g.round_closes_at + interval '1 second' THEN RETURN 'too_late'; END IF;
    IF g.eligible_round > 0 AND NOT EXISTS (
        SELECT 1 FROM moca_live_rps_entries
        WHERE game_id = p_game_id AND round = g.eligible_round AND user_nickname = p_nickname AND result = 'win'
    ) THEN RETURN 'eliminated'; END IF;
    INSERT INTO moca_live_rps_entries (game_id, round, user_nickname, pick)
    VALUES (p_game_id, g.round, p_nickname, p_pick)
    ON CONFLICT DO NOTHING;
    RETURN CASE WHEN FOUND THEN 'ok' ELSE 'already' END;
END;
$$;

-- 관리자: 게임 열기 (방송당 열린 게임은 1개)
CREATE OR REPLACE FUNCTION public.moca_live_rps_admin_create(p_admin_key text, p_live_id uuid, p_prize text, p_target int)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE v_id uuid;
BEGIN
    PERFORM _qna_assert_admin(p_admin_key);
    IF EXISTS (SELECT 1 FROM moca_live_rps_game WHERE live_id = p_live_id AND status = 'open') THEN
        RAISE EXCEPTION 'already_open';
    END IF;
    INSERT INTO moca_live_rps_game (live_id, prize_label, winner_target)
    VALUES (p_live_id, nullif(trim(p_prize), ''), greatest(coalesce(p_target, 2), 1))
    RETURNING id INTO v_id;
    RETURN v_id;
END;
$$;

-- 관리자: 라운드 시작 (서버 시계로 10초 마감)
CREATE OR REPLACE FUNCTION public.moca_live_rps_admin_start_round(p_admin_key text, p_game_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
BEGIN
    PERFORM _qna_assert_admin(p_admin_key);
    UPDATE moca_live_rps_game
    SET round = round + 1, round_status = 'picking', host_pick = NULL,
        round_started_at = now(), round_closes_at = now() + interval '10 seconds'
    WHERE id = p_game_id AND status = 'open' AND round_status IN ('idle', 'revealed');
    RETURN FOUND;
END;
$$;

-- 관리자: 김대표 손 선택 → 판정. 마감 전에는 거부.
CREATE OR REPLACE FUNCTION public.moca_live_rps_admin_reveal(p_admin_key text, p_game_id uuid, p_host_pick text)
RETURNS TABLE(participants int, survivors int)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE g moca_live_rps_game; v_part int; v_surv int;
BEGIN
    PERFORM _qna_assert_admin(p_admin_key);
    IF p_host_pick NOT IN ('rock', 'paper', 'scissors') THEN RAISE EXCEPTION 'bad_pick'; END IF;
    SELECT * INTO g FROM moca_live_rps_game WHERE id = p_game_id FOR UPDATE;
    IF g.id IS NULL OR g.status <> 'open' OR g.round_status <> 'picking' THEN RAISE EXCEPTION 'not_picking'; END IF;
    IF now() <= g.round_closes_at + interval '1 second' THEN RAISE EXCEPTION 'not_closed_yet'; END IF;

    UPDATE moca_live_rps_entries e
    SET result = CASE
        WHEN e.pick = p_host_pick THEN 'tie'
        WHEN (e.pick, p_host_pick) IN (('rock', 'scissors'), ('scissors', 'paper'), ('paper', 'rock')) THEN 'win'
        ELSE 'lose' END
    WHERE e.game_id = p_game_id AND e.round = g.round;

    SELECT count(*), count(*) FILTER (WHERE result = 'win') INTO v_part, v_surv
    FROM moca_live_rps_entries WHERE game_id = p_game_id AND round = g.round;

    UPDATE moca_live_rps_game
    SET round_status = 'revealed', host_pick = p_host_pick,
        last_round_participants = v_part, last_round_survivors = v_surv,
        eligible_round = CASE WHEN v_surv > 0 THEN g.round ELSE eligible_round END,
        survivor_count = CASE WHEN v_surv > 0 THEN v_surv ELSE survivor_count END
    WHERE id = p_game_id;

    RETURN QUERY SELECT v_part, v_surv;
END;
$$;

-- 관리자: 당첨 발표(closed, 현재 생존자 = 당첨자) / 취소 / 시청자 화면에서 내리기
CREATE OR REPLACE FUNCTION public.moca_live_rps_admin_set_status(p_admin_key text, p_game_id uuid, p_status text)
RETURNS text[]
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE g moca_live_rps_game; v_winners text[];
BEGIN
    PERFORM _qna_assert_admin(p_admin_key);
    SELECT * INTO g FROM moca_live_rps_game WHERE id = p_game_id FOR UPDATE;
    IF g.id IS NULL THEN RAISE EXCEPTION 'not_found'; END IF;

    IF p_status = 'closed' THEN
        IF g.status <> 'open' OR g.round_status <> 'revealed' OR g.eligible_round = 0 THEN RAISE EXCEPTION 'not_ready'; END IF;
        SELECT array_agg(user_nickname ORDER BY picked_at) INTO v_winners
        FROM moca_live_rps_entries WHERE game_id = p_game_id AND round = g.eligible_round AND result = 'win';
        UPDATE moca_live_rps_game SET status = 'closed', closed_at = now(), winner_nicknames = v_winners WHERE id = p_game_id;
        RETURN v_winners;
    ELSIF p_status = 'cancelled' AND g.status = 'open' THEN
        UPDATE moca_live_rps_game SET status = 'cancelled', closed_at = now() WHERE id = p_game_id;
    ELSIF p_status = 'archived' AND g.status IN ('closed', 'cancelled') THEN
        UPDATE moca_live_rps_game SET status = 'archived' WHERE id = p_game_id;
    ELSE
        RAISE EXCEPTION 'bad_status';
    END IF;
    RETURN NULL;
END;
$$;

-- 방송 통계: number_game_participant_count 자리에 가위바위보 참여자도 합산 (반환형 유지, 예전 방송의 숫자맞추기 기록 포함)
CREATE OR REPLACE FUNCTION public.get_moca_live_engagement_summary(p_live_id uuid)
RETURNS TABLE(peak_viewer_count integer, heart_count integer, chat_count bigint, quiz_participant_count bigint, number_game_participant_count bigint, keyword_event_participant_count bigint, unique_participant_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  with game_players as (
    select ne.user_nickname as nickname from public.moca_live_number_game_entries ne
      join public.moca_live_number_game g on g.id = ne.game_id where g.live_id = p_live_id
    union
    select re.user_nickname from public.moca_live_rps_entries re
      join public.moca_live_rps_game g on g.id = re.game_id where g.live_id = p_live_id
  )
  select
    coalesce(s.peak_viewer_count, 0),
    coalesce(s.heart_count, 0),
    (select count(*) from public.moca_live_chat_messages c where c.live_id = p_live_id),
    (select count(distinct qa.user_nickname) from public.moca_live_quiz_answers qa
       join public.moca_live_quiz q on q.id = qa.quiz_id where q.live_id = p_live_id),
    (select count(*) from game_players),
    (select count(distinct ke.user_nickname) from public.moca_live_keyword_entries ke
       join public.moca_live_keyword_event e on e.id = ke.event_id where e.live_id = p_live_id),
    (select count(distinct nickname) from (
        select qa.user_nickname as nickname from public.moca_live_quiz_answers qa
          join public.moca_live_quiz q on q.id = qa.quiz_id where q.live_id = p_live_id
        union
        select nickname from game_players
        union
        select ke.user_nickname from public.moca_live_keyword_entries ke
          join public.moca_live_keyword_event e on e.id = ke.event_id where e.live_id = p_live_id
        union
        select c.user_nickname from public.moca_live_chat_messages c where c.live_id = p_live_id
    ) all_participants)
  from public.moca_live_streams s
  where s.id = p_live_id;
$function$;
