import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    fetchAllMocaLiveStreams, createMocaLiveStream, updateMocaLiveStream,
    sendLivePush, sendLivePushByLiveId, deleteMocaLiveStream, goLive, stopLive, extractYoutubeVideoId, uploadMocaLiveCover,
    fetchLiveReminderSubscriberCount,
} from '../services/mocaLiveService';
import { fetchClasses } from '../services/classService';
import { fetchUsersWithoutPushToken } from '../services/pushNotificationService';
import { sendFriendtalk, sendBulkMessage } from '../services/solapiService';
import {
    fetchQuizzesForLive, createLiveQuiz, openLiveQuiz, closeLiveQuiz, archiveLiveQuiz,
    fetchCorrectAnswererNicknames, fetchQuizAnswerStats,
    fetchRpsGamesForLive, fetchRpsEntriesByRound, createRpsGame, startRpsRound, revealRpsRound, setRpsGameStatus,
    fetchServerClockOffset, RPS_EMOJI, RPS_LABEL,
    fetchKeywordEventsForLive, createKeywordEvent, cancelKeywordEvent, endKeywordEventNow, archiveKeywordEvent,
    fetchKeywordEventWinnerNicknames,
    fetchLiveChatMessages, subscribeToLiveChat, sendLiveChatMessage, clearLiveChat,
    fetchPinnedMessage, setPinnedMessage, clearPinnedMessage,
    openLiveViewerPresence, closeLiveViewerPresence,
    bumpLivePeakViewers, fetchLiveEngagementSummary,
    fetchBannedWords, addBannedWord, removeBannedWord,
    fetchAuctionsForLive, createAuction, cancelAuction, archiveAuction, finalizeAuction,
    fetchAuctionWinnerInfo, passAuctionToNext,
} from '../services/mocaLiveEngagementService';
import { grantWinnerPoints } from '../services/quizService';

const MAX_COVER_MB = 10;

// 관리자는 시청자로 집계되지 않도록 track() 없이 상태만 구독해서 인원수를 읽는다.
export const LiveViewerCount = ({ liveId }) => {
    const [count, setCount] = useState(0);

    useEffect(() => {
        if (!liveId) return;
        const channel = openLiveViewerPresence(liveId, setCount, false);
        return () => closeLiveViewerPresence(channel);
    }, [liveId]);

    // 어드민이 이 화면을 보고 있는 동안 관측된 시청자 수 중 최댓값을 "피크 시청자수"로 기록
    useEffect(() => {
        if (!liveId || count === 0) return;
        bumpLivePeakViewers(liveId, count);
    }, [liveId, count]);

    if (count === 0) return null;
    return <span className="ml-1.5 text-[10px] font-black text-[var(--moca-text-3)] align-middle">👀 {count}명</span>;
};

// 예고 카드의 "🔔 알림 받기" 신청자 수 - 방송 관심도 참고용
const ReminderSubscriberCount = ({ liveId }) => {
    const [count, setCount] = useState(0);

    useEffect(() => {
        let mounted = true;
        fetchLiveReminderSubscriberCount(liveId).then((c) => { if (mounted) setCount(c); });
        return () => { mounted = false; };
    }, [liveId]);

    if (count === 0) return null;
    return <p className="text-[10px] text-violet-500 font-bold mt-0.5">🔔 알림 신청 {count}명</p>;
};

const EMPTY_FORM = {
    title: '',
    streamType: 'youtube', // 'youtube' | 'rtmp'
    youtubeInput: '',
    playbackUrl: '',
    streamerName: '김대표',
    coverImageUrl: '',
    targetGrade: 'ALL', // 'ALL' | 'GOLD'
    classId: '', // 비어있지 않으면 해당 클래스 참석 확정자 전용
    vodUrl: '',
    scheduledAt: '', // datetime-local 문자열 (예고 카운트다운용 방송 예정 일시)
};

