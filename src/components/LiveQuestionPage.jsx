import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { fetchCurrentRound, submitLiveQuestion, MAX_QUESTIONS, ADOPT_NOTICE } from '../services/liveQuestionService';

// 주제별 예시 문장. 관리자가 새로 만든 주제는 기본 예시를 보여준다.
const EXAMPLES = {
    '오디션': ['오디션에서 꼭 보는 포인트는 뭔가요?', '경력이 없어도 광고 촬영 기회를 잡을 수 있나요?'],
    '프로필': ['프로필 사진은 얼마나 자주 바꿔야 하나요?', '에이전시가 좋아하는 프로필은 어떤 건가요?'],
    '수입·계약': ['광고 모델료는 보통 어떻게 정해지나요?', '계약서에서 꼭 확인할 부분은 뭔가요?'],
    '대표님 이야기': ['대표님은 광고모델로 어떻게 데뷔하셨어요?', '모델 일 하면서 가장 힘들었던 순간은요?'],
};
const DEFAULT_EXAMPLES = ['모델 활동하면서 가장 궁금했던 것을 편하게 적어주세요.'];

const formatLiveAt = (iso) => new Date(iso).toLocaleString('ko-KR', {
    month: 'long', day: 'numeric', weekday: 'short', hour: 'numeric', minute: '2-digit',
});

const Notice = ({ icon, title, children, onHome }) => (
    <div className="flex flex-col items-center text-center pt-16 gap-3">
        <div className="w-20 h-20 rounded-full bg-[#F3E8FF] flex items-center justify-center">
            <span className="material-symbols-outlined text-[40px] text-[#9333EA]">{icon}</span>
        </div>
        <h2 className="text-xl font-black text-[#1F1235] break-keep">{title}</h2>
        <div className="text-sm text-[#5B4E7A] leading-relaxed break-keep">{children}</div>
        <button onClick={onHome} className="mt-4 px-6 py-3 rounded-2xl bg-white border border-[#E8E0FA] text-[#5B4E7A] text-sm font-bold">홈으로</button>
    </div>
);

