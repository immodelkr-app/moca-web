import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
    adminFetchRounds, adminCreateRound, adminCloseRound, adminAdoptQuestion,
    isRoundTarget, ADOPT_POINTS, ADOPT_LABELS, LIVE_QUESTION_ROUTE, SHARE_URL, ADOPT_NOTICE,
} from '../services/liveQuestionService';
import { adminListUsers } from '../services/adminAuth';
import { sendTargetedPush } from '../services/pushNotificationService';

const GRADES = ['SILVER', 'GOLD', 'IMODEL', 'VIP'];
const EMPTY_FORM = {
    title: '모델활동 궁금해요',
    intro: '모델 활동하며 궁금했던 것을 김대표에게 편하게 물어보세요.',
    topics: '오디션, 프로필, 수입·계약, 대표님 이야기, 기타',
    grades: [],
    liveAt: '',
    closesAt: '',
};
// 포인트는 문구에 내세우지 않는다 (채택 시 깜짝 지급)
const PUSH_PRESETS = {
    all: { title: '📺 김대표에게 직접 물어보세요', body: '모델 활동하며 궁금했던 것을 30초 만에 남겨보세요. 채택되면 유튜브 김대표TV와 모카라이브에서 소개될 수 있어요!' },
    remind: { title: '⏰ 방송 질문, 곧 마감돼요', body: '아직 질문을 안 남기셨어요. 궁금했던 것 하나만 편하게 남겨주세요!' },
};

const formatDateTime = (iso) => new Date(iso).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', weekday: 'short', hour: 'numeric', minute: '2-digit' });
const gradeText = (grades) => (grades.length ? grades.join('·') : '전체 회원');
const inputClass = 'w-full mt-1 px-3 py-2 rounded-xl border border-[var(--moca-border)] text-sm';
const labelClass = 'text-[11px] font-bold text-[var(--moca-text-3)]';

const CreateForm = ({ users, onCreated }) => {
    const [form, setForm] = useState(EMPTY_FORM);
    const [saving, setSaving] = useState(false);
    const set = (patch) => setForm((f) => ({ ...f, ...patch }));
    const topics = [...new Set(form.topics.split(',').map((t) => t.trim()).filter(Boolean))];
    const targetCount = users.filter((u) => isRoundTarget(u, form.grades)).length;

    const handleCreate = async () => {
        setSaving(true);
        const { error } = await adminCreateRound({
            ...form,
            topics,
            liveAt: form.liveAt ? new Date(form.liveAt).toISOString() : null,
            closesAt: new Date(form.closesAt).toISOString(),
        });
        setSaving(false);
        if (error) { alert(error); return; }
        setForm(EMPTY_FORM);
        onCreated();
    };

    return (
        <div className="bg-white border border-[var(--moca-border)] rounded-2xl p-5 space-y-4">
            <h3 className="font-black text-[var(--moca-text)]">새 질문 모집 만들기</h3>
            <label className="block"><span className={labelClass}>제목</span>
                <input value={form.title} maxLength={60} onChange={(e) => set({ title: e.target.value })} className={inputClass} />
            </label>
            <label className="block"><span className={labelClass}>안내문</span>
                <textarea value={form.intro} rows={2} maxLength={200} onChange={(e) => set({ intro: e.target.value })} className={inputClass} />
            </label>
            <label className="block"><span className={labelClass}>주제 버튼 (쉼표로 구분, 최대 10개)</span>
                <input value={form.topics} onChange={(e) => set({ topics: e.target.value })} className={inputClass} />
            </label>
            <div>
                <p className={`${labelClass} mb-1`}>받는 대상</p>
                <div className="flex flex-wrap gap-2 items-center">
                    {['ALL', ...GRADES].map((g) => {
                        const active = g === 'ALL' ? form.grades.length === 0 : form.grades.includes(g);
                        return (
                            <button
                                key={g}
                                type="button"
                                aria-pressed={active}
                                onClick={() => set({
                                    grades: g === 'ALL' ? [] : form.grades.includes(g) ? form.grades.filter((x) => x !== g) : [...form.grades, g],
                                })}
                                className={`px-3 py-1.5 rounded-lg border text-xs font-bold ${active ? 'bg-rose-500 text-white border-rose-500' : 'border-[var(--moca-border)] text-[var(--moca-text-2)]'}`}
                            >
                                {g === 'ALL' ? '전체 회원' : g}
                            </button>
                        );
                    })}
                    <span className="text-xs font-black text-rose-600">대상 {targetCount}명</span>
                </div>
            </div>
            <div className="grid sm:grid-cols-2 gap-3">
                <label className="block"><span className={labelClass}>방송 일시 (선택)</span>
                    <input type="datetime-local" value={form.liveAt} onChange={(e) => set({ liveAt: e.target.value })} className={inputClass} />
                </label>
                <label className="block"><span className={labelClass}>질문 마감 일시</span>
                    <input type="datetime-local" value={form.closesAt} onChange={(e) => set({ closesAt: e.target.value })} className={inputClass} />
                </label>
            </div>
            <button
                onClick={handleCreate}
                disabled={saving || !form.title.trim() || !form.closesAt || topics.length === 0 || topics.length > 10}
                className="w-full py-3 rounded-xl bg-rose-500 text-white font-black text-sm disabled:opacity-40"
            >
                {saving ? '만드는 중...' : '모집 시작'}
            </button>
            <p className="text-[11px] text-[var(--moca-text-3)]">채택 시 유튜브·모카라이브에 소개될 수 있다는 안내는 회원 화면에 항상 표시됩니다. 시작하면 대상 회원의 홈에 카드와 팝업이 바로 나타납니다. 푸시는 시작한 뒤 따로 보냅니다.</p>
        </div>
    );
};