// UTC ISO 문자열 <-> <input type="datetime-local"> 값(로컬 시각, 초 단위 없음) 상호 변환
const isoToDatetimeLocal = (iso) => {
    if (!iso) return '';
    const d = new Date(iso);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const datetimeLocalToIso = (value) => (value ? new Date(value).toISOString() : null);

// 커버 썸네일 업로더 - jpg/png 파일을 바로 올리거나, URL을 직접 붙여넣을 수도 있음
const CoverUploader = ({ value, onChange, onError }) => {
    const [uploading, setUploading] = useState(false);
    const fileInputRef = useRef(null);

    const handleFile = async (file) => {
        if (!file) return;
        if (!file.type.startsWith('image/')) { onError('이미지 파일(jpg, png 등)만 업로드 가능합니다.'); return; }
        if (file.size > MAX_COVER_MB * 1024 * 1024) { onError(`최대 ${MAX_COVER_MB}MB까지 업로드 가능합니다.`); return; }

        setUploading(true);
        const { url, error } = await uploadMocaLiveCover(file);
        setUploading(false);
        if (error) { onError('업로드 실패: ' + (error.message || '')); return; }
        onChange(url);
    };

    return (
        <div>
            <label className="text-[11px] font-bold text-[var(--moca-text-3)]">커버 이미지 (선택, 비우면 유튜브 썸네일 사용)</label>
            <div className="flex gap-2 mt-1 items-start">
                <div className="relative w-24 h-16 rounded-lg overflow-hidden bg-gray-100 border border-[var(--moca-border)] flex-shrink-0 flex items-center justify-center">
                    {value ? (
                        <img src={value} alt="" className="w-full h-full object-cover" />
                    ) : (
                        <span className="text-[10px] text-[var(--moca-text-3)]">미리보기</span>
                    )}
                    {uploading && <div className="absolute inset-0 bg-black/50 flex items-center justify-center"><div className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" /></div>}
                </div>
                <div className="flex-1 space-y-1.5">
                    <button
                        type="button"
                        onClick={() => !uploading && fileInputRef.current?.click()}
                        disabled={uploading}
                        className="w-full py-2 rounded-xl border border-dashed border-[var(--moca-border)] text-[11px] font-bold text-[var(--moca-text-3)] disabled:opacity-50"
                    >
                        {uploading ? '업로드 중...' : '📷 jpg/png 파일 선택'}
                    </button>
                    <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="hidden"
                        onChange={(e) => handleFile(e.target.files?.[0])}
                    />
                    <input
                        value={value}
                        onChange={(e) => onChange(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-[var(--moca-border)] text-[11px]"
                        placeholder="또는 이미지 URL 직접 입력"
                    />
                </div>
            </div>
        </div>
    );
};

const PushResultBadge = ({ result, solapiResult }) => {
    if (!result && !solapiResult) return null;
    return (
        <div className="mt-1.5 space-y-0.5">
            {result && (
                result.success ? (
                    <p className="text-[11px] font-bold text-emerald-600">
                        📲 앱 푸시 · 성공 {result.successCount}건 / 실패 {result.failCount}건
                    </p>
                ) : (
                    <p className="text-[11px] font-bold text-red-500">📲 앱 푸시 발송 실패: {result.error}</p>
                )
            )}
            {solapiResult && (
                solapiResult.success ? (
                    <p className="text-[11px] font-bold text-emerald-600">
                        💬 카카오톡/문자(앱 미설치·푸시 미허용 회원) · {solapiResult.count}명 발송
                    </p>
                ) : (
                    <p className="text-[11px] font-bold text-red-500">💬 카카오톡/문자 발송 실패: {solapiResult.error}</p>
                )
            )}
        </div>
    );
};

const EMPTY_QUIZ_FORM = { question: '', options: ['', ''] };

// 라이브 중 실시간 퀴즈 관리 - 문제 등록/시작/마감(정답 확정+채점)/정답자 포인트 지급.
const AdminMocaLiveQuizPanel = ({ liveId, streamerName }) => {
    const [quizzes, setQuizzes] = useState([]);
    const [loading, setLoading] = useState(true);
    const [form, setForm] = useState(EMPTY_QUIZ_FORM);
    const [saving, setSaving] = useState(false);
    const [msg, setMsg] = useState('');
    const [statsByQuiz, setStatsByQuiz] = useState({});
    const [closingQuizId, setClosingQuizId] = useState(null);
    const [correctChoice, setCorrectChoice] = useState(null);
    const [grantingQuizId, setGrantingQuizId] = useState(null);
    const [grantAmount, setGrantAmount] = useState('100');

    const load = async () => {
        setLoading(true);
        const data = await fetchQuizzesForLive(liveId);
        setQuizzes(data);
        setLoading(false);

        const closedIds = data.filter((q) => q.status !== 'draft').map((q) => q.id);
        const statsEntries = await Promise.all(
            closedIds.map(async (id) => [id, await fetchQuizAnswerStats(id)])
        );
        setStatsByQuiz(Object.fromEntries(statsEntries));
    };

    useEffect(() => { load(); }, [liveId]);

    const flash = (text) => { setMsg(text); setTimeout(() => setMsg(''), 3000); };

    const updateOption = (idx, value) => {
        setForm((f) => ({ ...f, options: f.options.map((o, i) => (i === idx ? value : o)) }));
    };

    const addOption = () => {
        if (form.options.length >= 4) return;
        setForm((f) => ({ ...f, options: [...f.options, ''] }));
    };

    const removeOption = (idx) => {
        if (form.options.length <= 2) return;
        setForm((f) => ({ ...f, options: f.options.filter((_, i) => i !== idx) }));
    };

    const handleCreate = async () => {
        const question = form.question.trim();
        const options = form.options.map((o) => o.trim()).filter(Boolean);
        if (!question) { flash('문제를 입력해주세요.'); return; }
        if (options.length < 2) { flash('보기를 2개 이상 입력해주세요.'); return; }

        setSaving(true);
        const { error } = await createLiveQuiz(liveId, question, options);
        setSaving(false);
        if (error) { flash('등록 실패: ' + (error.message || '')); return; }

        setForm(EMPTY_QUIZ_FORM);
        flash('퀴즈가 등록되었습니다. "퀴즈 시작"을 눌러 시청자에게 노출하세요.');
        await load();
    };

    const handleOpen = async (quiz) => {
        if (!window.confirm(`'${quiz.question}' 퀴즈를 시작할까요?\n진행 중인 다른 퀴즈는 자동으로 마감됩니다.`)) return;
        const { error } = await openLiveQuiz(quiz.id, liveId);
        if (error) { flash('시작 실패: ' + (error.message || '')); return; }
        flash('🎮 퀴즈가 시작되었습니다. 설명이 채팅·고정 댓글에 올라갔어요. 앱 알림은 카드의 "🔔 알림 보내기"로 따로 보내세요.');
        await announceGameToViewers(
            liveId,
            streamerName,
            `🎮 객관식 퀴즈 진행 중! "${quiz.question}" 보기 중 정답을 골라 눌러 주세요. 한 번만 선택할 수 있어요!`
        );
        await load();
    };

    const handleSendPush = async (quiz) => {
        if (!window.confirm('참여 유도 앱 푸시 알림을 보낼까요? (클래스 전용 방송이면 참석 확정자에게만 발송됩니다)')) return;
        try {
            await sendLivePushByLiveId(liveId, {
                title: '🎮 지금 라이브에서 퀴즈가 진행 중이에요!',
                body: quiz.question,
                route: '/home/dashboard',
            });
            flash('🔔 앱 알림을 보냈습니다.');
        } catch (e) {
            console.warn('[AdminMocaLive] 퀴즈 알림 실패:', e);
            flash('알림 발송 실패');
        }
    };

    const startClosing = (quiz) => {
        setClosingQuizId(quiz.id);
        setCorrectChoice(null);
    };

    const handleConfirmClose = async (quiz) => {
        if (correctChoice === null) { flash('정답을 선택해주세요.'); return; }
        const { error } = await closeLiveQuiz(quiz.id, correctChoice);
        if (error) { flash('마감 실패: ' + (error.message || '')); return; }
        setClosingQuizId(null);
        flash('✅ 정답이 확정되었습니다. 시청자에게 결과가 표시됩니다.');
        await load();
    };

    const handleGrantPoints = async (quiz) => {
        const amount = Number(grantAmount);
        if (!amount || amount <= 0) { flash('지급할 포인트 수를 입력해주세요.'); return; }

        const nicknames = await fetchCorrectAnswererNicknames(quiz.id);
        if (nicknames.length === 0) { flash('정답을 맞춘 시청자가 없습니다.'); return; }
        if (!window.confirm(`정답자 ${nicknames.length}명에게 ${amount}P씩 지급할까요?`)) return;

        setGrantingQuizId(quiz.id);
        const results = await grantWinnerPoints(nicknames, amount, `모카TV 라이브 퀴즈 정답 (${quiz.question})`);
        setGrantingQuizId(null);

        const successCount = results.filter((r) => r.success).length;
        flash(`포인트 지급 완료: 성공 ${successCount}건 / 실패 ${results.length - successCount}건`);
    };

    // 시청자 화면에서 내리기(보관) - 응답 기록/포인트 지급 이력은 그대로 남는다.
    // 방송을 껐다 켜도 지난 퀴즈 결과가 다시 노출되는 걸 막기 위해 다음 퀴즈 전 눌러준다.
    const handleArchive = async (quiz) => {
        if (!window.confirm('이 퀴즈를 시청자 화면에서 내릴까요? (응답 기록은 어드민에 그대로 남습니다)')) return;
        const { error } = await archiveLiveQuiz(quiz.id);
        if (error) { flash('보관 실패: ' + (error.message || '')); return; }
        flash('🗄 시청자 화면에서 내려갔습니다.');
        await load();
    };

    return (
        <div className="bg-[var(--moca-surface-2)] rounded-2xl p-5 lg:p-6 mt-3">
            <p className="text-[14px] font-black text-[var(--moca-text)] mb-4">🎮 실시간 퀴즈 관리</p>

            {msg && (
                <div className="mb-4 px-4 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 text-[12px] font-bold">
                    {msg}
                </div>
            )}

            <div className="bg-white rounded-2xl p-4 lg:p-5 mb-4 space-y-3">
                <input
                    value={form.question}
                    onChange={(e) => setForm((f) => ({ ...f, question: e.target.value }))}
                    placeholder="문제를 입력하세요 (예: 오늘 방송에서 소개한 브랜드는?)"
                    className="w-full px-4 py-2.5 rounded-lg border border-[var(--moca-border)] text-[13px]"
                />
                {form.options.map((opt, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                        <input
                            value={opt}
                            onChange={(e) => updateOption(idx, e.target.value)}
                            placeholder={`보기 ${idx + 1}`}
                            className="flex-1 px-4 py-2 rounded-lg border border-[var(--moca-border)] text-[13px]"
                        />
                        {form.options.length > 2 && (
                            <button onClick={() => removeOption(idx)} className="text-[11px] text-[var(--moca-text-3)] font-bold px-1.5">삭제</button>
                        )}
                    </div>
                ))}
                <div className="flex items-center justify-between pt-1.5">
                    <button
                        onClick={addOption}
                        disabled={form.options.length >= 4}
                        className="text-[12px] font-bold text-[var(--moca-primary)] disabled:opacity-30"
                    >
                        + 보기 추가 (최대 4개)
                    </button>
                    <button
                        onClick={handleCreate}
                        disabled={saving}
                        className="px-4 py-2 rounded-lg bg-[var(--moca-primary)] text-white text-[12px] font-black disabled:opacity-50"
                    >
                        {saving ? '등록 중...' : '퀴즈 등록'}
                    </button>
                </div>
            </div>

            {loading ? (
                <p className="text-[12px] text-[var(--moca-text-3)] font-bold py-5 text-center">불러오는 중...</p>
            ) : quizzes.length === 0 ? (
                <p className="text-[12px] text-[var(--moca-text-3)] font-bold py-5 text-center">등록된 퀴즈가 없습니다.</p>
            ) : (
                <div className="space-y-3">
                    {quizzes.map((q) => {
                        const stats = statsByQuiz[q.id];
                        return (
                            <div key={q.id} className="bg-white rounded-2xl p-4 lg:p-5">
                                <div className="flex items-start justify-between gap-3 mb-2">
                                    <p className="text-[13.5px] font-bold text-[var(--moca-text)] flex-1">{q.question}</p>
                                    <span className={`flex-shrink-0 px-2.5 py-1 rounded-full text-[10px] font-black ${
                                        q.status === 'open' ? 'bg-red-100 text-red-700'
                                        : q.status === 'closed' ? 'bg-gray-100 text-gray-500'
                                        : q.status === 'archived' ? 'bg-slate-100 text-slate-400'
                                        : 'bg-amber-100 text-amber-700'
                                    }`}>
                                        {q.status === 'open' ? '🔴 진행 중' : q.status === 'closed' ? '마감' : q.status === 'archived' ? '🗄 보관됨' : '대기(초안)'}
                                    </span>
                                </div>

                                <div className="flex flex-wrap gap-1.5 mb-3">
                                    {(q.options || []).map((opt, idx) => (
                                        <span
                                            key={idx}
                                            className={`px-2.5 py-1 rounded-md text-[11px] font-bold border ${
                                                q.status === 'closed' && q.correct_option_index === idx
                                                    ? 'border-emerald-400 bg-emerald-50 text-emerald-700'
                                                    : 'border-[var(--moca-border)] text-[var(--moca-text-3)]'
                                            }`}
                                        >
                                            {opt}{stats?.byOption?.[idx] ? ` (${stats.byOption[idx]})` : ''}
                                        </span>
                                    ))}
                                </div>

                                {closingQuizId === q.id ? (
                                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--moca-border)] mt-2">
                                        <span className="text-[11px] font-bold text-[var(--moca-text-3)]">정답 선택:</span>
                                        {(q.options || []).map((opt, idx) => (
                                            <button
                                                key={idx}
                                                onClick={() => setCorrectChoice(idx)}
                                                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border ${correctChoice === idx ? 'border-emerald-500 bg-emerald-50 text-emerald-700' : 'border-[var(--moca-border)] text-[var(--moca-text-3)]'}`}
                                            >
                                                {opt}
                                            </button>
                                        ))}
                                        <button onClick={() => handleConfirmClose(q)} className="ml-auto text-[11px] font-black text-emerald-600">확정</button>
                                        <button onClick={() => setClosingQuizId(null)} className="text-[11px] font-bold text-[var(--moca-text-3)]">취소</button>
                                    </div>
                                ) : (
                                    <div className="flex items-center gap-3 flex-wrap pt-2 border-t border-[var(--moca-border)] mt-2">
                                        {q.status !== 'open' && (
                                            <button onClick={() => handleOpen(q)} className="text-[12px] font-black text-red-500">
                                                {q.status === 'draft' ? '▶ 퀴즈 시작' : '↻ 다시 시작'}
                                            </button>
                                        )}
                                        {q.status === 'open' && (
                                            <button onClick={() => handleSendPush(q)} className="text-[12px] font-black text-violet-600">🔔 알림 보내기</button>
                                        )}
                                        {q.status === 'open' && (
                                            <button onClick={() => startClosing(q)} className="text-[12px] font-black text-[var(--moca-primary)]">🔒 정답 확정 & 마감</button>
                                        )}
                                        {q.status === 'closed' && (
                                            <>
                                                <input
                                                    value={grantAmount}
                                                    onChange={(e) => setGrantAmount(e.target.value)}
                                                    type="number"
                                                    className="w-20 px-2.5 py-1.5 rounded-lg border border-[var(--moca-border)] text-[11px]"
                                                />
                                                <span className="text-[11px] text-[var(--moca-text-3)]">P씩</span>
                                                <button
                                                    onClick={() => handleGrantPoints(q)}
                                                    disabled={grantingQuizId === q.id}
                                                    className="text-[12px] font-black text-amber-600 disabled:opacity-40"
                                                >
                                                    {grantingQuizId === q.id ? '지급 중...' : '🎁 정답자 포인트 지급'}
                                                </button>
                                                <button onClick={() => handleArchive(q)} className="text-[12px] font-black text-slate-400 hover:text-slate-600">
                                                    🗄 내리기
                                                </button>
                                            </>
                                        )}
                                    </div>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
};

// 게임 시작 시 시청자에게 설명을 알리는 공통 처리: 운영자 채팅으로 올리고 고정 댓글에도 건다.
// (고정 댓글은 라이브당 1건이라 기존 고정 댓글은 교체됨. 앱 푸시 알림은 여기서 보내지 않고
// 게임 카드의 "🔔 알림 보내기" 버튼으로 운영자가 따로 수동 발송한다.)
const announceGameToViewers = async (liveId, hostName, text) => {
    const author = hostName || '김대표';
    await Promise.all([
        sendLiveChatMessage(liveId, author, text, { isHost: true }),
        setPinnedMessage(liveId, text, author),
    ]);
};

const RPS_ADMIN_ERRORS = {
    already_open: '이미 진행 중인 가위바위보가 있습니다.',
    not_closed_yet: '아직 마감 전이에요. 1초 뒤 다시 눌러주세요.',
    not_ready: '먼저 한 라운드 이상 결과를 공개해야 발표할 수 있어요.',
    unauthorized: '관리자 로그인이 만료됐어요. 다시 로그인해주세요.',
};
const rpsErr = (error) => {
    const key = Object.keys(RPS_ADMIN_ERRORS).find((k) => error?.message?.includes(k));
    return key ? RPS_ADMIN_ERRORS[key] : (error?.message || '실패');
};

// 가위바위보 서바이벌 관리 - 게임 열기 → [라운드 시작](10초) → 마감 후 김대표 손 선택 → 생존자가 목표 인원 이하면 당첨 발표.
const AdminMocaLiveRpsPanel = ({ liveId, streamerName }) => {
    const [games, setGames] = useState([]);
    const [entries, setEntries] = useState({}); // 진행 중 게임의 { [round]: entries[] }
    const [form, setForm] = useState({ prizeLabel: '', winnerTarget: '2' });
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState('');
    const [remainingSec, setRemainingSec] = useState(0);
    const [grantAmount, setGrantAmount] = useState('');
    const [grantingGameId, setGrantingGameId] = useState(null);
    const offsetRef = useRef(0);

    const openGame = games.find((g) => g.status === 'open');

    const load = async () => {
        const data = await fetchRpsGamesForLive(liveId);
        setGames(data);
        const open = data.find((g) => g.status === 'open');
        setEntries(open ? await fetchRpsEntriesByRound(open.id) : {});
    };

    useEffect(() => {
        fetchServerClockOffset().then((o) => { offsetRef.current = o; });
        load();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [liveId]);

    // 진행 중에는 참여 인원을 실시간에 가깝게 보여주기 위해 짧게 폴링
    useEffect(() => {
        if (!openGame) return;
        const poll = setInterval(load, 1500);
        return () => clearInterval(poll);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [openGame?.id]);

    const picking = openGame?.round_status === 'picking';
    useEffect(() => {
        if (!picking) return;
        const tick = () => setRemainingSec(Math.max(0, Math.ceil(
            (new Date(openGame.round_closes_at).getTime() - (Date.now() + offsetRef.current)) / 1000
        )));
        tick();
        const timer = setInterval(tick, 200);
        return () => clearInterval(timer);
    }, [picking, openGame?.round_closes_at]);

    const flash = (text) => { setMsg(text); setTimeout(() => setMsg(''), 4000); };

    const run = async (fn) => {
        if (busy) return;
        setBusy(true);
        try { await fn(); } finally { setBusy(false); await load(); }
    };

    const handleCreate = () => run(async () => {
        const target = Math.max(1, Number(form.winnerTarget) || 2);
        const prize = form.prizeLabel.trim();
        const { error } = await createRpsGame(liveId, prize, target);
        if (error) { flash('열기 실패: ' + rpsErr(error)); return; }
        setForm({ prizeLabel: '', winnerTarget: '2' });
        await announceGameToViewers(
            liveId,
            streamerName,
            `✊✌️✋ 김대표와 가위바위보 대결! 라운드마다 10초 안에 하나를 고르세요. 이기면 다음 라운드, 지거나 비기면 탈락! 최종 ${target}명까지 살아남으면 당첨!${prize ? ` 🎁 ${prize}` : ''}`
        );
        flash('게임이 열렸어요. [라운드 시작]을 누르면 10초 카운트다운이 시작됩니다.');
    });

    const handleStartRound = () => run(async () => {
        const { data, error } = await startRpsRound(openGame.id);
        if (error || !data) flash('라운드 시작 실패: ' + rpsErr(error));
    });

    const handleReveal = (pick) => run(async () => {
        const { data, error } = await revealRpsRound(openGame.id, pick);
        if (error) { flash('공개 실패: ' + rpsErr(error)); return; }
        const r = data?.[0];
        if (r && r.survivors === 0) flash(`전원 탈락(참여 ${r.participants}명) → 무효! 같은 멤버로 다시 라운드를 시작하세요.`);
    });

    const handleFinish = () => run(async () => {
        if (!window.confirm(`현재 생존자 ${openGame.survivor_count}명을 최종 당첨자로 발표할까요?`)) return;
        const { data: winners, error } = await setRpsGameStatus(openGame.id, 'closed');
        if (error) { flash('발표 실패: ' + rpsErr(error)); return; }
        await sendLiveChatMessage(liveId, streamerName || '김대표', `🏆 가위바위보 최종 승자: ${(winners || []).join(', ')}! 축하합니다 🎉`, { isHost: true });
        flash('당첨자를 발표했어요. 아래에서 포인트를 지급할 수 있어요.');
    });

    const handleCancel = () => run(async () => {
        if (!window.confirm('진행 중인 가위바위보를 취소할까요?')) return;
        const { error } = await setRpsGameStatus(openGame.id, 'cancelled');
        if (error) flash('취소 실패: ' + rpsErr(error));
    });

    const handleArchive = (game) => run(async () => {
        const { error } = await setRpsGameStatus(game.id, 'archived');
        if (error) flash('내리기 실패: ' + rpsErr(error));
    });

    const handleSendPush = async () => {
        if (!window.confirm('참여 유도 앱 푸시 알림을 보낼까요? (클래스 전용 방송이면 참석 확정자에게만 발송됩니다)')) return;
        try {
            await sendLivePushByLiveId(liveId, {
                title: '✊ 지금 라이브에서 김대표와 가위바위보 대결 중!',
                body: '라이브에 들어와서 김대표를 이겨보세요!',
                route: '/home/dashboard',
            });
            flash('🔔 앱 알림을 보냈습니다.');
        } catch (e) {
            console.warn('[AdminMocaLive] 가위바위보 알림 실패:', e);
            flash('알림 발송 실패');
        }
    };

    const handleGrantPoints = async (game) => {
        const amount = Number(grantAmount);
        const winners = game.winner_nicknames || [];
        if (!amount || amount <= 0) { flash('지급할 포인트를 입력해주세요.'); return; }
        if (winners.length === 0) { flash('당첨자가 없습니다.'); return; }
        if (!window.confirm(`당첨자 ${winners.length}명에게 ${amount.toLocaleString()}P씩 지급할까요?`)) return;
        setGrantingGameId(game.id);
        const results = await grantWinnerPoints(winners, amount, '모카TV 가위바위보 당첨');
        setGrantingGameId(null);
        const ok = results.filter((r) => r.success).length;
        flash(`포인트 지급: 성공 ${ok}건 / 실패 ${results.length - ok}건`);
    };

    const roundEntries = openGame ? (entries[openGame.round] || []) : [];
    const survivors = openGame?.eligible_round ? (entries[openGame.eligible_round] || []).filter((e) => e.result === 'win') : [];
    const canFinish = openGame?.round_status === 'revealed' && openGame.eligible_round > 0;
    const shouldFinish = canFinish && openGame.survivor_count <= openGame.winner_target;
    const handBtn = 'flex-1 py-4 rounded-2xl text-[30px] leading-none bg-white border-2 border-[var(--moca-border)] hover:border-[var(--moca-primary)] disabled:opacity-30';

    return (
        <div className="bg-[var(--moca-surface-2)] rounded-2xl p-5 lg:p-6 mt-3">
            <p className="text-[14px] font-black text-[var(--moca-text)] mb-4">✊ 가위바위보 관리</p>

            {msg && (
                <div className="mb-4 px-4 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 text-[12px] font-bold">{msg}</div>
            )}

            {!openGame ? (
                <div className="bg-white rounded-2xl p-4 lg:p-5 mb-4 space-y-3">
                    <div className="flex items-center gap-2">
                        <input
                            value={form.prizeLabel}
                            onChange={(e) => setForm((f) => ({ ...f, prizeLabel: e.target.value }))}
                            placeholder="경품 설명 (선택, 예: 스타벅스 기프티콘)"
                            className="flex-1 px-4 py-2.5 rounded-lg border border-[var(--moca-border)] text-[13px]"
                        />
                        <span className="text-[11px] text-[var(--moca-text-3)]">최종</span>
                        <input
                            value={form.winnerTarget}
                            onChange={(e) => setForm((f) => ({ ...f, winnerTarget: e.target.value }))}
                            type="number"
                            min="1"
                            className="w-16 px-3 py-2.5 rounded-lg border border-[var(--moca-border)] text-[13px]"
                        />
                        <span className="text-[11px] text-[var(--moca-text-3)]">명</span>
                    </div>
                    <button onClick={handleCreate} disabled={busy} className="w-full py-3 rounded-lg bg-[var(--moca-primary)] text-white text-[13px] font-black disabled:opacity-50">
                        ✊ 가위바위보 게임 열기
                    </button>
                </div>
            ) : (
                <div className="bg-white rounded-2xl p-4 lg:p-5 mb-4 space-y-4">
                    <div className="flex items-center justify-between">
                        <p className="text-[13.5px] font-black text-[var(--moca-text)]">
                            {openGame.round > 0 ? `${openGame.round}라운드` : '대기 중'}
                            <span className="text-[var(--moca-text-3)] font-bold"> · 생존 {openGame.survivor_count ?? '-'}명 · 최종 목표 {openGame.winner_target}명</span>
                        </p>
                        {openGame.prize_label && <span className="text-[11px] font-bold text-[var(--moca-text-3)]">🎁 {openGame.prize_label}</span>}
                    </div>

                    {picking ? (
                        <>
                            <div className="text-center">
                                <p className="text-[40px] font-black text-red-500 leading-none tabular-nums">{remainingSec > 0 ? remainingSec : '마감'}</p>
                                <p className="text-[12px] font-bold text-[var(--moca-text-3)] mt-1">선택한 사람 {roundEntries.length}명</p>
                            </div>
                            <div>
                                <p className="text-[12px] font-black text-[var(--moca-text)] mb-2">
                                    {remainingSec > 0 ? '마감되면 김대표 손을 고르세요' : '👇 김대표 손을 고르세요'}
                                </p>
                                <div className="flex gap-2">
                                    {['scissors', 'rock', 'paper'].map((p) => (
                                        <button key={p} onClick={() => handleReveal(p)} disabled={busy || remainingSec > 0} className={handBtn}>
                                            {RPS_EMOJI[p]}<span className="block text-[11px] font-black text-[var(--moca-text-2)] mt-1">{RPS_LABEL[p]}</span>
                                        </button>
                                    ))}
                                </div>
                            </div>
                        </>
                    ) : (
                        <>
                            {openGame.round_status === 'revealed' && (
                                <div className="rounded-xl bg-[var(--moca-bg)] px-4 py-3 text-[12.5px] font-bold text-[var(--moca-text)]">
                                    김대표 {RPS_EMOJI[openGame.host_pick]} · 참여 {openGame.last_round_participants}명 →{' '}
                                    {openGame.last_round_survivors === 0
                                        ? <span className="text-red-500">전원 탈락, 무효 (같은 멤버로 다시)</span>
                                        : <>생존 <span className="text-emerald-600">{openGame.last_round_survivors}명</span></>}
                                    {survivors.length > 0 && survivors.length <= 30 && (
                                        <p className="text-[11.5px] text-[var(--moca-text-2)] mt-1.5">생존자: {survivors.map((e) => e.user_nickname).join(', ')}</p>
                                    )}
                                </div>
                            )}
                            <div className="flex gap-2">
                                <button
                                    onClick={handleStartRound}
                                    disabled={busy}
                                    className={`flex-1 py-3 rounded-lg text-[13px] font-black disabled:opacity-50 ${shouldFinish ? 'bg-white border border-[var(--moca-border)] text-[var(--moca-text-2)]' : 'bg-[var(--moca-primary)] text-white'}`}
                                >
                                    ▶ {openGame.round + 1}라운드 시작 (10초)
                                </button>
                                {canFinish && (
                                    <button
                                        onClick={handleFinish}
                                        disabled={busy}
                                        className={`flex-1 py-3 rounded-lg text-[13px] font-black disabled:opacity-50 ${shouldFinish ? 'bg-amber-500 text-white' : 'bg-white border border-amber-300 text-amber-600'}`}
                                    >
                                        🏆 당첨 발표 (생존 {openGame.survivor_count}명)
                                    </button>
                                )}
                            </div>
                            {canFinish && !shouldFinish && (
                                <p className="text-[11px] font-bold text-[var(--moca-text-3)]">생존자가 목표({openGame.winner_target}명)보다 많아요. 다음 라운드를 진행하세요.</p>
                            )}
                        </>
                    )}

                    <div className="flex items-center gap-3 pt-2 border-t border-[var(--moca-border)]">
                        <button onClick={handleSendPush} className="text-[12px] font-black text-violet-600">🔔 알림 보내기</button>
                        <button onClick={handleCancel} disabled={busy} className="text-[12px] font-black text-[var(--moca-text-3)]">🚫 게임 취소</button>
                    </div>
                </div>
            )}

            {games.filter((g) => g.status !== 'open').length > 0 && (
                <div className="space-y-3">
                    {games.filter((g) => g.status !== 'open').map((g) => (
                        <div key={g.id} className="bg-white rounded-2xl p-4">
                            <div className="flex items-start justify-between gap-3 mb-2">
                                <p className="text-[13px] font-bold text-[var(--moca-text)]">
                                    {g.status === 'cancelled' ? '취소됨' : `🏆 ${(g.winner_nicknames || []).join(', ') || '당첨자 없음'}`}
                                    <span className="text-[var(--moca-text-3)]"> · {g.round}라운드{g.prize_label ? ` · ${g.prize_label}` : ''}</span>
                                </p>
                                <span className="flex-shrink-0 px-2.5 py-1 rounded-full text-[10px] font-black bg-gray-100 text-gray-500">
                                    {g.status === 'closed' ? '발표됨' : g.status === 'archived' ? '🗄 보관됨' : '취소됨'}
                                </span>
                            </div>
                            <div className="flex items-center gap-3 flex-wrap">
                                {(g.winner_nicknames || []).length > 0 && (
                                    <>
                                        <input
                                            value={grantAmount}
                                            onChange={(e) => setGrantAmount(e.target.value)}
                                            type="number"
                                            placeholder="포인트"
                                            className="w-24 px-2.5 py-1.5 rounded-lg border border-[var(--moca-border)] text-[11px]"
                                        />
                                        <span className="text-[11px] text-[var(--moca-text-3)]">P씩</span>
                                        <button
                                            onClick={() => handleGrantPoints(g)}
                                            disabled={grantingGameId === g.id}
                                            className="text-[12px] font-black text-amber-600 disabled:opacity-40"
                                        >
                                            {grantingGameId === g.id ? '지급 중...' : '🎁 당첨자 포인트 지급'}
                                        </button>
                                    </>
                                )}
                                {['closed', 'cancelled'].includes(g.status) && (
                                    <button onClick={() => handleArchive(g)} className="text-[12px] font-black text-slate-400 hover:text-slate-600">🗄 내리기</button>
                                )}
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
};

const EMPTY_AUCTION_FORM = { productName: '', startPrice: '5000', minIncrement: '500', durationSec: '60', maxExtensions: '2', maxPrice: '' };

// 경매 관리 - 상품/시작가/입찰단위/시간을 정해 시작하면 즉시 시청자에게 노출. 마감·당첨자 확정은 서버가 한다.
// (결제 연결은 2단계 - 지금은 낙찰자에게 운영자가 직접 안내)
const AdminMocaLiveAuctionPanel = ({ liveId, streamerName }) => {
    const [auctions, setAuctions] = useState([]);
    const [loading, setLoading] = useState(true);
    const [form, setForm] = useState(EMPTY_AUCTION_FORM);
    const [saving, setSaving] = useState(false);
    const [msg, setMsg] = useState('');

    const load = async () => {
        // 시간이 지난 open 경매는 서버에 마감 확정을 요청한 뒤 목록을 읽는다
        const first = await fetchAuctionsForLive(liveId);
        const expired = first.filter((a) => a.status === 'open' && new Date(a.ends_at).getTime() <= Date.now());
        if (expired.length) await Promise.all(expired.map((a) => finalizeAuction(a.id)));
        setAuctions(expired.length ? await fetchAuctionsForLive(liveId) : first);
        setLoading(false);
    };

    useEffect(() => {
        load();
        const poll = setInterval(load, 3000);
        return () => clearInterval(poll);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [liveId]);

    const flash = (text) => { setMsg(text); setTimeout(() => setMsg(''), 3500); };
    const hasOpen = auctions.some((a) => a.status === 'open');
    const won = (n) => `${Number(n).toLocaleString('ko-KR')}원`;

    const handleStart = async () => {
        const startPrice = Number(form.startPrice);
        const minIncrement = Number(form.minIncrement);
        const durationSec = Number(form.durationSec);
        const maxExtensions = Number(form.maxExtensions);
        if (!form.productName.trim()) { flash('상품명을 입력해주세요.'); return; }
        if (!Number.isInteger(startPrice) || startPrice <= 0) { flash('시작가를 올바르게 입력해주세요.'); return; }
        if (!Number.isInteger(minIncrement) || minIncrement <= 0) { flash('최소 입찰 단위를 올바르게 입력해주세요.'); return; }
        if (!Number.isInteger(durationSec) || durationSec < 10) { flash('경매 시간은 10초 이상이어야 합니다.'); return; }
        if (!Number.isInteger(maxExtensions) || maxExtensions < 0) { flash('연장 횟수를 올바르게 입력해주세요.'); return; }
        const maxPrice = form.maxPrice.trim() === '' ? null : Number(form.maxPrice);
        if (maxPrice !== null && (!Number.isInteger(maxPrice) || maxPrice <= startPrice)) { flash('상한가는 시작가보다 큰 숫자여야 합니다. (상한가 없이 하려면 비워두세요)'); return; }
        if (hasOpen) { flash('이미 진행 중인 경매가 있습니다. 먼저 취소하거나 마감을 기다려주세요.'); return; }

        setSaving(true);
        const productName = form.productName.trim();
        const { error } = await createAuction(liveId, { productName, startPrice, minIncrement, durationSec, maxExtensions, maxPrice });
        setSaving(false);
        if (error) { flash('시작 실패: ' + (error.message || '')); return; }

        setForm(EMPTY_AUCTION_FORM);
        flash('🔨 경매가 시작되었습니다. 설명이 채팅·고정 댓글에 올라갔어요.');
        await announceGameToViewers(
            liveId,
            streamerName,
            `🔨 경매 시작! [${productName}] ${won(startPrice)}부터, ${durationSec}초 동안 진행돼요. 가장 높은 금액을 입찰하면 낙찰! 마감 직전 입찰하면 시간이 연장됩니다.${maxPrice ? ` 상한가 ${won(maxPrice)} 입찰 시 즉시 낙찰!` : ''}`
        );
        await load();
    };

    const handleCancel = async (a) => {
        if (!window.confirm('진행 중인 경매를 취소할까요? (낙찰자 없이 종료됩니다)')) return;
        const { error } = await cancelAuction(a.id);
        if (error) { flash('취소 실패: ' + (error.message || '')); return; }
        flash('경매가 취소되었습니다.');
        await load();
    };

    const handleArchive = async (a) => {
        if (!window.confirm('이 경매를 시청자 화면에서 내릴까요? (낙찰 기록은 어드민에 그대로 남습니다)')) return;
        const { error } = await archiveAuction(a.id);
        if (error) { flash('보관 실패: ' + (error.message || '')); return; }
        flash('🗄 시청자 화면에서 내려갔습니다.');
        await load();
    };

    // 낙찰자에게 결제 안내 문자 (앱을 이탈한 경우 대비). 낙찰자 연락처는 서버가 관리자 확인 후 내려준다.
    const handleNotifyWinner = async (a) => {
        const { data, error } = await fetchAuctionWinnerInfo(a.id);
        if (error || !data?.phone) { flash('낙찰자 연락처를 찾을 수 없습니다.'); return; }
        if (!window.confirm(`${data.nickname}님(${data.phone})에게 결제 안내 문자를 보낼까요?`)) return;
        const left = Math.max(0, Math.round((new Date(data.deadline).getTime() - Date.now()) / 60000));
        try {
            await sendBulkMessage([data.phone], `[아임모델 모카] 경매 낙찰을 축하드려요! 🎉
[${a.product_name}] ${won(data.price)}
결제 가능 시간이 약 ${left}분 남았어요. 모카 앱 방송 화면에서 결제해주세요.
https://immoca.kr/open-app?path=home/dashboard%3FopenLive%3D1`);
            flash('📩 결제 안내 문자를 보냈습니다.');
        } catch (e) { flash('문자 발송 실패: ' + (e.message || '')); }
    };

    const handlePass = async (a) => {
        if (!window.confirm('현재 낙찰자를 건너뛰고 차순위 입찰자에게 넘길까요? (차순위자에게 30분 결제기한이 새로 주어집니다)')) return;
        const { data, error } = await passAuctionToNext(a.id);
        if (error) { flash('넘기기 실패: ' + (error.message || '')); return; }
        flash(data?.next ? `차순위 ${data.nickname}님(${won(data.price)})에게 넘겼습니다.` : '남은 입찰자가 없어 유찰 처리되었습니다.');
        await load();
    };

    const PAY_LABEL = { awaiting: '💳 결제 대기', paid: '✅ 결제 완료', passed: '유찰(차순위 없음)', cancelled: '결제 취소됨' };

    const inputCls = 'px-3 py-2.5 rounded-lg border border-[var(--moca-border)] text-[13px]';

    return (
        <div className="bg-[var(--moca-surface-2)] rounded-2xl p-5 lg:p-6 mt-3">
            <p className="text-[14px] font-black text-[var(--moca-text)] mb-4">🔨 경매 관리</p>

            {msg && (
                <div className="mb-4 px-4 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 text-[12px] font-bold">
                    {msg}
                </div>
            )}

            {!hasOpen && (
                <div className="bg-white rounded-2xl p-4 lg:p-5 mb-4 space-y-3">
                    <input
                        value={form.productName}
                        onChange={(e) => setForm((f) => ({ ...f, productName: e.target.value }))}
                        placeholder="상품명 (예: 필메 스튜디오 촬영권)"
                        className={`w-full ${inputCls}`}
                    />
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
                        {[
                            ['startPrice', '시작가(원)'],
                            ['minIncrement', '최소 입찰 단위(원)'],
                            ['durationSec', '경매 시간(초)'],
                            ['maxExtensions', '최대 연장 횟수'],
                            ['maxPrice', '상한가(원, 비우면 없음)'],
                        ].map(([key, label]) => (
                            <label key={key} className="text-[10.5px] font-bold text-[var(--moca-text-3)]">
                                {label}
                                <input
                                    value={form[key]}
                                    onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
                                    type="number"
                                    className={`w-full mt-1 ${inputCls}`}
                                />
                            </label>
                        ))}
                    </div>
                    <p className="text-[10.5px] text-[var(--moca-text-3)]">마감 10초 전 입찰이 들어오면 +10초씩, 최대 연장 횟수까지만 늘어납니다.</p>
                    <button
                        onClick={handleStart}
                        disabled={saving}
                        className="w-full py-3 rounded-lg bg-[var(--moca-primary)] text-white text-[13px] font-black disabled:opacity-50"
                    >
                        {saving ? '시작 중...' : '🔨 경매 시작'}
                    </button>
                </div>
            )}

            {loading ? (
                <p className="text-[12px] text-[var(--moca-text-3)] font-bold py-5 text-center">불러오는 중...</p>
            ) : auctions.length === 0 ? (
                <p className="text-[12px] text-[var(--moca-text-3)] font-bold py-5 text-center">등록된 경매가 없습니다.</p>
            ) : (
                <div className="space-y-3">
                    {auctions.map((a) => (
                        <div key={a.id} className="bg-white rounded-2xl p-4 lg:p-5">
                            <div className="flex items-start justify-between gap-3 mb-2">
                                <p className="text-[13.5px] font-bold text-[var(--moca-text)]">{a.product_name}</p>
                                <span className={`flex-shrink-0 px-2.5 py-1 rounded-full text-[10px] font-black ${
                                    a.status === 'open' ? 'bg-red-100 text-red-700'
                                    : a.status === 'closed' ? 'bg-gray-100 text-gray-500'
                                    : 'bg-slate-100 text-slate-400'
                                }`}>
                                    {a.status === 'open' ? '🔴 진행 중' : a.status === 'closed' ? '마감' : a.status === 'archived' ? '🗄 보관됨' : '취소됨'}
                                </span>
                            </div>
                            <p className="text-[11px] text-[var(--moca-text-3)]">
                                시작가 {won(a.start_price)} · 입찰 {a.bid_count}회 · 연장 {a.extensions_used}/{a.max_extensions}
                                {a.current_price != null && ` · 현재가 ${won(a.current_price)} (${a.current_bidder})`}
                            </p>
                            {a.status !== 'open' && a.status !== 'cancelled' && (
                                <p className="text-[12px] font-black text-emerald-600 mt-1.5">
                                    {a.winner_nickname ? `🏆 낙찰: ${a.winner_nickname} · ${won(a.winning_price)}` : '유찰 (입찰자 없음)'}
                                </p>
                            )}
                            {a.status === 'closed' && PAY_LABEL[a.pay_status] && (
                                <p className="text-[11.5px] font-bold text-[var(--moca-text)] mt-1">
                                    {PAY_LABEL[a.pay_status]}
                                    {a.pay_status === 'awaiting' && a.pay_deadline && ` · 기한 ${new Date(a.pay_deadline).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false })}${new Date(a.pay_deadline).getTime() < Date.now() ? ' (지남)' : ''}`}
                                    {a.pay_status === 'paid' && ` · ${a.pay_type === 'points' ? '포인트' : '카드'} ${won(a.pay_card_amount)}${a.pay_points > 0 ? ` + ${a.pay_points.toLocaleString('ko-KR')}P` : ''}`}
                                    {a.pay_status === 'paid' && a.pay_points > 0 && !a.points_deducted && <span className="text-red-500"> ⚠️ 포인트 차감 확인 필요</span>}
                                </p>
                            )}
                            <div className="flex items-center gap-3 flex-wrap pt-2 border-t border-[var(--moca-border)] mt-2">
                                {a.status === 'open' && (
                                    <button onClick={() => handleCancel(a)} className="text-[12px] font-black text-[var(--moca-text-3)]">🚫 취소</button>
                                )}
                                {a.status === 'closed' && a.pay_status === 'awaiting' && (
                                    <>
                                        <button onClick={() => handleNotifyWinner(a)} className="text-[12px] font-black text-violet-600">📩 결제 안내 문자</button>
                                        <button onClick={() => handlePass(a)} className="text-[12px] font-black text-amber-600">⏭ 차순위로 넘기기</button>
                                    </>
                                )}
                                {a.status === 'closed' && (
                                    <button onClick={() => handleArchive(a)} className="text-[12px] font-black text-slate-400 hover:text-slate-600">🗄 내리기</button>
                                )}
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
};

// description은 DB에 저장하지 않고 시작 시 채팅/고정 댓글 문구에만 쓰는 선택 입력 (문제 내용 안내용)
const EMPTY_KEYWORD_EVENT_FORM = { keyword: '', prizeLabel: '', winnerCount: '1', description: '', choicesText: '' };

// 키워드 정답 맞추기 관리 - 문제/보기 없이 정답 키워드 한 단어만 등록. 방송에서 말로 질문하고,
// 시청자가 채팅에 그 단어가 들어간 메시지를 치면 (평소 채팅 그대로) 자동으로 당첨 처리됨.
const AdminMocaLiveKeywordEventPanel = ({ liveId, streamerName }) => {
    const [events, setEvents] = useState([]);
    const [loading, setLoading] = useState(true);
    const [form, setForm] = useState(EMPTY_KEYWORD_EVENT_FORM);
    const [saving, setSaving] = useState(false);
    const [msg, setMsg] = useState('');
    const [grantingEventId, setGrantingEventId] = useState(null);
    const [grantAmount, setGrantAmount] = useState('100');

    const load = async () => {
        setLoading(true);
        const data = await fetchKeywordEventsForLive(liveId);
        setEvents(data);
        setLoading(false);
    };

    useEffect(() => { load(); }, [liveId]);

    const flash = (text) => { setMsg(text); setTimeout(() => setMsg(''), 3000); };

    const hasOpenEvent = events.some((e) => e.status === 'open');

    const handleStart = async () => {
        const keyword = form.keyword.trim();
        const winnerCount = Number(form.winnerCount) || 1;
        if (!keyword) { flash('정답 키워드를 입력해주세요.'); return; }
        if (hasOpenEvent) { flash('이미 진행 중인 이벤트가 있습니다. 먼저 마감하거나 취소해주세요.'); return; }

        setSaving(true);
        const prizeLabel = form.prizeLabel.trim();
        const description = form.description.trim();
        const choices = form.choicesText.split('\n').map((s) => s.trim()).filter(Boolean);
        const { error } = await createKeywordEvent(liveId, { keyword, prizeLabel, winnerCount, choices });
        setSaving(false);
        if (error) { flash('시작 실패: ' + (error.message || '')); return; }

        setForm(EMPTY_KEYWORD_EVENT_FORM);
        flash('💬 이벤트가 시작되었습니다. 설명이 채팅·고정 댓글에 올라갔어요. 앱 알림은 카드의 "🔔 알림 보내기"로 따로 보내세요.');
        const prize = prizeLabel ? ` 🎁 ${prizeLabel}` : '';
        await announceGameToViewers(
            liveId,
            streamerName,
            `💬 정답 맞추기 게임 진행 중! ${description ? `${description} ` : '방송에서 나오는 질문을 듣고 '}${choices.length ? `보기: ${choices.map((c, i) => `${i + 1}) ${c}`).join(' ')} ` : ''}정답을 채팅창에 입력해 주세요. 정답을 맞힌 선착순 ${winnerCount}명 당첨!${prize}`
        );
        await load();
    };

    const handleSendPush = async () => {
        if (!window.confirm('참여 유도 앱 푸시 알림을 보낼까요? (클래스 전용 방송이면 참석 확정자에게만 발송됩니다)')) return;
        try {
            await sendLivePushByLiveId(liveId, {
                title: '💬 지금 라이브에서 정답 맞추기가 진행 중이에요!',
                body: '방송을 보고 채팅창에 정답을 쳐보세요!',
                route: '/home/dashboard',
            });
            flash('🔔 앱 알림을 보냈습니다.');
        } catch (e) {
            console.warn('[AdminMocaLive] 정답맞추기 알림 실패:', e);
            flash('알림 발송 실패');
        }
    };

    const handleCancel = async (event) => {
        if (!window.confirm('진행 중인 이벤트를 취소할까요?')) return;
        const { error } = await cancelKeywordEvent(event.id);
        if (error) { flash('취소 실패: ' + (error.message || '')); return; }
        flash('이벤트가 취소되었습니다.');
        await load();
    };

    const handleEndNow = async (event) => {
        if (!window.confirm('지금 바로 이벤트를 마감할까요? (당첨 인원이 안 찼어도 종료됩니다)')) return;
        const { error } = await endKeywordEventNow(event.id);
        if (error) { flash('마감 실패: ' + (error.message || '')); return; }
        flash('이벤트가 마감되었습니다.');
        await load();
    };

    const handleGrantPoints = async (event) => {
        const amount = Number(grantAmount);
        if (!amount || amount <= 0) { flash('지급할 포인트 수를 입력해주세요.'); return; }

        const nicknames = await fetchKeywordEventWinnerNicknames(event.id);
        if (nicknames.length === 0) { flash('당첨자가 없습니다.'); return; }
        if (!window.confirm(`당첨자 ${nicknames.length}명에게 ${amount}P씩 지급할까요?`)) return;

        setGrantingEventId(event.id);
        const results = await grantWinnerPoints(nicknames, amount, `모카TV 정답 맞추기 당첨 (정답 ${event.keyword})`);
        setGrantingEventId(null);

        const successCount = results.filter((r) => r.success).length;
        flash(`포인트 지급 완료: 성공 ${successCount}건 / 실패 ${results.length - successCount}건`);
    };

    // 시청자 화면에서 내리기(보관) - 당첨 기록/포인트 지급 이력은 그대로 남는다.
    const handleArchive = async (event) => {
        if (!window.confirm('이 이벤트를 시청자 화면에서 내릴까요? (당첨 기록은 어드민에 그대로 남습니다)')) return;
        const { error } = await archiveKeywordEvent(event.id);
        if (error) { flash('보관 실패: ' + (error.message || '')); return; }
        flash('🗄 시청자 화면에서 내려갔습니다.');
        await load();
    };

    return (
        <div className="bg-[var(--moca-surface-2)] rounded-2xl p-5 lg:p-6 mt-3">
            <p className="text-[14px] font-black text-[var(--moca-text)] mb-1.5">💬 정답 맞추기 이벤트 관리</p>
            <p className="text-[11px] text-[var(--moca-text-3)] mb-4 leading-relaxed">
                문제/보기를 미리 안 써도 돼요. 정답 키워드만 등록하고 방송에서 말로 질문하면, 시청자가 채팅창에
                그 단어가 들어간 메시지를 치는 순간 자동으로 당첨 처리됩니다 (선착순, 1인 1회).
            </p>

            {msg && (
                <div className="mb-4 px-4 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 text-[12px] font-bold">
                    {msg}
                </div>
            )}

            {!hasOpenEvent && (
                <div className="bg-white rounded-2xl p-4 lg:p-5 mb-4 space-y-3">
                    <input
                        value={form.keyword}
                        onChange={(e) => setForm((f) => ({ ...f, keyword: e.target.value }))}
                        placeholder="정답 키워드 (예: 아임모델)"
                        className="w-full px-4 py-2.5 rounded-lg border border-[var(--moca-border)] text-[13px]"
                    />
                    <input
                        value={form.description}
                        onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                        placeholder="게임 설명 (선택, 예: 오늘 소개한 브랜드 이름은?) - 채팅/고정 댓글에 올라가요"
                        className="w-full px-4 py-2.5 rounded-lg border border-[var(--moca-border)] text-[13px]"
                    />
                    <textarea
                        value={form.choicesText}
                        onChange={(e) => setForm((f) => ({ ...f, choicesText: e.target.value }))}
                        rows={3}
                        placeholder={'보기 (선택, 한 줄에 하나씩) - 시청자 화면에 표시돼요\n예)\n아임모델\n아임모카'}
                        className="w-full px-4 py-2.5 rounded-lg border border-[var(--moca-border)] text-[13px]"
                    />
                    <div className="flex items-center gap-2">
                        <input
                            value={form.prizeLabel}
                            onChange={(e) => setForm((f) => ({ ...f, prizeLabel: e.target.value }))}
                            placeholder="경품 설명 (선택)"
                            className="flex-1 px-4 py-2.5 rounded-lg border border-[var(--moca-border)] text-[13px]"
                        />
                        <input
                            value={form.winnerCount}
                            onChange={(e) => setForm((f) => ({ ...f, winnerCount: e.target.value }))}
                            type="number"
                            min="1"
                            className="w-16 px-3 py-2.5 rounded-lg border border-[var(--moca-border)] text-[13px]"
                        />
                        <span className="text-[11px] text-[var(--moca-text-3)]">명 당첨</span>
                    </div>
                    <button
                        onClick={handleStart}
                        disabled={saving}
                        className="w-full py-3 rounded-lg bg-[var(--moca-primary)] text-white text-[13px] font-black disabled:opacity-50"
                    >
                        {saving ? '시작 중...' : '💬 이벤트 시작'}
                    </button>
                </div>
            )}

            {loading ? (
                <p className="text-[12px] text-[var(--moca-text-3)] font-bold py-5 text-center">불러오는 중...</p>
            ) : events.length === 0 ? (
                <p className="text-[12px] text-[var(--moca-text-3)] font-bold py-5 text-center">등록된 이벤트가 없습니다.</p>
            ) : (
                <div className="space-y-3">
                    {events.map((e) => (
                        <div key={e.id} className="bg-white rounded-2xl p-4 lg:p-5">
                            <div className="flex items-start justify-between gap-3 mb-2">
                                <p className="text-[13.5px] font-bold text-[var(--moca-text)]">
                                    정답: {e.keyword}
                                    {e.prize_label && <span className="text-[var(--moca-text-3)]"> · {e.prize_label}</span>}
                                </p>
                                <span className={`flex-shrink-0 px-2.5 py-1 rounded-full text-[10px] font-black ${
                                    e.status === 'open' ? 'bg-red-100 text-red-700'
                                    : e.status === 'closed' ? 'bg-gray-100 text-gray-500'
                                    : e.status === 'archived' ? 'bg-slate-100 text-slate-400'
                                    : 'bg-gray-100 text-gray-400'
                                }`}>
                                    {e.status === 'open' ? '🔴 진행 중' : e.status === 'closed' ? '마감' : e.status === 'archived' ? '🗄 보관됨' : '취소됨'}
                                </span>
                            </div>
                            <p className="text-[11px] text-[var(--moca-text-3)] mb-3">
                                당첨 {e.current_winner_count}/{e.winner_count}명
                            </p>

                            <div className="flex items-center gap-3 flex-wrap pt-2 border-t border-[var(--moca-border)] mt-2">
                                {e.status === 'open' && (
                                    <>
                                        <button onClick={handleSendPush} className="text-[12px] font-black text-violet-600">🔔 알림 보내기</button>
                                        <button onClick={() => handleEndNow(e)} className="text-[12px] font-black text-[var(--moca-primary)]">⏹ 지금 마감</button>
                                        <button onClick={() => handleCancel(e)} className="text-[12px] font-black text-[var(--moca-text-3)]">🚫 취소</button>
                                    </>
                                )}
                                {e.status === 'closed' && (
                                    <>
                                        <input
                                            value={grantAmount}
                                            onChange={(ev) => setGrantAmount(ev.target.value)}
                                            type="number"
                                            className="w-20 px-2.5 py-1.5 rounded-lg border border-[var(--moca-border)] text-[11px]"
                                        />
                                        <span className="text-[11px] text-[var(--moca-text-3)]">P씩</span>
                                        <button
                                            onClick={() => handleGrantPoints(e)}
                                            disabled={grantingEventId === e.id}
                                            className="text-[12px] font-black text-amber-600 disabled:opacity-40"
                                        >
                                            {grantingEventId === e.id ? '지급 중...' : '🎁 당첨자 포인트 지급'}
                                        </button>
                                        <button onClick={() => handleArchive(e)} className="text-[12px] font-black text-slate-400 hover:text-slate-600">
                                            🗄 내리기
                                        </button>
                                    </>
                                )}
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
};

// 방송 참여 요약 - 컨트롤 페이지에서 채팅/하트/퀴즈/게임/이벤트 참여 현황을 한 번에 보여준다.
// 라이브 중이든 종료 후든 항상 조회 가능 (종료 후에도 데이터는 그대로 남아있음).
const LiveEngagementSummary = ({ liveId }) => {
    const [summary, setSummary] = useState(null);
    const [loading, setLoading] = useState(true);

    const load = async () => {
        setLoading(true);
        setSummary(await fetchLiveEngagementSummary(liveId));
        setLoading(false);
    };

    useEffect(() => { load(); }, [liveId]);

    const tiles = [
        { key: 'peak_viewer_count', icon: '👀', label: '피크 시청자' },
        { key: 'heart_count', icon: '❤️', label: '하트' },
        { key: 'chat_count', icon: '💬', label: '채팅' },
        { key: 'quiz_participant_count', icon: '🎮', label: '퀴즈 참여' },
        { key: 'number_game_participant_count', icon: '✊', label: '가위바위보 참여' },
        { key: 'keyword_event_participant_count', icon: '🔑', label: '정답맞추기 참여' },
        { key: 'unique_participant_count', icon: '👥', label: '순 참여자수' },
    ];

    return (
        <div className="bg-white rounded-2xl p-4 lg:p-5 mb-4">
            <div className="flex items-center justify-between mb-3">
                <p className="text-[13px] font-black text-[var(--moca-text)]">📊 방송 참여 요약</p>
                <button onClick={load} className="text-[11px] font-bold text-[var(--moca-text-3)] hover:text-[var(--moca-primary)]">새로고침</button>
            </div>
            {loading ? (
                <p className="text-[12px] text-[var(--moca-text-3)] font-bold py-3 text-center">불러오는 중...</p>
            ) : (
                <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-7 gap-2">
                    {tiles.map((t) => (
                        <div key={t.key} className="bg-[var(--moca-surface-2)] rounded-xl p-3 text-center">
                            <p className="text-base leading-none mb-1">{t.icon}</p>
                            <p className="text-[15px] font-black text-[var(--moca-text)]">{summary?.[t.key] ?? 0}</p>
                            <p className="text-[9.5px] text-[var(--moca-text-3)] font-bold mt-0.5 leading-tight">{t.label}</p>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
};

// 채팅 금칙어 관리 - 등록한 단어는 모든 라이브 채팅에서 같은 글자수의 *로 자동 치환된다
// (DB 트리거 mask_moca_live_chat_message가 적용, 방송 목록 상단에서 전역으로 관리)
const ChatBannedWordsPanel = () => {
    const [words, setWords] = useState([]);
    const [loading, setLoading] = useState(true);
    const [input, setInput] = useState('');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

    const load = async () => {
        setLoading(true);
        setWords(await fetchBannedWords());
        setLoading(false);
    };

    useEffect(() => { load(); }, []);

    const handleAdd = async () => {
        const word = input.trim();
        if (!word || saving) return;
        setSaving(true);
        setError('');
        const { error: addError } = await addBannedWord(word);
        setSaving(false);
        if (addError) { setError('추가 실패: ' + (addError.message || '')); return; }
        setInput('');
        await load();
    };

    const handleRemove = async (word) => {
        await removeBannedWord(word);
        await load();
    };

    return (
        <div className="bg-white border border-[var(--moca-border)] rounded-2xl p-4 mb-4">
            <p className="text-[13px] font-black text-[var(--moca-text)] mb-1">🚫 채팅 금칙어 관리</p>
            <p className="text-[10px] text-[var(--moca-text-3)] mb-3 leading-relaxed">
                등록한 단어는 모든 라이브 채팅에서 같은 글자수의 *로 자동 치환됩니다 (대소문자 구분 없음, 어느 기기에서 보내든 적용).
            </p>
            <div className="flex items-center gap-2 mb-3">
                <input
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') handleAdd(); }}
                    placeholder="금칙어 입력"
                    className="flex-1 px-3 py-2 rounded-lg border border-[var(--moca-border)] text-[13px]"
                />
                <button
                    onClick={handleAdd}
                    disabled={saving || !input.trim()}
                    className="px-3 py-2 rounded-lg bg-[var(--moca-primary)] text-white text-[12px] font-black disabled:opacity-40"
                >
                    추가
                </button>
            </div>
            {error && <p className="text-[11px] font-bold text-red-500 mb-2">{error}</p>}
            {loading ? (
                <p className="text-[11px] text-[var(--moca-text-3)] font-bold py-2 text-center">불러오는 중...</p>
            ) : words.length === 0 ? (
                <p className="text-[11px] text-[var(--moca-text-3)] font-bold py-2 text-center">등록된 금칙어가 없습니다.</p>
            ) : (
                <div className="flex flex-wrap gap-1.5">
                    {words.map((w) => (
                        <span key={w} className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--moca-surface-2)] text-[11px] font-bold text-[var(--moca-text-2)]">
                            {w}
                            <button onClick={() => handleRemove(w)} className="text-[var(--moca-text-3)] hover:text-red-500">✕</button>
                        </span>
                    ))}
                </div>
            )}
        </div>
    );
};

// 고정 댓글(공지) 관리 - 직접 문구를 입력하거나, 옆에서 공유되는 실시간 채팅(chat prop) 중
// 하나를 골라 그대로 고정한다. 채팅 조회/발송 자체는 AdminMocaLiveControlPanel이 공유해서 갖고 있음.
const AdminMocaLivePinnedOnlyPanel = ({ liveId, chat }) => {
    const [pinned, setPinned] = useState(null);
    const [loading, setLoading] = useState(true);
    const [manualText, setManualText] = useState('');
    const [saving, setSaving] = useState(false);
    const [msg, setMsg] = useState('');

    const load = async () => {
        setLoading(true);
        setPinned(await fetchPinnedMessage(liveId));
        setLoading(false);
    };

    useEffect(() => { load(); }, [liveId]);

    const flash = (text) => { setMsg(text); setTimeout(() => setMsg(''), 3000); };

    const handlePin = async (text, author) => {
        if (!text.trim()) { flash('고정할 내용을 입력해주세요.'); return; }
        setSaving(true);
        const { error } = await setPinnedMessage(liveId, text, author || null);
        setSaving(false);
        if (error) { flash('고정 실패: ' + (error.message || '')); return; }
        setManualText('');
        flash('📌 고정되었습니다.');
        await load();
    };

    const handleUnpin = async () => {
        const { error } = await clearPinnedMessage(liveId);
        if (error) { flash('해제 실패: ' + (error.message || '')); return; }
        flash('고정이 해제되었습니다.');
        await load();
    };

    return (
        <div className="bg-[var(--moca-surface-2)] rounded-2xl p-5 lg:p-6 mt-3">
            <p className="text-[14px] font-black text-[var(--moca-text)] mb-4">📌 고정 댓글 관리</p>

            {msg && (
                <div className="mb-4 px-4 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 text-[12px] font-bold">
                    {msg}
                </div>
            )}

            {loading ? null : pinned ? (
                <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 mb-4 flex items-start justify-between gap-3">
                    <p className="text-[13px] font-bold text-amber-800 flex-1">
                        {pinned.pinned_message_author && <span className="font-black">{pinned.pinned_message_author}: </span>}
                        {pinned.pinned_message}
                    </p>
                    <button onClick={handleUnpin} className="text-[12px] font-black text-red-500 flex-shrink-0">해제</button>
                </div>
            ) : (
                <p className="text-[12px] text-[var(--moca-text-3)] font-bold mb-4">현재 고정된 댓글이 없습니다.</p>
            )}

            <div className="bg-white rounded-2xl p-4 lg:p-5 mb-4 space-y-3">
                <p className="text-[12px] font-bold text-[var(--moca-text-3)]">직접 입력해서 고정</p>
                <div className="flex items-center gap-2">
                    <input
                        value={manualText}
                        onChange={(e) => setManualText(e.target.value)}
                        placeholder="예: 정답은 채팅에 그대로 쳐주세요!"
                        className="flex-1 px-4 py-2.5 rounded-lg border border-[var(--moca-border)] text-[13px]"
                    />
                    <button
                        onClick={() => handlePin(manualText, null)}
                        disabled={saving || !manualText.trim()}
                        className="px-4 py-2.5 rounded-lg bg-[var(--moca-primary)] text-white text-[12px] font-black disabled:opacity-40"
                    >
                        📌 고정
                    </button>
                </div>
            </div>

            <p className="text-[12px] font-bold text-[var(--moca-text-3)] mb-2">왼쪽 채팅에서 골라 고정</p>
            {chat.length === 0 ? (
                <p className="text-[12px] text-[var(--moca-text-3)] font-bold py-5 text-center">아직 채팅이 없습니다.</p>
            ) : (
                <div className="bg-white rounded-2xl max-h-72 overflow-y-auto divide-y divide-[var(--moca-border)]">
                    {chat.slice().reverse().map((c) => (
                        <div key={c.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                            <p className="text-[13px] text-[var(--moca-text)] flex-1 truncate">
                                <span className={`font-black ${c.is_host ? 'text-amber-600' : ''}`}>{c.is_host && '👑 '}{c.user_nickname}</span>: {c.masked_message || c.message}
                            </p>
                            <button
                                onClick={() => handlePin(c.masked_message || c.message, c.user_nickname)}
                                disabled={saving}
                                className="text-[12px] font-bold text-[var(--moca-primary)] flex-shrink-0 disabled:opacity-40"
                            >
                                📌 고정
                            </button>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
};

// 라이브 방송 컨트롤 - 왼쪽엔 실시간 채팅(조회+운영자 발송+초기화), 오른쪽엔 고정댓글/게임 탭.
// 게임/퀴즈 탭에서 이벤트를 시작하면 왼쪽 채팅에 들어오는 정답도 바로 눈으로 확인할 수 있다.
// 목록 페이지에 접혀 들어가는 버전(기본 520px)과, 전용 컨트롤 페이지에서 쓰는 전체높이 버전이 있어
// chatHeightClass로 높이를 넘겨받는다.
export const AdminMocaLiveControlPanel = ({ liveId, streamerName, chatHeightClass = 'h-[520px]' }) => {
    const [tab, setTab] = useState('pinned');
    const [chat, setChat] = useState([]);
    const [chatLoading, setChatLoading] = useState(true);
    const [chatInput, setChatInput] = useState('');
    const [sendingChat, setSendingChat] = useState(false);
    const [clearingChat, setClearingChat] = useState(false);
    const chatEndRef = useRef(null);

    const loadChat = async () => {
        setChatLoading(true);
        setChat(await fetchLiveChatMessages(liveId, 100));
        setChatLoading(false);
    };

    useEffect(() => {
        loadChat();
        const merge = (prev, incoming) => {
            const seen = new Set(prev.map((m) => m.id));
            const fresh = incoming.filter((m) => !seen.has(m.id));
            return fresh.length ? [...prev, ...fresh].slice(-100) : prev;
        };
        const unsubscribe = subscribeToLiveChat(liveId, (newMsg) => {
            setChat((prev) => merge(prev, [newMsg]));
        });
        // Realtime이 조용히 끊겨도 채팅이 올라오도록 폴링 보강 (id 기준 중복 제거)
        const poll = setInterval(async () => {
            const latest = await fetchLiveChatMessages(liveId, 30);
            setChat((prev) => merge(prev, latest));
        }, 3000);
        return () => { clearInterval(poll); unsubscribe(); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [liveId]);

    useEffect(() => {
        chatEndRef.current?.scrollIntoView({ block: 'end' });
    }, [chat.length]);

    const handleSendChat = async () => {
        const text = chatInput.trim();
        if (!text || sendingChat) return;
        setSendingChat(true);
        const { error } = await sendLiveChatMessage(liveId, streamerName || '김대표', text, { isHost: true });
        setSendingChat(false);
        if (error) { window.alert('채팅 전송 실패: ' + (error.message || '')); return; }
        setChatInput('');
    };

    // 채팅은 게임/퀴즈 결과와 달리 별도 역사적 가치가 없어 완전 삭제한다 (복구 불가라 확인 필요).
    const handleClearChat = async () => {
        if (!window.confirm('이 방송의 채팅 기록을 전부 삭제할까요? (복구 불가, 같은 방송을 재시작해도 다시 안 보임)')) return;
        setClearingChat(true);
        const { error } = await clearLiveChat(liveId);
        setClearingChat(false);
        if (error) { window.alert('초기화 실패: ' + (error.message || '')); return; }
        setChat([]);
    };

    const TABS = [
        { id: 'pinned', label: '📌 고정댓글' },
        { id: 'auction', label: '🔨 경매' },
        { id: 'keyword', label: '💬 정답 맞추기' },
        { id: 'rps', label: '✊ 가위바위보' },
        { id: 'quiz', label: '🎮 실시간 퀴즈' },
    ];

    return (
        <div className="mt-3">
            <LiveEngagementSummary liveId={liveId} />
            <div className="bg-[var(--moca-surface-2)] rounded-2xl p-5 lg:p-7 grid grid-cols-1 lg:grid-cols-[360px_1fr] gap-5 lg:gap-8 items-start">
            <div className={`bg-white rounded-2xl p-4 lg:p-5 flex flex-col ${chatHeightClass}`}>
                <div className="flex items-center justify-between mb-3">
                    <p className="text-[14px] font-black text-[var(--moca-text)]">💬 실시간 채팅</p>
                    <button
                        onClick={handleClearChat}
                        disabled={clearingChat}
                        className="text-[11px] font-black text-slate-400 hover:text-red-500 disabled:opacity-40"
                    >
                        {clearingChat ? '초기화 중...' : '🗑 초기화'}
                    </button>
                </div>
                <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
                    {chatLoading ? (
                        <p className="text-[12px] text-[var(--moca-text-3)] font-bold py-5 text-center">불러오는 중...</p>
                    ) : chat.length === 0 ? (
                        <p className="text-[12px] text-[var(--moca-text-3)] font-bold py-5 text-center">아직 채팅이 없습니다.</p>
                    ) : (
                        chat.map((c) => (
                            <p key={c.id} className="text-[13px] text-[var(--moca-text)] leading-snug">
                                <span className={`font-black ${c.is_host ? 'text-amber-600' : ''}`}>{c.is_host && '👑 '}{c.user_nickname}</span>: {c.masked_message || c.message}
                            </p>
                        ))
                    )}
                    <div ref={chatEndRef} />
                </div>
                <div className="flex items-center gap-2 mt-3 pt-3 border-t border-[var(--moca-border)]">
                    <input
                        value={chatInput}
                        onChange={(e) => setChatInput(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') handleSendChat(); }}
                        placeholder={`${streamerName || '김대표'}(으)로 채팅 보내기`}
                        className="flex-1 min-w-0 px-4 py-2.5 rounded-lg border border-[var(--moca-border)] text-[13px]"
                    />
                    <button
                        onClick={handleSendChat}
                        disabled={sendingChat || !chatInput.trim()}
                        className="px-4 py-2.5 rounded-lg bg-amber-500 text-white text-[12px] font-black disabled:opacity-40 flex-shrink-0"
                    >
                        👑
                    </button>
                </div>
            </div>

            <div>
                <div className="flex gap-1.5 p-1.5 rounded-2xl bg-white border border-[var(--moca-border)] w-fit mb-2 flex-wrap">
                    {TABS.map((t) => (
                        <button
                            key={t.id}
                            onClick={() => setTab(t.id)}
                            className={`px-4 py-2 rounded-xl text-[12.5px] font-black transition-colors whitespace-nowrap ${tab === t.id ? 'bg-[var(--moca-surface-2)] text-[var(--moca-primary)]' : 'text-[var(--moca-text-3)]'}`}
                        >
                            {t.label}
                        </button>
                    ))}
                </div>
                {tab === 'pinned' && <AdminMocaLivePinnedOnlyPanel liveId={liveId} chat={chat} />}
                {tab === 'auction' && <AdminMocaLiveAuctionPanel liveId={liveId} streamerName={streamerName} />}
                {tab === 'keyword' &&<AdminMocaLiveKeywordEventPanel liveId={liveId} streamerName={streamerName} />}
                {tab === 'rps' && <AdminMocaLiveRpsPanel liveId={liveId} streamerName={streamerName} />}
                {tab === 'quiz' && <AdminMocaLiveQuizPanel liveId={liveId} streamerName={streamerName} />}
            </div>
            </div>
        </div>
    );
};

const AdminMocaLive = () => {
    const navigate = useNavigate();
    const [streams, setStreams] = useState([]);
    const [loading, setLoading] = useState(true);
    const [activeTab, setActiveTab] = useState('list');
    const [editingId, setEditingId] = useState(null);
    const [form, setForm] = useState(EMPTY_FORM);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [msg, setMsg] = useState('');
    const [pushResult, setPushResult] = useState(null);
    const [solapiResult, setSolapiResult] = useState(null);
    const [classOptions, setClassOptions] = useState([]);

    // "클래스 참석 확정자 전용" 선택용 클래스 목록
    useEffect(() => {
        fetchClasses().then(({ data }) => setClassOptions(data || []));
    }, []);
    const [sendingPush, setSendingPush] = useState(false);

    const load = async () => {
        setLoading(true);
        const data = await fetchAllMocaLiveStreams();
        setStreams(data);
        setLoading(false);
    };

    useEffect(() => { load(); }, []);

    const flashMsg = (text) => {
        setMsg(text);
        setTimeout(() => setMsg(''), 3000);
    };

    const openCreate = () => {
        setEditingId(null);
        // RTMP 채널은 재발급 없이 재사용하므로, 마지막에 쓴 재생 URL을 기본값으로 미리 채워준다.
        const lastPlaybackUrl = window.localStorage.getItem('mocaLive_lastRtmpPlaybackUrl') || '';
        setForm({ ...EMPTY_FORM, playbackUrl: lastPlaybackUrl });
        setError('');
        setActiveTab('create');
    };

    const openEdit = (stream) => {
        setEditingId(stream.id);
        setForm({
            title: stream.title,
            streamType: stream.stream_type || 'youtube',
            youtubeInput: stream.youtube_video_id || '',
            playbackUrl: stream.playback_url || '',
            streamerName: stream.streamer_name,
            coverImageUrl: stream.cover_image_url || '',
            targetGrade: stream.target_grade || 'ALL',
            classId: stream.class_id || '',
            vodUrl: stream.vod_url || '',
            scheduledAt: isoToDatetimeLocal(stream.scheduled_at),
        });
        setError('');
        setActiveTab('create');
    };

    const handleSave = async () => {
        setError('');
        if (!form.title.trim()) { setError('제목을 입력해주세요.'); return; }

        let videoId = '';
        let playbackUrl = '';
        if (form.streamType === 'rtmp') {
            playbackUrl = form.playbackUrl.trim();
            if (!playbackUrl) { setError('RTMP 채널의 재생 URL(HLS)을 입력해주세요.'); return; }
            window.localStorage.setItem('mocaLive_lastRtmpPlaybackUrl', playbackUrl);
        } else {
            videoId = extractYoutubeVideoId(form.youtubeInput);
            if (!videoId) { setError('유튜브 링크 또는 videoId 형식이 올바르지 않습니다.'); return; }
        }

        setSaving(true);
        const payload = {
            title: form.title.trim(),
            streamType: form.streamType,
            youtubeVideoId: videoId,
            playbackUrl,
            streamerName: form.streamerName.trim() || '김대표',
            coverImageUrl: form.coverImageUrl.trim(),
            targetGrade: form.targetGrade,
            classId: form.classId,
            vodUrl: form.vodUrl.trim(),
            scheduledAt: datetimeLocalToIso(form.scheduledAt),
        };
        const { error: saveError } = editingId
            ? await updateMocaLiveStream(editingId, payload)
            : await createMocaLiveStream(payload);
        setSaving(false);

        if (saveError) {
            setError('저장 중 오류가 발생했습니다: ' + (saveError.message || ''));
            return;
        }

        flashMsg(editingId ? '수정되었습니다.' : '등록되었습니다.');
        setActiveTab('list');
        await load();
    };

    const handleGoLive = async (stream) => {
        if (!window.confirm(`'${stream.title}'을(를) 지금 라이브로 전환할까요?\n다른 방송이 라이브 중이면 자동으로 종료됩니다.`)) return;
        const { error: liveError } = await goLive(stream.id);
        if (liveError) {
            flashMsg('라이브 전환 중 오류가 발생했습니다: ' + (liveError.message || ''));
            return;
        }
        flashMsg('🔴 라이브가 시작되었습니다.');
        await load();
    };

    const handleStop = async (stream) => {
        if (!window.confirm(`'${stream.title}' 라이브를 종료할까요?`)) return;
        const { error: stopError } = await stopLive(stream.id);
        if (stopError) {
            flashMsg('종료 중 오류가 발생했습니다: ' + (stopError.message || ''));
            return;
        }
        // 시청자에게 종료를 알린다: 운영자 채팅 + 고정 댓글(시청자 화면에는 "종료된 방송" 안내도 뜸)
        const endText = '📴 방송이 종료되었습니다. 시청해 주셔서 감사합니다! 다시보기는 등록되는 대로 모카TV 다시보기에서 볼 수 있어요.';
        try {
            await Promise.all([
                sendLiveChatMessage(stream.id, stream.streamer_name || '김대표', endText, { isHost: true }),
                setPinnedMessage(stream.id, endText, stream.streamer_name || '김대표'),
            ]);
        } catch (e) {
            console.warn('[AdminMocaLive] 종료 안내 게시 실패:', e);
        }
        flashMsg('라이브가 종료되었습니다. 시청 중이던 회원에게 "종료된 방송" 안내가 표시되고, 채팅·고정 댓글에도 종료 안내가 올라갔어요.');
        await load();
    };

    const handleDelete = async (stream) => {
        if (!window.confirm(`'${stream.title}'을(를) 삭제하시겠습니까?`)) return;
        const { error: deleteError } = await deleteMocaLiveStream(stream.id);
        if (deleteError) {
            flashMsg('삭제 중 오류가 발생했습니다: ' + (deleteError.message || ''));
            return;
        }
        flashMsg('삭제되었습니다.');
        await load();
    };

    // 앱 푸시는 무료지만 앱 미설치/푸시 미허용 회원에게는 안 닿는다. 그 회원들에게는
    // 카카오 친구톡(수신 불가 시 솔라피가 자동으로 SMS 대체 발송, disableSms:false)으로
    // 보완 발송한다 - 건당 비용이 발생하므로 발송 전 인원수를 보여주고 확인받는다.
    const handleSendLivePush = async (stream) => {
        setSendingPush(true);
        setPushResult(null);
        setSolapiResult(null);

        // 클래스 전용 방송이면 참석 확정자에게만 발송 (sendLivePush가 대상을 결정)
        const result = await sendLivePush(stream, {
            title: '🔴 모카TV 라이브 방송 중!',
            body: stream.title,
            route: '/home/dashboard',
        });
        setPushResult(result);

        const { data: noPushUsers } = await fetchUsersWithoutPushToken();
        const phones = (noPushUsers || [])
            .filter((u) => !result.audience || result.audience.userIds.has(u.id))
            .map((u) => u.phone).filter(Boolean);
        if (phones.length > 0) {
            if (window.confirm(`앱 푸시를 못 받는 회원 ${phones.length}명에게 카카오톡/문자로도 라이브 시작 알림을 보낼까요?\n(건당 비용이 발생합니다)`)) {
                try {
                    await sendFriendtalk(phones.map((phone) => ({
                        phone,
                        content: `🔴 모카TV 라이브 시작!\n${stream.title}\n\n지금 아임모카 앱에서 바로 시청하세요!`,
                    })));
                    setSolapiResult({ success: true, count: phones.length });
                } catch (err) {
                    setSolapiResult({ success: false, error: err.message || '발송에 실패했습니다.' });
                }
            }
        }

        setSendingPush(false);
    };

    // 예고(scheduled_at) 등록 방송에 대한 수동 알림 발송 - 등록 시 자동 발송은 하지 않고
    // 관리자가 원하는 시점(등록 직후든, 방송 임박 시든)에 직접 눌러서 보낸다.
    const handleSendSchedulePush = async (stream) => {
        setSendingPush(true);
        setPushResult(null);
        setSolapiResult(null);

        const when = new Date(stream.scheduled_at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

        const result = await sendLivePush(stream, {
            title: '📅 모카TV 라이브 예고!',
            body: `${when}에 '${stream.title}' 라이브가 시작됩니다. 잊지 말고 시청하세요!`,
            route: '/home/dashboard',
        });
        setPushResult(result);

        const { data: noPushUsers } = await fetchUsersWithoutPushToken();
        const phones = (noPushUsers || [])
            .filter((u) => !result.audience || result.audience.userIds.has(u.id))
            .map((u) => u.phone).filter(Boolean);
        if (phones.length > 0) {
            if (window.confirm(`앱 푸시를 못 받는 회원 ${phones.length}명에게 카카오톡/문자로도 라이브 예고 알림을 보낼까요?\n(건당 비용이 발생합니다)`)) {
                try {
                    await sendFriendtalk(phones.map((phone) => ({
                        phone,
                        content: `📅 모카TV 라이브 예고!\n${when} '${stream.title}' 라이브 예정\n\n아임모카 앱에서 잊지 말고 시청하세요!`,
                    })));
                    setSolapiResult({ success: true, count: phones.length });
                } catch (err) {
                    setSolapiResult({ success: false, error: err.message || '발송에 실패했습니다.' });
                }
            }
        }

        setSendingPush(false);
    };

    return (
        <div className="animate-fadeIn">
            <div className="flex gap-1 p-1 mb-4 rounded-2xl bg-[var(--moca-surface-2)] border border-[var(--moca-border)]">
                <button
                    onClick={() => setActiveTab('list')}
                    className={`flex-1 py-2.5 rounded-xl text-[13px] font-black transition-colors ${activeTab === 'list' ? 'bg-white text-[var(--moca-primary)] shadow-sm' : 'text-[var(--moca-text-3)]'}`}
                >
                    전체 방송 {streams.length}건
                </button>
                <button
                    onClick={openCreate}
                    className={`flex-1 py-2.5 rounded-xl text-[13px] font-black transition-colors ${activeTab === 'create' ? 'bg-white text-[var(--moca-primary)] shadow-sm' : 'text-[var(--moca-text-3)]'}`}
                >
                    🔴 새 라이브 등록
                </button>
            </div>

            {msg && (
                <div className="mb-4 px-4 py-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm font-bold">
                    {msg}
                </div>
            )}

            {activeTab === 'create' && (
                <div className="bg-white border border-[var(--moca-border)] rounded-2xl p-5 mb-6">
                    <p className="text-sm font-black text-[var(--moca-text)] mb-4">
                        {editingId ? '✏️ 라이브 방송 수정' : '🔴 새 라이브 방송 등록'}
                    </p>

                    <div className="space-y-3">
                        <div>
                            <label className="text-[11px] font-bold text-[var(--moca-text-3)]">제목 *</label>
                            <input
                                value={form.title}
                                onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                                className="w-full mt-1 px-3 py-2 rounded-xl border border-[var(--moca-border)] text-sm"
                                placeholder="예: 김대표와 함께하는 오디션 합격 Q&A"
                            />
                        </div>

                        <div>
                            <label className="text-[11px] font-bold text-[var(--moca-text-3)]">방송 예정 일시 (선택, 예고 카운트다운용)</label>
                            <div className="flex items-center gap-2 mt-1">
                                <input
                                    type="datetime-local"
                                    value={form.scheduledAt}
                                    onChange={(e) => setForm((f) => ({ ...f, scheduledAt: e.target.value }))}
                                    className="flex-1 px-3 py-2 rounded-xl border border-[var(--moca-border)] text-sm"
                                />
                                {form.scheduledAt && (
                                    <button
                                        type="button"
                                        onClick={() => setForm((f) => ({ ...f, scheduledAt: '' }))}
                                        className="text-[11px] font-bold text-[var(--moca-text-3)] hover:text-red-500 flex-shrink-0"
                                    >
                                        지우기
                                    </button>
                                )}
                            </div>
                            <p className="text-[10px] text-[var(--moca-text-3)] mt-1 leading-relaxed">
                                입력해두면 라이브 시작 전에도 홈 대시보드에 썸네일과 카운트다운("N시간 N분 후 시작")이 예고로 노출됩니다.
                                예정 시각이 지나도 "🔴 라이브 시작"을 누르기 전까지는 "곧 시작합니다"로 문구만 바뀌어 계속 노출되니,
                                방송을 취소하면 이 항목을 지우거나 방송을 삭제해주세요.
                            </p>
                        </div>

                        <div>
                            <label className="text-[11px] font-bold text-[var(--moca-text-3)]">송출 방식 *</label>
                            <div className="flex gap-1 mt-1 p-1 rounded-xl bg-[var(--moca-surface-2)] border border-[var(--moca-border)]">
                                <button
                                    type="button"
                                    onClick={() => setForm((f) => ({ ...f, streamType: 'youtube' }))}
                                    className={`flex-1 py-2 rounded-lg text-[12px] font-black transition-colors ${form.streamType === 'youtube' ? 'bg-white text-[var(--moca-primary)] shadow-sm' : 'text-[var(--moca-text-3)]'}`}
                                >
                                    유튜브 링크
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setForm((f) => ({ ...f, streamType: 'rtmp' }))}
                                    className={`flex-1 py-2 rounded-lg text-[12px] font-black transition-colors ${form.streamType === 'rtmp' ? 'bg-white text-[var(--moca-primary)] shadow-sm' : 'text-[var(--moca-text-3)]'}`}
                                >
                                    RTMP (AWS IVS 등)
                                </button>
                            </div>
                        </div>

                        {form.streamType === 'youtube' ? (
                            <div>
                                <label className="text-[11px] font-bold text-[var(--moca-text-3)]">유튜브 라이브 링크 (미등록/비공개 권장) *</label>
                                <input
                                    value={form.youtubeInput}
                                    onChange={(e) => setForm((f) => ({ ...f, youtubeInput: e.target.value }))}
                                    className="w-full mt-1 px-3 py-2 rounded-xl border border-[var(--moca-border)] text-sm"
                                    placeholder="예: https://www.youtube.com/watch?v=xxxxxxxxxxx"
                                />
                                <p className="text-[10px] text-[var(--moca-text-3)] mt-1">유튜브 스튜디오에서 라이브를 "미등록(링크 공개)"으로 켠 뒤 그 링크를 붙여넣으세요. 검색엔 노출되지 않고 모카 앱을 통해서만 시청됩니다.</p>
                            </div>
                        ) : (
                            <div>
                                <label className="text-[11px] font-bold text-[var(--moca-text-3)]">재생 URL (HLS, .m3u8) *</label>
                                <input
                                    value={form.playbackUrl}
                                    onChange={(e) => setForm((f) => ({ ...f, playbackUrl: e.target.value }))}
                                    className="w-full mt-1 px-3 py-2 rounded-xl border border-[var(--moca-border)] text-sm"
                                    placeholder="예: https://xxxxxxxxxxxx.us-east-1.playback.live-video.net/.../channel.m3u8"
                                />
                                <p className="text-[10px] text-[var(--moca-text-3)] mt-1 leading-relaxed">
                                    AWS 콘솔 → Amazon IVS에서 채널을 한 번만 만들면 Ingest 서버 주소·스트림키·Playback URL이 발급됩니다.
                                    채널은 계속 재사용하므로 방송마다 새로 만들 필요는 없고, 여기엔 그 중 <b>Playback URL</b>만 입력하면 됩니다.
                                    실제 방송 송출은 OBS 등에 Ingest 주소+스트림키를 넣어 별도로 진행하세요 (스트림키는 외부 유출 방지를 위해 이 화면에 저장하지 않습니다).
                                </p>
                            </div>
                        )}

                        <div>
                            <label className="text-[11px] font-bold text-[var(--moca-text-3)]">진행자명</label>
                            <input
                                value={form.streamerName}
                                onChange={(e) => setForm((f) => ({ ...f, streamerName: e.target.value }))}
                                className="w-full mt-1 px-3 py-2 rounded-xl border border-[var(--moca-border)] text-sm"
                                placeholder="예: 김대표"
                            />
                        </div>

                        <div>
                            <label className="text-[11px] font-bold text-[var(--moca-text-3)]">노출 대상 등급 *</label>
                            <div className="flex gap-2 mt-1">
                                {[{ id: 'ALL', label: '전체등급 공개' }, { id: 'GOLD', label: '열정모델 등급 전용' }].map((opt) => (
                                    <label
                                        key={opt.id}
                                        className={`flex-1 cursor-pointer text-center py-2.5 rounded-xl border-2 text-[12px] font-black transition-colors ${form.targetGrade === opt.id ? 'border-[var(--moca-primary)] bg-[var(--moca-primary)]/5 text-[var(--moca-primary)]' : 'border-[var(--moca-border)] text-[var(--moca-text-3)]'}`}
                                    >
                                        <input
                                            type="radio"
                                            name="targetGrade"
                                            value={opt.id}
                                            checked={form.targetGrade === opt.id}
                                            onChange={(e) => setForm((f) => ({ ...f, targetGrade: e.target.value }))}
                                            className="hidden"
                                        />
                                        {opt.label}
                                    </label>
                                ))}
                            </div>
                            <p className="text-[10px] text-[var(--moca-text-3)] mt-1">열정모델 등급 전용으로 설정하면 열정모델 이상 회원에게만 홈 대시보드에 노출됩니다.</p>
                        </div>

                        <div>
                            <label className="text-[11px] font-bold text-[var(--moca-text-3)]">클래스 참석 확정자 전용 (선택)</label>
                            <select
                                value={form.classId}
                                onChange={(e) => setForm((f) => ({ ...f, classId: e.target.value }))}
                                className="w-full mt-1 px-3 py-2 rounded-xl border border-[var(--moca-border)] text-sm bg-white"
                            >
                                <option value="">제한 없음 (위 등급 설정대로 노출)</option>
                                {classOptions.map((c) => (
                                    <option key={c.id} value={c.id}>{c.title}</option>
                                ))}
                            </select>
                            <p className="text-[10px] text-[var(--moca-text-3)] mt-1">
                                클래스를 고르면 그 클래스에 "참석 확정"된 신청자에게만 방송 배너·채팅·다시보기가 보입니다.
                            </p>
                        </div>

                        <CoverUploader
                            value={form.coverImageUrl}
                            onChange={(url) => setForm((f) => ({ ...f, coverImageUrl: url }))}
                            onError={setError}
                        />

                        <div>
                            <label className="text-[11px] font-bold text-[var(--moca-text-3)]">다시보기(VOD) 재생 URL (선택)</label>
                            <input
                                value={form.vodUrl}
                                onChange={(e) => setForm((f) => ({ ...f, vodUrl: e.target.value }))}
                                className="w-full mt-1 px-3 py-2 rounded-xl border border-[var(--moca-border)] text-sm"
                                placeholder="예: https://xxxxxxxxxxxx.cloudfront.net/.../master.m3u8"
                            />
                            <p className="text-[10px] text-[var(--moca-text-3)] mt-1 leading-relaxed">
                                유튜브 라이브는 방송 종료 후 같은 링크가 자동으로 다시보기가 되므로 비워둬도 됩니다.
                                RTMP 방송은 AWS IVS 녹화 설정을 켜서 S3에 저장한 뒤 그 재생 URL을 여기에 붙여넣어야
                                "모카TV 다시보기"에 노출됩니다.
                            </p>
                        </div>

                        {error && <p className="text-[12px] font-bold text-red-500">{error}</p>}

                        <div className="flex gap-2 pt-1">
                            <button
                                onClick={handleSave}
                                disabled={saving}
                                className="flex-1 py-2.5 rounded-xl bg-[var(--moca-primary)] text-white font-black text-[13px] disabled:opacity-50"
                            >
                                {saving ? '저장 중...' : editingId ? '수정 저장' : '등록'}
                            </button>
                            <button
                                onClick={() => setActiveTab('list')}
                                className="px-4 py-2.5 rounded-xl border border-[var(--moca-border)] text-[var(--moca-text-3)] font-black text-[13px]"
                            >
                                취소
                            </button>
                        </div>
                        <p className="text-[10px] text-[var(--moca-text-3)]">등록만으로는 앱에 노출되지 않습니다. 목록에서 "🔴 라이브 시작"을 눌러야 실제로 대시보드에 노출됩니다.</p>
                    </div>
                </div>
            )}

            {activeTab === 'list' && (
                <>
                    <ChatBannedWordsPanel />

                    <div className="flex items-center justify-between mb-3">
                        <p className="text-sm font-black text-[var(--moca-text)]">전체 방송 <span className="text-[var(--moca-primary)]">{streams.length}</span>건</p>
                        <button onClick={load} className="text-xs font-bold text-[var(--moca-text-3)] hover:text-[var(--moca-primary)]">새로고침</button>
                    </div>

                    {loading ? (
                        <p className="text-sm text-[var(--moca-text-3)] font-bold py-10 text-center">불러오는 중...</p>
                    ) : streams.length === 0 ? (
                        <p className="text-sm text-[var(--moca-text-3)] font-bold py-10 text-center">등록된 라이브 방송이 없습니다.</p>
                    ) : (
                        <div className="overflow-x-auto">
                            <table className="w-full text-sm">
                                <thead>
                                    <tr className="text-left text-[11px] text-[var(--moca-text-3)] font-bold border-b border-[var(--moca-border)]">
                                        <th className="py-2 pr-3">상태</th>
                                        <th className="py-2 pr-3">제목</th>
                                        <th className="py-2 pr-3">진행자</th>
                                        <th className="py-2 pr-3">등록일</th>
                                        <th className="py-2 pr-3"></th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {streams.map((s) => (
                                        <React.Fragment key={s.id}>
                                        <tr className="border-b border-[var(--moca-border)] last:border-0">
                                            <td className="py-2.5 pr-3 whitespace-nowrap">
                                                <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${s.is_live ? 'bg-red-100 text-red-700' : s.scheduled_at ? 'bg-violet-100 text-violet-700' : 'bg-gray-100 text-gray-500'}`}>
                                                    {s.is_live ? '🔴 라이브 중' : s.scheduled_at ? '📅 예고 중' : '대기'}
                                                </span>
                                                {s.is_live && <LiveViewerCount liveId={s.id} />}
                                                {!s.is_live && s.scheduled_at && (
                                                    <>
                                                        <p className="text-[10px] text-[var(--moca-text-3)] mt-1 whitespace-nowrap">
                                                            {new Date(s.scheduled_at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })} 예정
                                                        </p>
                                                        <ReminderSubscriberCount liveId={s.id} />
                                                    </>
                                                )}
                                            </td>
                                            <td className="py-2.5 pr-3 font-bold text-[var(--moca-text)] max-w-[240px] truncate">
                                                <span className="inline-block mr-1 px-1.5 py-0.5 rounded text-[9px] font-black bg-gray-100 text-gray-500 align-middle">
                                                    {s.stream_type === 'rtmp' ? 'RTMP' : 'YT'}
                                                </span>
                                                {s.target_grade === 'GOLD' && (
                                                    <span className="inline-block mr-1.5 px-1.5 py-0.5 rounded text-[9px] font-black bg-amber-100 text-amber-700 align-middle">
                                                        GOLD
                                                    </span>
                                                )}
                                                {s.title}
                                                {s.heart_count > 0 && (
                                                    <span className="inline-block ml-1.5 text-[10px] text-red-400 align-middle">❤️ {s.heart_count}</span>
                                                )}
                                            </td>
                                            <td className="py-2.5 pr-3 text-[var(--moca-text-3)]">{s.streamer_name}</td>
                                            <td className="py-2.5 pr-3 text-[10px] text-[var(--moca-text-3)]">{new Date(s.created_at).toLocaleDateString('ko-KR')}</td>
                                            <td className="py-2.5 pr-3">
                                                <div className="flex items-center gap-2 flex-wrap justify-end">
                                                    {s.is_live ? (
                                                        <button onClick={() => handleStop(s)} className="text-[11px] font-black text-red-500 hover:underline">종료</button>
                                                    ) : (
                                                        <button onClick={() => handleGoLive(s)} className="text-[11px] font-black text-red-500 hover:underline">🔴 라이브 시작</button>
                                                    )}
                                                    {s.is_live && (
                                                        <button
                                                            onClick={() => handleSendLivePush(s)}
                                                            disabled={sendingPush}
                                                            className="text-[11px] font-black text-fuchsia-600 hover:underline disabled:opacity-40"
                                                        >
                                                            {sendingPush ? '발송 중...' : '🔔 알림'}
                                                        </button>
                                                    )}
                                                    {!s.is_live && s.scheduled_at && (
                                                        <button
                                                            onClick={() => handleSendSchedulePush(s)}
                                                            disabled={sendingPush}
                                                            className="text-[11px] font-black text-violet-600 hover:underline disabled:opacity-40"
                                                        >
                                                            {sendingPush ? '발송 중...' : '📅 예고 알림'}
                                                        </button>
                                                    )}
                                                    <button
                                                        onClick={() => navigate(`/admin/moca-live-control/${s.id}`)}
                                                        className="text-[11px] font-black text-violet-600 hover:underline"
                                                    >
                                                        🎛 방송 컨트롤
                                                    </button>
                                                    <button onClick={() => openEdit(s)} className="text-[11px] font-black text-[var(--moca-text-3)] hover:text-[var(--moca-primary)]">✏️ 수정</button>
                                                    <button onClick={() => handleDelete(s)} className="text-[11px] font-black text-[var(--moca-text-3)] hover:text-red-500">삭제</button>
                                                </div>
                                            </td>
                                        </tr>
                                        </React.Fragment>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                    <PushResultBadge result={pushResult} solapiResult={solapiResult} />
                </>
            )}
        </div>
    );
};

export default AdminMocaLive;
