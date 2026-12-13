import React, { useEffect, useRef, useState } from 'react';
import { getUser } from '../services/userService';
import {
    fetchLiveChatMessages, sendLiveChatMessage, subscribeToLiveChat,
    openLiveHeartChannel, closeLiveHeartChannel, broadcastLiveHeart, incrementLiveHeart,
    fetchVisibleQuiz, subscribeToLiveQuiz, fetchMyQuizAnswer, submitQuizAnswer,
    fetchVisibleNumberGame, subscribeToNumberGame, fetchMyNumberGameEntry, submitNumberGuess,
    fetchVisibleKeywordEvent, subscribeToKeywordEvent, fetchMyKeywordEntry, subscribeToKeywordEntries,
    fetchPinnedMessage, subscribeToPinnedMessage,
} from '../services/mocaLiveEngagementService';

import MocaLiveAuctionCard from './MocaLiveAuctionCard';

let heartUid = 0;

// 모카TV 라이브 시청 중 소통 기능: 실시간 채팅 + 하트 + 실시간 퀴즈.
// 영상 플레이어 아래(또는 옆)에 붙여서 쓰는 오버레이형 컴포넌트.
// overlay: 세로 방송 화면에서 영상 위에 겹쳐 보이는 유튜브 라이브식 채팅 (MocaLiveBanner verticalMode)
const MocaLiveEngagement = ({ liveId, overlay = false }) => {
    const user = getUser();
    const myNickname = user?.nickname || user?.name || '익명모카';

    const [messages, setMessages] = useState([]);
    const [inputValue, setInputValue] = useState('');
    const [sending, setSending] = useState(false);
    const messagesEndRef = useRef(null);

    const [pinned, setPinned] = useState(null);

    const [hearts, setHearts] = useState([]);
    const heartChannelRef = useRef(null);

    const [quiz, setQuiz] = useState(null);
    const [myAnswer, setMyAnswer] = useState(null);
    const [submittingAnswer, setSubmittingAnswer] = useState(false);

    const [numberGame, setNumberGame] = useState(null);
    const [myNumberEntry, setMyNumberEntry] = useState(null);
    const [guessInput, setGuessInput] = useState('');
    const [submittingGuess, setSubmittingGuess] = useState(false);
    const [guessError, setGuessError] = useState('');

    const [keywordEvent, setKeywordEvent] = useState(null);
    const [myKeywordEntry, setMyKeywordEntry] = useState(null);

    // 채팅
    useEffect(() => {
        if (!liveId) return;
        let mounted = true;

        fetchLiveChatMessages(liveId).then((data) => { if (mounted) setMessages(data); });
        const unsubscribe = subscribeToLiveChat(liveId, (msg) => {
            setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
        });

        // Realtime 웹소켓이 조용히 끊기거나 구독에 실패해도 채팅이 멈추지 않도록 폴링으로 보강한다.
        // id 기준으로 병합해 Realtime과 중복되지 않는다.
        const poll = setInterval(async () => {
            const latest = await fetchLiveChatMessages(liveId);
            if (!mounted || latest.length === 0) return;
            setMessages((prev) => {
                const known = new Set(prev.map((m) => m.id));
                const fresh = latest.filter((m) => !known.has(m.id));
                return fresh.length ? [...prev, ...fresh] : prev;
            });
        }, 3000);

        return () => { mounted = false; clearInterval(poll); unsubscribe(); };
    }, [liveId]);

    useEffect(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, [messages]);

    // 고정 댓글
    useEffect(() => {
        if (!liveId) return;
        let mounted = true;

        fetchPinnedMessage(liveId).then((data) => { if (mounted) setPinned(data); });
        const unsubscribe = subscribeToPinnedMessage(liveId, (updated) => {
            if (!mounted) return;
            setPinned(updated?.pinned_message ? updated : null);
        });

        // 고정 댓글도 Realtime 누락 대비 폴링 보강
        const poll = setInterval(async () => {
            const data = await fetchPinnedMessage(liveId);
            if (!mounted) return;
            setPinned((prev) => (
                (prev?.pinned_message || null) === (data?.pinned_message || null)
                && (prev?.pinned_message_at || null) === (data?.pinned_message_at || null)
                    ? prev : data
            ));
        }, 5000);

        return () => { mounted = false; clearInterval(poll); unsubscribe(); };
    }, [liveId]);

    const handleSendMessage = async (e) => {
        e.preventDefault();
        const text = inputValue.trim();
        if (!text || sending) return;

        setSending(true);
        setInputValue('');
        await sendLiveChatMessage(liveId, myNickname, text);
        setSending(false);
    };

    // 하트 - 리스닝/전송을 채널 하나로 재사용 (같은 topic을 중복 join하지 않도록)
    useEffect(() => {
        if (!liveId) return;
        const channel = openLiveHeartChannel(liveId, () => spawnHeart());
        heartChannelRef.current = channel;
        return () => {
            closeLiveHeartChannel(channel);
            heartChannelRef.current = null;
        };
    }, [liveId]);

    const spawnHeart = () => {
        const id = heartUid++;
        const left = 10 + Math.random() * 70;
        setHearts((prev) => [...prev, { id, left }]);
        setTimeout(() => {
            setHearts((prev) => prev.filter((h) => h.id !== id));
        }, 1800);
    };

    const handleTapHeart = () => {
        spawnHeart();
        broadcastLiveHeart(heartChannelRef.current);
        incrementLiveHeart(liveId);
    };

    // 실시간 퀴즈
    useEffect(() => {
        if (!liveId) return;
        let mounted = true;

        const load = async () => {
            const q = await fetchVisibleQuiz(liveId);
            if (!mounted) return;
            setQuiz(q);
            if (!q) setMyAnswer(null);
        };
        load();
        // Realtime 누락 대비 폴링 보강 (내 제출 내역은 값이 있을 때만 덮어써 낙관적 UI를 지우지 않음)
        const poll = setInterval(load, 4000);

        const unsubscribe = subscribeToLiveQuiz(liveId, async (updated) => {
            if (!mounted || !updated) return;
            if (updated.status === 'archived') { setQuiz(null); setMyAnswer(null); return; }
            setQuiz(updated);
            const ans = await fetchMyQuizAnswer(updated.id, myNickname);
            if (mounted) setMyAnswer(ans);
        });

        return () => { mounted = false; clearInterval(poll); unsubscribe(); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [liveId]);

    const handleAnswer = async (optionIndex) => {
        if (!quiz || quiz.status !== 'open' || myAnswer || submittingAnswer) return;
        setSubmittingAnswer(true);
        setMyAnswer({ selected_option_index: optionIndex, is_correct: null }); // optimistic
        const { error } = await submitQuizAnswer(quiz.id, liveId, myNickname, optionIndex);
        if (error) setMyAnswer(null);
        setSubmittingAnswer(false);
    };

    // 숫자 맞추기
    useEffect(() => {
        if (!liveId) return;
        let mounted = true;

        const load = async () => {
            const g = await fetchVisibleNumberGame(liveId);
            if (!mounted) return;
            setNumberGame(g);
            if (!g) setMyNumberEntry(null);
        };
        load();
        const poll = setInterval(load, 4000);

        const unsubscribe = subscribeToNumberGame(liveId, async (updated) => {
            if (!mounted || !updated) return;
            if (updated.status === 'archived') { setNumberGame(null); setMyNumberEntry(null); return; }
            setNumberGame(updated);
        });

        return () => { mounted = false; clearInterval(poll); unsubscribe(); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [liveId]);

    // 퀴즈/키워드 이벤트도 id가 바뀌면 이전 내 기록을 버리고 새로 조회
    const quizId = quiz?.id;
    useEffect(() => {
        setMyAnswer(null);
        if (!quizId) return;
        let mounted = true;
        fetchMyQuizAnswer(quizId, myNickname).then((ans) => { if (mounted && ans) setMyAnswer(ans); });
        return () => { mounted = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [quizId]);
    const keywordEventId = keywordEvent?.id;
    useEffect(() => {
        setMyKeywordEntry(null);
        if (!keywordEventId) return;
        let mounted = true;
        fetchMyKeywordEntry(keywordEventId, myNickname).then((entry) => { if (mounted && entry) setMyKeywordEntry(entry); });
        return () => { mounted = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [keywordEventId]);

    // 게임이 바뀌면(연달아 두 번째 게임 등) 이전 게임의 제출 기록/입력값을 버리고 새 게임 기준으로 다시 조회
    const numberGameId = numberGame?.id;
    useEffect(() => {
        setMyNumberEntry(null);
        setGuessInput('');
        setGuessError('');
        if (!numberGameId) return;
        let mounted = true;
        fetchMyNumberGameEntry(numberGameId, myNickname).then((entry) => {
            if (mounted && entry) setMyNumberEntry(entry);
        });
        return () => { mounted = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [numberGameId]);

    const handleSubmitGuess = async (e) => {
        e.preventDefault();
        setGuessError('');
        if (!numberGame || numberGame.status !== 'open' || myNumberEntry || submittingGuess) return;

        const guess = Number(guessInput);
        if (!Number.isInteger(guess) || guess < numberGame.min_value || guess > numberGame.max_value) {
            setGuessError(`${numberGame.min_value}~${numberGame.max_value} 사이 숫자를 입력해주세요.`);
            return;
        }

        setSubmittingGuess(true);
        const { result, error } = await submitNumberGuess(numberGame.id, liveId, myNickname, guess);
        setSubmittingGuess(false);

        if (error) {
            setGuessError(error.message?.includes('duplicate') ? '이미 참여하셨어요.' : '제출에 실패했습니다.');
            return;
        }
        setMyNumberEntry({ guess, is_correct: result?.is_correct, is_winner: result?.is_winner, winner_rank: result?.winner_rank });
        if (result?.game_closed) setNumberGame((g) => (g ? { ...g, status: 'closed' } : g));
    };

    // 키워드 정답 맞추기 (참여는 채팅 입력 그대로 사용, 별도 제출 UI 없음)
    useEffect(() => {
        if (!liveId) return;
        let mounted = true;

        const load = async () => {
            const ev = await fetchVisibleKeywordEvent(liveId);
            if (!mounted) return;
            setKeywordEvent(ev);
            if (!ev) setMyKeywordEntry(null);
        };
        load();
        const poll = setInterval(load, 4000);

        const unsubscribeEvent = subscribeToKeywordEvent(liveId, (updated) => {
            if (!mounted || !updated) return;
            if (updated.status === 'archived') { setKeywordEvent(null); setMyKeywordEntry(null); return; }
            setKeywordEvent(updated);
        });
        const unsubscribeEntries = subscribeToKeywordEntries(liveId, (entry) => {
            if (!mounted || entry.user_nickname !== myNickname) return;
            setMyKeywordEntry(entry);
        });

        return () => { mounted = false; clearInterval(poll); unsubscribeEvent(); unsubscribeEntries(); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [liveId]);

    const formatTime = (iso) => {
        if (!iso) return '';
        return new Date(iso).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });
    };

    const heartButton = (
        <button
            type="button"
            onClick={handleTapHeart}
            className={`w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0 active:scale-90 transition-all ${overlay ? 'absolute right-3 bottom-14 bg-black/40 pointer-events-auto' : 'relative bg-white/10'}`}
        >
            <span className="material-symbols-outlined text-[18px] text-red-400">favorite</span>
            {hearts.map((h) => (
                <span
                    key={h.id}
                    className="absolute bottom-1/2 text-red-400 text-[16px] pointer-events-none animate-moca-heart-float"
                    style={{ left: `${h.left}%` }}
                >
                    ❤️
                </span>
            ))}
        </button>
    );
    const shadow = overlay ? { textShadow: '0 1px 3px rgba(0,0,0,0.9)' } : undefined;

    return (
        <div className={overlay ? 'w-full flex flex-col gap-2' : 'w-full flex flex-col gap-2 mt-2 landscape:flex-1 landscape:min-h-0'}>
          <div className={overlay ? 'px-3 flex flex-col gap-2 pointer-events-auto' : 'contents'}>
            <MocaLiveAuctionCard liveId={liveId} myNickname={myNickname} />

            {/* 키워드 정답 맞추기 카드 - 참여는 채팅 입력 그대로, 별도 제출 UI 없음 */}
            {keywordEvent && (
                <div className="rounded-2xl bg-white/95 backdrop-blur px-4 py-3 shadow-lg">
                    <div className="flex items-center justify-between mb-1.5">
                        <div className="flex items-center gap-1.5">
                            <span className="text-[13px]">💬</span>
                            <p className="text-[12px] font-black text-[#1F1235]">정답 맞추기 이벤트</p>
                        </div>
                        <span className="text-[10px] font-bold text-[#9CA3AF]">
                            {keywordEvent.current_winner_count}/{keywordEvent.winner_count}명 당첨
                        </span>
                    </div>
                    <p className="text-[12.5px] font-bold text-[#5B4E7A] mb-1 leading-snug">
                        방송에서 나온 정답을 채팅창에 그대로 쳐보세요! 정답이 들어있으면 자동으로 당첨돼요.
                    </p>
                    {keywordEvent.choices?.length > 0 && (
                        <ol className="mb-1.5 space-y-1">
                            {keywordEvent.choices.map((c, i) => (
                                <li key={i} className="px-3 py-1.5 rounded-lg bg-[#F5F0FF] text-[12px] font-bold text-[#1F1235]">{i + 1}. {c}</li>
                            ))}
                        </ol>
                    )}
                    {keywordEvent.prize_label && (
                        <p className="text-[11px] font-bold text-[#9333EA] mb-1">🎁 {keywordEvent.prize_label}</p>
                    )}
                    {myKeywordEntry ? (
                        <p className="text-[11px] font-black text-emerald-600 mt-1">🎉 정답입니다! ({myKeywordEntry.winner_rank}번째 당첨) 포인트 지급을 기다려주세요.</p>
                    ) : keywordEvent.status === 'closed' ? (
                        <p className="text-[11px] font-bold text-[#9CA3AF] mt-1">마감되었습니다. 다음 이벤트를 노려보세요!</p>
                    ) : null}
                </div>
            )}

            {/* 숫자 맞추기 카드 */}
            {numberGame && (
                <div className="rounded-2xl bg-white/95 backdrop-blur px-4 py-3 shadow-lg">
                    <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center gap-1.5">
                            <span className="text-[13px]">🔢</span>
                            <p className="text-[12px] font-black text-[#1F1235]">숫자 맞추기</p>
                        </div>
                        <span className="text-[10px] font-bold text-[#9CA3AF]">
                            {numberGame.current_winner_count}/{numberGame.winner_count}명 당첨
                        </span>
                    </div>
                    <p className="text-[13px] font-bold text-[#1F1235] mb-1 leading-snug">
                        {numberGame.min_value}~{numberGame.max_value} 사이 숫자를 맞혀보세요!
                    </p>
                    {numberGame.prize_label && (
                        <p className="text-[11px] font-bold text-[#9333EA] mb-2.5">🎁 {numberGame.prize_label}</p>
                    )}

                    {numberGame.status === 'open' && !myNumberEntry && (
                        <form onSubmit={handleSubmitGuess} className="flex items-center gap-2">
                            <input
                                type="number"
                                value={guessInput}
                                onChange={(e) => setGuessInput(e.target.value)}
                                min={numberGame.min_value}
                                max={numberGame.max_value}
                                placeholder="숫자 입력"
                                className="flex-1 px-3 py-2 rounded-xl border border-[#E8E0FA] text-[13px] font-bold"
                            />
                            <button
                                type="submit"
                                disabled={!guessInput || submittingGuess}
                                className="px-4 py-2 rounded-xl bg-[#9333EA] text-white text-[12px] font-black disabled:opacity-40"
                            >
                                {submittingGuess ? '제출 중...' : '제출'}
                            </button>
                        </form>
                    )}
                    {guessError && <p className="text-[11px] font-bold text-red-500 mt-1.5">{guessError}</p>}

                    {myNumberEntry && (
                        <div className="mt-1">
                            <p className="text-[12px] font-bold text-[#1F1235]">
                                내가 제출한 숫자: <span className="text-[#9333EA]">{myNumberEntry.guess}</span>
                            </p>
                            {myNumberEntry.is_winner ? (
                                <p className="text-[11px] font-black text-emerald-600 mt-1">🎉 정답입니다! ({myNumberEntry.winner_rank}번째 당첨) 포인트 지급을 기다려주세요.</p>
                            ) : numberGame.status === 'closed' ? (
                                <p className="text-[11px] font-bold text-[#9CA3AF] mt-1">아쉬워요, 다음 게임을 노려보세요!</p>
                            ) : (
                                <p className="text-[11px] font-bold text-[#9333EA] mt-1">제출 완료! 결과를 기다려주세요.</p>
                            )}
                        </div>
                    )}
                    {numberGame.status === 'closed' && !myNumberEntry && (
                        <p className="text-[11px] font-bold text-[#9CA3AF] mt-1">마감되었습니다.</p>
                    )}
                </div>
            )}

            {/* 실시간 퀴즈 카드 */}
            {quiz && (
                <div className="rounded-2xl bg-white/95 backdrop-blur px-4 py-3 shadow-lg">
                    <div className="flex items-center gap-1.5 mb-2">
                        <span className="text-[13px]">🎮</span>
                        <p className="text-[12px] font-black text-[#1F1235]">
                            {quiz.status === 'open' ? '실시간 퀴즈' : '퀴즈 결과'}
                        </p>
                    </div>
                    <p className="text-[13px] font-bold text-[#1F1235] mb-2.5 leading-snug">{quiz.question}</p>
                    <div className="flex flex-col gap-1.5">
                        {(quiz.options || []).map((opt, idx) => {
                            const isMine = myAnswer?.selected_option_index === idx;
                            const isCorrectReveal = quiz.status === 'closed' && quiz.correct_option_index === idx;
                            let cls = 'border-[#E8E0FA] text-[#1F1235] bg-white';
                            if (quiz.status === 'closed') {
                                if (isCorrectReveal) cls = 'border-emerald-400 bg-emerald-50 text-emerald-700';
                                else if (isMine) cls = 'border-red-300 bg-red-50 text-red-500';
                            } else if (isMine) {
                                cls = 'border-[#9333EA] bg-[#F3E8FF] text-[#9333EA]';
                            }
                            return (
                                <button
                                    key={idx}
                                    onClick={() => handleAnswer(idx)}
                                    disabled={quiz.status !== 'open' || !!myAnswer}
                                    className={`w-full text-left px-3 py-2 rounded-xl border text-[12.5px] font-bold transition-colors disabled:cursor-default ${cls}`}
                                >
                                    {opt}
                                    {isMine && ' · 내 답변'}
                                    {isCorrectReveal && ' · 정답 ✅'}
                                </button>
                            );
                        })}
                    </div>
                    {quiz.status === 'open' && myAnswer && (
                        <p className="text-[11px] font-bold text-[#9333EA] mt-2">제출 완료! 결과 발표를 기다려주세요.</p>
                    )}
                    {quiz.status === 'closed' && myAnswer?.is_correct === true && (
                        <p className="text-[11px] font-black text-emerald-600 mt-2">🎉 정답입니다! 포인트 지급을 기다려주세요.</p>
                    )}
                    {quiz.status === 'closed' && myAnswer?.is_correct === false && (
                        <p className="text-[11px] font-bold text-[#9CA3AF] mt-2">아쉬워요, 다음 퀴즈를 노려보세요!</p>
                    )}
                </div>
            )}
          </div>

            {/* 채팅 + 하트 */}
            <div className={overlay
                ? 'relative h-[35dvh] flex flex-col bg-gradient-to-b from-transparent to-black/70'
                : 'rounded-2xl bg-black/40 backdrop-blur overflow-hidden flex flex-col landscape:flex-1 landscape:min-h-0'}>
                {pinned && (
                    <div className="flex items-start gap-1.5 px-3 py-2 bg-amber-400/15 border-b border-amber-400/20">
                        <span className="text-[12px] flex-shrink-0 mt-0.5">📌</span>
                        <p className="text-[12px] leading-snug font-bold text-amber-200 break-words">
                            {pinned.pinned_message_author && (
                                <span className="text-amber-300 font-black">{pinned.pinned_message_author}: </span>
                            )}
                            {pinned.pinned_message}
                        </p>
                    </div>
                )}
                <div
                    className={overlay
                        ? 'flex-1 min-h-0 overflow-y-auto pl-3 pr-14 py-2 flex flex-col gap-1.5 hide-scrollbar pointer-events-auto'
                        : 'h-40 landscape:h-auto landscape:flex-1 landscape:min-h-[10rem] overflow-y-auto px-3 py-2 flex flex-col gap-1.5 hide-scrollbar'}
                    // 위쪽 30%는 서서히 흐려져 오래된 댓글이 사라지는 효과
                    style={overlay ? { maskImage: 'linear-gradient(to bottom, transparent, #000 30%)', WebkitMaskImage: 'linear-gradient(to bottom, transparent, #000 30%)' } : undefined}
                >
                    {overlay && <div className="mt-auto" />}
                    {messages.length === 0 && (
                        <p className="text-[11px] text-white/50 font-bold text-center py-4">첫 채팅을 남겨보세요!</p>
                    )}
                    {messages.map((msg, idx) => (
                        <div
                            key={msg.id || idx}
                            className={`flex items-baseline gap-1.5 text-[12px] leading-snug ${msg.is_host ? 'bg-amber-400/15 rounded-lg px-1.5 py-1 -mx-1.5' : ''}`}
                        >
                            <span style={shadow} className={`font-black flex-shrink-0 ${msg.is_host ? 'text-amber-300' : 'text-[#C084FC]'} ${overlay ? 'bg-black/35 rounded px-1' : ''}`}>
                                {msg.is_host && '👑 '}{msg.user_nickname}
                            </span>
                            <span style={shadow} className={`font-medium break-words ${msg.is_host ? 'text-amber-100' : 'text-white/90'}`}>{msg.masked_message || msg.message}</span>
                            <span className="text-[9px] text-white/40 flex-shrink-0 ml-auto">{formatTime(msg.created_at)}</span>
                        </div>
                    ))}
                    <div ref={messagesEndRef} />
                </div>

                {overlay && heartButton}
                <form onSubmit={handleSendMessage} className={`flex items-center gap-2 px-2.5 py-2 ${overlay ? 'pointer-events-auto' : 'border-t border-white/10'}`}>
                    <input
                        value={inputValue}
                        onChange={(e) => setInputValue(e.target.value)}
                        placeholder="응원 메시지를 남겨보세요"
                        maxLength={200}
                        className={`flex-1 min-w-0 ${overlay ? 'bg-black/40 backdrop-blur border border-white/20' : 'bg-white/10'} rounded-full px-3.5 py-2 text-[12.5px] text-white placeholder-white/40 outline-none font-medium`}
                    />
                    <button
                        type="submit"
                        disabled={!inputValue.trim() || sending}
                        className="w-9 h-9 rounded-full bg-[#9333EA] flex items-center justify-center flex-shrink-0 disabled:opacity-30 active:scale-90 transition-all"
                    >
                        <span className="material-symbols-outlined text-[16px] text-white">send</span>
                    </button>
                    {!overlay && heartButton}
                </form>
            </div>

            <style>{`
                @keyframes moca-heart-float {
                    0% { transform: translate(-50%, 0) scale(0.6); opacity: 0; }
                    15% { opacity: 1; }
                    100% { transform: translate(-50%, -90px) scale(1.1); opacity: 0; }
                }
                .animate-moca-heart-float { animation: moca-heart-float 1.8s ease-out forwards; }
            `}</style>
        </div>
    );
};

export default MocaLiveEngagement;