const PushPanel = ({ round, users }) => {
    const [mode, setMode] = useState('all');
    const [form, setForm] = useState(PUSH_PRESETS.all);
    const [sending, setSending] = useState(false);
    const [result, setResult] = useState(null);

    const asked = new Set(round.questions.map((q) => q.user_id));
    const recipientsOf = (m) => users.filter((u) => u.nickname && isRoundTarget(u, round.grades) && (m === 'all' || !asked.has(u.id)));
    const recipients = recipientsOf(mode);

    const handleSend = async () => {
        const who = `${gradeText(round.grades)}${mode === 'remind' ? ' 중 미참여자' : ''} ${recipients.length}명`;
        if (!window.confirm(`${who}에게 푸시를 보낼까요?\n\n${form.title}\n${form.body}`)) return;
        setSending(true);
        setResult(await sendTargetedPush({ ...form, route: LIVE_QUESTION_ROUTE, nicknames: recipients.map((u) => u.nickname) }));
        setSending(false);
    };

    return (
        <div className="rounded-xl bg-purple-50 border border-purple-200 p-4 space-y-2">
            <div className="flex flex-wrap gap-2">
                {[['all', '대상 전체'], ['remind', '미참여자만']].map(([m, label]) => (
                    <button key={m} aria-pressed={mode === m} onClick={() => { setMode(m); setForm(PUSH_PRESETS[m]); setResult(null); }}
                        className={`px-3 py-1.5 rounded-lg border text-xs font-bold ${mode === m ? 'bg-purple-600 text-white border-purple-600' : 'bg-white border-purple-200 text-purple-700'}`}>
                        {label} {recipientsOf(m).length}명
                    </button>
                ))}
            </div>
            <input aria-label="푸시 제목" value={form.title} maxLength={50} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} className={inputClass} />
            <textarea aria-label="푸시 내용" value={form.body} maxLength={100} rows={2} onChange={(e) => setForm((f) => ({ ...f, body: e.target.value }))} className={inputClass} />
            <button onClick={handleSend} disabled={sending || recipients.length === 0 || !form.title.trim() || !form.body.trim()}
                className="w-full py-2.5 rounded-xl bg-purple-600 text-white text-sm font-black disabled:opacity-40">
                {sending ? '발송 중...' : `🔔 ${recipients.length}명에게 푸시 보내기`}
            </button>
            {result && (
                <p className={`text-xs font-bold ${result.success ? 'text-emerald-600' : 'text-red-500'}`}>
                    {result.success ? `발송 완료 · 성공 ${result.successCount}건 / 실패 ${result.failCount}건` : `발송 실패: ${result.error}`}
                </p>
            )}
            <p className="text-[11px] text-purple-700/70">알림을 꺼둔 회원이 있어 실제 수신 인원은 더 적을 수 있습니다.</p>
        </div>
    );
};

