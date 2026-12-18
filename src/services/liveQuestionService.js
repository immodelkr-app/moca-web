/**
 * liveQuestionService.js
 * 방송질문 모집 (설문형 질문 접수). 테이블 직접 접근은 막혀 있고 전부 RPC로만 다룬다.
 * (supabase/migrations/20261218_01_live_questions.sql 참고)
 */
import { supabase } from './supabaseClient';
import { getUser } from './userService';
import { getAdminToken } from './adminAuth';
import { rewardPoints } from '../lib/imCoreAuth';

export const LIVE_QUESTION_ROUTE = '/home/live-question';
// 안드로이드에서 모카 앱의 질문 화면으로 열리는 공유 링크 (api/_question-og.js)
export const SHARE_URL = 'https://immoca.kr/s/question';
export const MAX_QUESTIONS = 3; // 서버(live_question_submit)와 같은 값

// 질문을 받기 전에 공개 범위를 알리는 고정 안내 (관리자가 안내문을 바꿔도 항상 표시)
export const ADOPT_NOTICE = '채택된 질문은 유튜브 「아임모델 김대표TV」와 모카라이브에서 소개될 수 있어요.';

// 채택 포인트 (모집 문구에는 포인트를 내세우지 않고 채택 시에만 지급)
export const ADOPT_POINTS = { adopted: 2000, best: 5000 };
export const ADOPT_LABELS = { adopted: '채택', best: '베스트' };

const ERROR_MESSAGES = {
    unauthorized: '로그인 정보를 확인할 수 없어요. 다시 로그인해 주세요.',
    round_closed: '질문 모집이 마감되었어요.',
    not_eligible: '이번 모집 대상이 아니에요.',
    limit_reached: `질문은 ${MAX_QUESTIONS}개까지 보낼 수 있어요.`,
    round_open: '진행중인 모집이 있습니다. 먼저 마감한 뒤 새로 만들어 주세요.',
    bad_deadline: '마감 일시는 지금 이후여야 합니다.',
    'member not found': '작성자의 통합 포인트 계정을 찾을 수 없습니다.',
};
const toMessage = (error) => {
    const key = Object.keys(ERROR_MESSAGES).find((k) => error.message?.includes(k));
    return key ? ERROR_MESSAGES[key] : '처리하지 못했어요. 잠시 후 다시 시도해 주세요.';
};

const credentials = () => {
    const user = getUser();
    return { p_nickname: user?.nickname || '', p_hash: user?.password_hash || '' };
};

/** 진행중인 모집. 없으면 round가 null, 조회 실패면 error. */
export const fetchCurrentRound = async () => {
    if (!supabase) return { round: null, error: 'Supabase 미설정' };
    const { data, error } = await supabase.rpc('live_question_current', credentials());
    return { round: data || null, error: error ? toMessage(error) : null };
};

/** 질문 보내기. 성공하면 count = 이번 모집에 내가 보낸 질문 수 */
export const submitLiveQuestion = async ({ roundId, topic, content, showNickname }) => {
    const { data, error } = await supabase.rpc('live_question_submit', {
        ...credentials(), p_round_id: roundId, p_topic: topic, p_content: content, p_show_nickname: showNickname,
    });
    return { count: data, error: error ? toMessage(error) : null };
};

// ── 관리자 ──────────────────────────────────────────────────────

/** 모집 대상 회원인지 (서버의 _live_question_eligible과 같은 규칙) */
export const isRoundTarget = (user, grades) => {
    if ((user.user_type || 'model') !== 'model') return false;
    const grade = !user.grade || user.grade === 'BASIC' ? 'SILVER' : user.grade;
    return grades.length === 0 || grades.includes(grade);
};

export const adminFetchRounds = async () => {
    const { data, error } = await supabase.rpc('live_question_admin_list', { p_admin_key: getAdminToken() });
    return { data: data || [], error: error ? toMessage(error) : null };
};

export const adminCreateRound = async ({ title, intro, topics, grades, liveAt, closesAt }) => {
    const { error } = await supabase.rpc('live_question_admin_create', {
        p_admin_key: getAdminToken(), p_title: title, p_intro: intro, p_topics: topics, p_grades: grades,
        p_live_at: liveAt, p_closes_at: closesAt,
    });
    return { error: error ? toMessage(error) : null };
};

export const adminCloseRound = async (id) => {
    const { error } = await supabase.rpc('live_question_admin_close', { p_admin_key: getAdminToken(), p_id: id });
    return { error: error ? toMessage(error) : null };
};

/**
 * 채택 + 통합 포인트 지급. 서버가 미채택 질문만 표시하므로 포인트가 두 번 나가지 않는다.
 * 지급이 실패하면 채택 표시를 되돌려 다시 시도할 수 있게 한다.
 */
export const adminAdoptQuestion = async (id, kind) => {
    const adminKey = getAdminToken();
    const { data: masterUserId, error } = await supabase.rpc('live_question_admin_adopt', { p_admin_key: adminKey, p_id: id, p_kind: kind });
    if (error) return { error: toMessage(error) };
    if (!masterUserId) return { error: '이미 채택된 질문입니다.' };
    try {
        await rewardPoints({ masterUserId, amount: ADOPT_POINTS[kind], description: `모카 방송질문 ${ADOPT_LABELS[kind]}` });
        return { error: null };
    } catch (e) {
        const { error: undoErr } = await supabase.rpc('live_question_admin_unadopt', { p_admin_key: adminKey, p_id: id });
        return { error: `포인트 지급 실패: ${e.message}${undoErr ? ' (채택 표시 되돌리기도 실패 — 포인트 내역 확인 필요)' : ''}` };
    }
};
