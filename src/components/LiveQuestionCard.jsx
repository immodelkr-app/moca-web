import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { fetchCurrentRound, LIVE_QUESTION_ROUTE, MAX_QUESTIONS, ADOPT_NOTICE } from '../services/liveQuestionService';

const seenKey = (id) => `live_question_popup_${id}`;

const dDay = (iso) => {
    const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const days = Math.round((startOfDay(new Date(iso)) - startOfDay(new Date())) / 86400000);
    return days === 0 ? '오늘 마감' : `D-${days}`;
};

// 홈 상단 카드 + 모집마다 한 번만 뜨는 팝업. 모집 대상 회원에게만 보인다.
const LiveQuestionCard = () => {
    const navigate = useNavigate();
    const [round, setRound] = useState(null);
    const [showPopup, setShowPopup] = useState(false);

    useEffect(() => {
        fetchCurrentRound().then(({ round: r }) => {
            if (!r?.eligible || r.my_count >= MAX_QUESTIONS) return;
            setRound(r);
            if (r.my_count === 0 && !localStorage.getItem(seenKey(r.id))) {
                localStorage.setItem(seenKey(r.id), '1');
                setShowPopup(true);
            }
        }).catch(() => { });
    }, []);

    if (!round) return null;
    const open = () => navigate(LIVE_QUESTION_ROUTE);

    return (
        <>
            <div className="px-6 mb-6">
                <button onClick={open} className="w-full flex items-center gap-3 p-4 rounded-3xl bg-gradient-to-br from-[#FFE4E6] to-[#F3E8FF] border border-white/60 shadow-sm active:scale-[0.98] transition-all text-left">
                    <span className="w-12 h-12 rounded-2xl bg-white/70 flex items-center justify-center flex-shrink-0 text-[24px]">📺</span>
                    <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                            <span className="text-[15px] font-black text-[#1F1235]">김대표에게 질문하기</span>
                            <span className="px-2 py-0.5 rounded-full bg-[#E11D48] text-white text-[10px] font-black flex-shrink-0">{dDay(round.closes_at)}</span>
                        </span>
                        <span className="block text-[11px] font-bold text-[#9F1239]/80 mt-0.5 truncate">
                            {round.my_count > 0 ? `질문 ${round.my_count}개 보냄 · ${MAX_QUESTIONS - round.my_count}개 더 할 수 있어요` : round.title}
                        </span>
                    </span>
                    <span className="material-symbols-outlined text-[#E11D48] text-[20px] flex-shrink-0">chevron_right</span>
                </button>
            </div>

            {showPopup && (
                <div className="fixed inset-0 z-[200] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm sm:p-4" onClick={() => setShowPopup(false)}>
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="live-question-popup-title"
                        className="w-full max-w-lg bg-white rounded-t-[32px] sm:rounded-[32px] p-7 text-center shadow-2xl"
                        style={{ paddingBottom: 'calc(1.75rem + env(safe-area-inset-bottom, 0px))' }}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <p className="text-[44px] leading-none mb-3">📺</p>
                        <h2 id="live-question-popup-title" className="text-xl font-black text-[#1F1235] break-keep">{round.title}</h2>
                        <p className="text-sm text-[#5B4E7A] leading-relaxed whitespace-pre-wrap break-keep mt-2 mb-4">
                            {round.intro || '모델 활동하며 궁금했던 것을 김대표에게 편하게 물어보세요.'}
                        </p>
                        <p className="flex items-start gap-2 rounded-2xl bg-[#FFF1F2] border border-[#FECDD3] px-4 py-3 mb-6 text-[13px] font-bold text-[#9F1239] leading-relaxed break-keep text-left"><span aria-hidden="true">📺</span>{ADOPT_NOTICE}</p>
                        <button onClick={open} className="w-full py-4 rounded-2xl bg-gradient-to-r from-[#9333EA] to-[#C084FC] text-white font-black active:scale-[0.98] transition-all">30초 만에 질문하기</button>
                        <button onClick={() => setShowPopup(false)} className="w-full pt-4 text-sm font-bold text-[#6B7280]">다음에 할게요</button>
                    </div>
                </div>
            )}
        </>
    );
};

export default LiveQuestionCard;