const LiveQuestionPage = () => {
    const navigate = useNavigate();
    const [round, setRound] = useState(null);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState(null);
    const [step, setStep] = useState('topic'); // topic → content → nickname → done
    const [topic, setTopic] = useState('');
    const [content, setContent] = useState('');
    const [showNickname, setShowNickname] = useState(null); // 첫 질문은 반드시 직접 고르고, 추가 질문은 직전 답을 유지
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        fetchCurrentRound().then(({ round: r, error: err }) => {
            setRound(r);
            setLoadError(err);
            if (r?.my_count >= MAX_QUESTIONS) setStep('done');
            setLoading(false);
        });
    }, []);

    const goHome = () => navigate('/home/dashboard');
    const goBack = () => {
        if (step === 'content') setStep('topic');
        else if (step === 'nickname') setStep('content');
        else navigate(-1);
    };

    const handleSubmit = async () => {
        setSubmitting(true);
        setError('');
        const { count, error: err } = await submitLiveQuestion({ roundId: round.id, topic, content, showNickname });
        setSubmitting(false);
        if (err) { setError(err); return; }
        setRound((r) => ({ ...r, my_count: count }));
        setTopic('');
        setContent('');
        setStep('done');
    };

    const remaining = round ? MAX_QUESTIONS - round.my_count : 0;
    const stepNumber = { topic: 1, content: 2, nickname: 3 }[step];
    const primaryButton = 'w-full py-4 rounded-2xl bg-gradient-to-r from-[#9333EA] to-[#C084FC] text-white font-black text-base shadow-lg shadow-[#9333EA]/20 active:scale-[0.98] transition-all disabled:opacity-40';

    const renderBody = () => {
        if (loading) return (
            <div className="flex justify-center py-24">
                <div className="w-8 h-8 rounded-full border-2 border-[#9333EA] border-t-transparent animate-spin" />
            </div>
        );
        if (loadError) return <Notice icon="error" title="불러오지 못했어요" onHome={goHome}>{loadError}</Notice>;
        if (!round) return <Notice icon="live_tv" title="지금은 질문을 받고 있지 않아요" onHome={goHome}>다음 방송 질문 모집이 열리면 알려드릴게요.</Notice>;
        if (!round.eligible) return <Notice icon="info" title="이번 모집 대상이 아니에요" onHome={goHome}>다음 방송에서 만나요!</Notice>;

        if (step === 'done') return (
            <Notice icon="mark_email_read" title={remaining > 0 ? '질문이 전달됐어요!' : `질문 ${MAX_QUESTIONS}개를 모두 보내주셨어요`} onHome={goHome}>
                <p>{ADOPT_NOTICE}</p>
                {round.live_at && <p className="font-black text-[#E11D48] mt-1">📺 {formatLiveAt(round.live_at)}</p>}
                {remaining > 0 && (
                    <button onClick={() => setStep('topic')} className={`${primaryButton} mt-6 px-8`}>
                        질문 하나 더 하기 ({remaining}개 남음)
                    </button>
                )}
            </Notice>
        );

        return (
            <div>
                <div className="flex gap-1.5 mb-6" role="progressbar" aria-valuemin={1} aria-valuemax={3} aria-valuenow={stepNumber}>
                    {[1, 2, 3].map((n) => (
                        <span key={n} className={`h-1.5 flex-1 rounded-full ${n <= stepNumber ? 'bg-[#9333EA]' : 'bg-[#E8E0FA]'}`} />
                    ))}
                </div>

                {step === 'topic' && (
                    <>
                        {round.intro && <p className="text-sm text-[#5B4E7A] leading-relaxed whitespace-pre-wrap mb-4">{round.intro}</p>}
                        <h2 className="text-2xl font-black text-[#1F1235] leading-snug break-keep mb-5">이번 방송,<br />어떤 얘기가 궁금하세요?</h2>
                        <p className="flex items-start gap-2 rounded-2xl bg-[#FFF1F2] border border-[#FECDD3] px-4 py-3 mb-5 text-[13px] font-bold text-[#9F1239] leading-relaxed break-keep text-left"><span aria-hidden="true">📺</span>{ADOPT_NOTICE}</p>
                        <div className="space-y-2.5">
                            {round.topics.map((t) => (
                                <button
                                    key={t}
                                    onClick={() => { setTopic(t); setStep('content'); }}
                                    className={`w-full flex items-center justify-between px-5 py-4 rounded-2xl border text-left font-black active:scale-[0.98] transition-all ${topic === t ? 'bg-[#F3E8FF] border-[#9333EA] text-[#9333EA]' : 'bg-white border-[#E8E0FA] text-[#1F1235]'}`}
                                >
                                    {t}
                                    <span className="material-symbols-outlined text-[20px] text-[#9CA3AF]">chevron_right</span>
                                </button>
                            ))}
                        </div>
                    </>
                )}

                {step === 'content' && (
                    <>
                        <span className="inline-block px-3 py-1 rounded-full bg-[#F3E8FF] text-[#9333EA] text-xs font-black mb-3">{topic}</span>
                        <label htmlFor="live-question" className="block text-2xl font-black text-[#1F1235] leading-snug break-keep mb-4">김대표에게<br />직접 물어보세요</label>
                        <textarea
                            id="live-question"
                            value={content}
                            onChange={(e) => setContent(e.target.value)}
                            maxLength={500}
                            rows={6}
                            placeholder="궁금한 것을 편하게 적어주세요"
                            className="w-full bg-white border border-[#E8E0FA] rounded-2xl px-4 py-3.5 text-[#1F1235] text-base placeholder-[#9CA3AF] focus:outline-none focus:border-[#9333EA] focus:ring-2 focus:ring-[#9333EA]/10 resize-none"
                        />
                        <p className="text-right text-[11px] text-[#9CA3AF] mt-1">{content.length}/500</p>
                        <div className="rounded-2xl bg-[#F8F5FF] border border-[#E8E0FA] p-4 my-4 text-[13px] text-[#5B4E7A] leading-relaxed">
                            <p className="font-black text-[#7C3AED] mb-1">이런 질문도 좋아요</p>
                            {(EXAMPLES[topic] || DEFAULT_EXAMPLES).map((ex) => <p key={ex}>· {ex}</p>)}
                        </div>
                        <button onClick={() => setStep('nickname')} disabled={!content.trim()} className={primaryButton}>다음</button>
                    </>
                )}

                {step === 'nickname' && (
                    <>
                        <h2 className="text-2xl font-black text-[#1F1235] leading-snug break-keep mb-5">방송에서 닉네임을<br />불러도 될까요?</h2>
                        <p className="flex items-start gap-2 rounded-2xl bg-[#FFF1F2] border border-[#FECDD3] px-4 py-3 mb-5 text-[13px] font-bold text-[#9F1239] leading-relaxed break-keep text-left"><span aria-hidden="true">📺</span>{ADOPT_NOTICE}</p>
                        <div className="space-y-2.5 mb-6" role="radiogroup" aria-label="닉네임 공개 여부">
                            {[
                                { value: true, icon: 'campaign', label: '네, 불러주세요', sub: '닉네임과 함께 질문을 소개해요' },
                                { value: false, icon: 'visibility_off', label: '익명으로 해주세요', sub: "방송에서는 '익명의 모델님'으로 소개돼요" },
                            ].map((o) => (
                                <button
                                    key={o.label}
                                    role="radio"
                                    aria-checked={showNickname === o.value}
                                    onClick={() => setShowNickname(o.value)}
                                    className={`w-full flex items-center gap-3 px-5 py-4 rounded-2xl border text-left active:scale-[0.98] transition-all ${showNickname === o.value ? 'bg-[#F3E8FF] border-[#9333EA]' : 'bg-white border-[#E8E0FA]'}`}
                                >
                                    <span className="material-symbols-outlined text-[24px] text-[#9333EA]">{o.icon}</span>
                                    <span>
                                        <span className="block font-black text-[#1F1235]">{o.label}</span>
                                        <span className="block text-xs text-[#6B5B8C] mt-0.5">{o.sub}</span>
                                    </span>
                                </button>
                            ))}
                        </div>
                        <p className="text-xs text-[#6B5B8C] text-center mb-4">보낸 질문은 다른 회원에게 보이지 않아요. 운영진만 확인합니다.</p>
                        {error && <p role="alert" className="text-red-500 text-sm font-bold text-center mb-3">{error}</p>}
                        <button onClick={handleSubmit} disabled={showNickname === null || submitting} className={primaryButton}>
                            {submitting ? '보내는 중...' : '질문 보내기'}
                        </button>
                    </>
                )}
            </div>
        );
    };

    return (
        <div className="min-h-screen pb-32" style={{ backgroundColor: 'var(--moca-bg)' }}>
            <div className="px-5 pt-14 pb-5 flex items-center gap-3">
                <button onClick={goBack} aria-label="뒤로" className="w-9 h-9 rounded-xl bg-[#F3E8FF] border border-[#E8E0FA] flex items-center justify-center flex-shrink-0">
                    <span className="material-symbols-outlined text-[20px] text-[#7C3AED]">arrow_back</span>
                </button>
                <h1 className="text-lg font-black tracking-tight text-[#1F1235] truncate">{round?.eligible ? round.title : '모델활동 궁금해요'}</h1>
            </div>
            <div className="px-5 max-w-lg mx-auto">{renderBody()}</div>
        </div>
    );
};

export default LiveQuestionPage;