// 방송 중 띄워두는 화면. 익명 요청 질문에는 닉네임이 나오지 않는다.
const BroadcastView = ({ questions, onClose }) => {
    const [index, setIndex] = useState(0);
    const last = questions.length - 1;

    useEffect(() => {
        const onKey = (e) => {
            if (e.key === 'Escape') onClose();
            if (e.key === 'ArrowRight') setIndex((i) => Math.min(i + 1, last));
            if (e.key === 'ArrowLeft') setIndex((i) => Math.max(i - 1, 0));
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [last, onClose]);

    const q = questions[index];
    return (
        <div role="dialog" aria-modal="true" aria-label="방송용 화면" className="fixed inset-0 z-[300] bg-[#1F1235] text-white flex flex-col p-6 sm:p-12">
            <div className="flex justify-between items-center text-white/60 font-bold">
                <span>{index + 1} / {questions.length}</span>
                <button onClick={onClose} className="px-4 py-2 rounded-xl bg-white/10">닫기</button>
            </div>
            <div className="flex-1 overflow-y-auto flex flex-col">
                <div className="m-auto w-full max-w-5xl text-center py-6">
                    <span className="inline-block px-4 py-1.5 rounded-full bg-rose-500 font-black text-lg mb-6">{q.topic}</span>
                    <p className="text-3xl sm:text-5xl font-black leading-snug whitespace-pre-wrap break-keep">{q.content}</p>
                    <p className="text-xl sm:text-2xl font-bold text-[#D8B4FE] mt-8">— {q.show_nickname ? `${q.nickname}님` : '익명의 모델님'}</p>
                </div>
            </div>
            <div className="flex gap-3">
                <button onClick={() => setIndex(index - 1)} disabled={index === 0} className="flex-1 py-4 rounded-2xl bg-white/10 font-black disabled:opacity-30">이전</button>
                <button onClick={() => setIndex(index + 1)} disabled={index === last} className="flex-1 py-4 rounded-2xl bg-rose-500 font-black disabled:opacity-30">다음</button>
            </div>
        </div>
    );
};

const RoundCard = ({ round, users, onChanged }) => {
    const isOpen = new Date(round.closes_at) > new Date();
    const [expanded, setExpanded] = useState(isOpen);
    const [topic, setTopic] = useState(null);
    const [busyId, setBusyId] = useState(null);
    const [broadcast, setBroadcast] = useState(false);
    const closeBroadcast = useCallback(() => setBroadcast(false), []);

    const { questions } = round;
    const adopted = questions.filter((q) => q.adopt_kind);
    const participants = new Set(questions.map((q) => q.user_id)).size;
    const shown = topic ? questions.filter((q) => q.topic === topic) : questions;

    const handleClose = async () => {
        if (!window.confirm('질문 모집을 지금 마감할까요? 홈 카드가 바로 사라집니다.')) return;
        const { error } = await adminCloseRound(round.id);
        if (error) alert(error);
        onChanged();
    };

    const handleShare = async () => {
        const text = `📺 ${round.title}\n김대표에게 직접 물어보세요! ${ADOPT_NOTICE}`;
        if (navigator.share) {
            try { await navigator.share({ title: round.title, text, url: SHARE_URL }); } catch { /* 공유 취소 */ }
            return;
        }
        await navigator.clipboard.writeText(`${text}\n${SHARE_URL}`);
        alert('공유 문구와 링크를 복사했습니다. 카톡 등에 붙여넣어 주세요.');
    };

    const handleAdopt = async (q, kind) => {
        if (!window.confirm(`"${q.content}"\n\n${q.nickname}님 질문을 ${ADOPT_LABELS[kind]}하고 ${ADOPT_POINTS[kind].toLocaleString()}P를 지급할까요?`)) return;
        setBusyId(q.id);
        const { error } = await adminAdoptQuestion(q.id, kind);
        setBusyId(null);
        alert(error || `${q.nickname}님에게 ${ADOPT_POINTS[kind].toLocaleString()}P를 지급했습니다.`);
        onChanged();
    };

    return (
        <div className="bg-white border border-[var(--moca-border)] rounded-2xl p-5 space-y-4">
            <button onClick={() => setExpanded(!expanded)} aria-expanded={expanded} className="w-full text-left">
                <span className={`text-[11px] font-black px-2 py-0.5 rounded-full ${isOpen ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-100 text-gray-500'}`}>{isOpen ? '모집중' : '마감'}</span>
                <span className="block font-black text-[var(--moca-text)] mt-1">{round.title}</span>
                <span className="block text-xs text-[var(--moca-text-3)] mt-1">
                    {gradeText(round.grades)} · 마감 {formatDateTime(round.closes_at)}{round.live_at && ` · 방송 ${formatDateTime(round.live_at)}`}
                </span>
                <span className="block text-sm font-black text-rose-600 mt-1">참여 {participants}명 · 질문 {questions.length}개 · 채택 {adopted.length}개</span>
            </button>

            {expanded && (
                <>
                    {isOpen && <PushPanel round={round} users={users} />}
                    {isOpen && (
                        <div>
                            <button onClick={handleShare} className="w-full py-2.5 rounded-xl bg-[#FEE500] text-[#3C1E1E] text-sm font-black">💬 개인에게 링크 공유하기</button>
                            <p className="text-[11px] text-[var(--moca-text-3)] mt-1">안드로이드는 모카 앱으로 열립니다. {round.grades.length > 0 && `${gradeText(round.grades)} 등급만 질문할 수 있습니다.`}</p>
                        </div>
                    )}
                    <div className="flex gap-2">
                        <button onClick={() => setBroadcast(true)} disabled={adopted.length === 0} className="flex-1 py-2.5 rounded-xl bg-[#1F1235] text-white text-sm font-black disabled:opacity-40">📺 방송용 화면 (채택 {adopted.length}개)</button>
                        {isOpen && <button onClick={handleClose} className="px-4 py-2.5 rounded-xl border border-red-200 text-red-500 text-sm font-bold">지금 마감</button>}
                    </div>

                    <div className="flex flex-wrap gap-2">
                        {[null, ...round.topics].map((t) => (
                            <button key={t ?? 'all'} aria-pressed={topic === t} onClick={() => setTopic(t)} className={`px-3 py-1.5 rounded-lg border text-xs font-bold ${topic === t ? 'bg-rose-500 text-white border-rose-500' : 'border-[var(--moca-border)] text-[var(--moca-text-2)]'}`}>
                                {t ?? '전체'} {t ? questions.filter((q) => q.topic === t).length : questions.length}
                            </button>
                        ))}
                    </div>

                    {shown.length === 0 && <p className="text-center text-sm text-[var(--moca-text-3)] py-6">아직 질문이 없습니다.</p>}
                    {shown.map((q) => (
                        <div key={q.id} className="rounded-xl border border-[var(--moca-border)] p-4">
                            <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold text-[var(--moca-text-3)]">
                                <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-600">{q.topic}</span>
                                <span>{q.nickname}</span>
                                {!q.show_nickname && <span className="px-2 py-0.5 rounded-full bg-gray-800 text-white">🙈 익명 요청</span>}
                                <span>{formatDateTime(q.created_at)}</span>
                                {q.adopt_kind && <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-700">{q.adopt_kind === 'best' ? '🏆 베스트' : '🎉 채택'} {ADOPT_POINTS[q.adopt_kind].toLocaleString()}P</span>}
                            </div>
                            <p className="text-sm text-[var(--moca-text)] leading-relaxed whitespace-pre-wrap mt-2">{q.content}</p>
                            {!q.adopt_kind && (
                                <div className="flex gap-2 mt-3">
                                    {['adopted', 'best'].map((kind) => (
                                        <button key={kind} disabled={busyId !== null} onClick={() => handleAdopt(q, kind)}
                                            className={`flex-1 py-2 rounded-xl text-xs font-black disabled:opacity-40 ${kind === 'best' ? 'bg-rose-500 text-white' : 'bg-rose-50 text-rose-600 border border-rose-200'}`}>
                                            {kind === 'best' ? '🏆' : '🎉'} {ADOPT_LABELS[kind]} ({ADOPT_POINTS[kind].toLocaleString()}P)
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>
                    ))}
                </>
            )}
            {/* 탭 애니메이션(transform) 안에서는 fixed가 화면에 꽉 차지 않아 body에 그린다 */}
            {broadcast && createPortal(<BroadcastView questions={adopted} onClose={closeBroadcast} />, document.body)}
        </div>
    );
};

const AdminLiveQuestions = () => {
    const [rounds, setRounds] = useState([]);
    const [users, setUsers] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);

    const load = useCallback(async () => {
        const [roundResult, userResult] = await Promise.all([adminFetchRounds(), adminListUsers()]);
        setRounds(roundResult.data);
        setUsers(userResult.data);
        setError(roundResult.error || (userResult.error ? '회원 목록을 불러오지 못했습니다.' : null));
        setLoading(false);
    }, []);
    useEffect(() => { load(); }, [load]);

    if (loading) return <p className="text-center py-16 text-sm text-[var(--moca-text-3)]">불러오는 중...</p>;
    const hasOpen = rounds.some((r) => new Date(r.closes_at) > new Date());

    return (
        <div className="animate-fadeIn space-y-5 max-w-3xl">
            <div className="flex items-center justify-between">
                <h2 className="text-xl font-black text-[var(--moca-text)]">📺 방송질문 모집</h2>
                <button onClick={load} className="px-3 py-1.5 rounded-lg text-xs font-bold border border-gray-200 text-gray-600">새로고침</button>
            </div>
            {error && <p role="alert" className="text-sm font-bold text-red-500">{error}</p>}
            {!hasOpen && !error && <CreateForm users={users} onCreated={load} />}
            {rounds.map((r) => <RoundCard key={r.id} round={r} users={users} onChanged={load} />)}
        </div>
    );
};

export default AdminLiveQuestions;
