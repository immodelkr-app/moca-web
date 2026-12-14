import React, { useEffect, useRef, useState } from 'react';
import {
    fetchVisibleRpsGame, subscribeToRpsGame, fetchMyRpsEntries, submitRpsPick,
    fetchServerClockOffset, RPS_EMOJI, RPS_LABEL,
} from '../services/mocaLiveEngagementService';

const PICKS = ['scissors', 'rock', 'paper'];
const PICK_ERRORS = {
    too_late: '시간이 지났어요.',
    eliminated: '이미 탈락했어요.',
    not_open: '지금은 선택할 수 없어요.',
};

// 시청자용 가위바위보 서바이벌 카드. 카운트다운은 서버 시계 오프셋으로 보정하고, 마감·자격 판정은 서버(RPC)가 한다.
const MocaLiveRpsCard = ({ liveId, myNickname }) => {
    const [game, setGame] = useState(null);
    const [mine, setMine] = useState({}); // { [round]: { pick, result } }
    const [remainingSec, setRemainingSec] = useState(0);
    const [error, setError] = useState('');
    const offsetRef = useRef(0);

    useEffect(() => {
        if (!liveId) return;
        let mounted = true;
        fetchServerClockOffset().then((o) => { offsetRef.current = o; });

        const load = async () => {
            const g = await fetchVisibleRpsGame(liveId);
            if (mounted) setGame(g);
        };
        load();
        const poll = setInterval(load, 3000); // Realtime 누락 대비 폴링 보강
        const unsubscribe = subscribeToRpsGame(liveId, (updated) => {
            if (!mounted || !updated) return;
            setGame(['open', 'closed'].includes(updated.status) ? updated : null);
        });
        return () => { mounted = false; clearInterval(poll); unsubscribe(); };
    }, [liveId]);

    // 게임/라운드/판정이 바뀔 때마다 내 기록 다시 조회
    const gameId = game?.id;
    const stateKey = `${gameId}:${game?.round}:${game?.round_status}:${game?.status}`;
    useEffect(() => {
        setError('');
        if (!gameId) { setMine({}); return; }
        let mounted = true;
        fetchMyRpsEntries(gameId, myNickname).then((m) => { if (mounted) setMine(m); });
        return () => { mounted = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [stateKey]);

    const picking = game?.status === 'open' && game?.round_status === 'picking';
    useEffect(() => {
        if (!picking) return;
        const tick = () => setRemainingSec(Math.max(0, Math.ceil(
            (new Date(game.round_closes_at).getTime() - (Date.now() + offsetRef.current)) / 1000
        )));
        tick();
        const timer = setInterval(tick, 200);
        return () => clearInterval(timer);
    }, [picking, game?.round_closes_at]);

    if (!game) return null;

    const round = game.round;
    const myRound = mine[round];
    const eligible = game.eligible_round === 0 || mine[game.eligible_round]?.result === 'win';
    const isWinner = game.status === 'closed' && (game.winner_nicknames || []).includes(myNickname);

    const handlePick = async (pick) => {
        if (myRound || !eligible || remainingSec <= 0) return;
        setError('');
        setMine((m) => ({ ...m, [round]: { pick, result: null } })); // optimistic
        const res = await submitRpsPick(game.id, myNickname, pick);
        if (res === 'ok' || res === 'already') return;
        setMine((m) => { const next = { ...m }; delete next[round]; return next; });
        setError(PICK_ERRORS[res] || '선택에 실패했어요. 다시 눌러주세요.');
    };

    let body;
    if (game.status === 'closed') {
        body = (
            <div className="text-center py-1">
                <p className="text-[13px] font-black text-[#1F1235]">🏆 최종 승자: {(game.winner_nicknames || []).join(', ') || '없음'}</p>
                {isWinner && <p className="text-[12px] font-black text-emerald-600 mt-1">🎉 축하합니다! 포인트 지급을 기다려주세요.</p>}
            </div>
        );
    } else if (game.round_status === 'idle') {
        body = <p className="text-[13px] font-bold text-[#1F1235] text-center py-1">곧 1라운드가 시작돼요! 김대표를 이겨보세요 ✊✌️✋</p>;
    } else if (picking && remainingSec > 0) {
        body = (
            <div className="text-center">
                <p className="text-[34px] font-black text-[#E11D48] leading-none mb-2 tabular-nums">{remainingSec}</p>
                {!eligible ? (
                    <p className="text-[12px] font-bold text-[#9CA3AF]">탈락했어요. 생존자들의 대결을 지켜봐 주세요 👀</p>
                ) : myRound ? (
                    <p className="text-[13px] font-black text-[#9333EA]">{RPS_EMOJI[myRound.pick]} 선택 완료! 김대표의 선택을 기다려요</p>
                ) : (
                    <div className="flex gap-2">
                        {PICKS.map((p) => (
                            <button
                                key={p}
                                onClick={() => handlePick(p)}
                                className="flex-1 py-3 rounded-2xl bg-[#F5F0FF] border-2 border-[#E8E0FA] active:scale-95 active:border-[#9333EA] transition-all"
                            >
                                <span className="block text-[30px] leading-none">{RPS_EMOJI[p]}</span>
                                <span className="block text-[11px] font-black text-[#5B4E7A] mt-1">{RPS_LABEL[p]}</span>
                            </button>
                        ))}
                    </div>
                )}
            </div>
        );
    } else if (picking) {
        body = (
            <div className="text-center py-1">
                <p className="text-[14px] font-black text-[#1F1235]">마감! 김대표의 선택은…? 🥁</p>
                {myRound && <p className="text-[12px] font-bold text-[#9333EA] mt-1">내 선택: {RPS_EMOJI[myRound.pick]} {RPS_LABEL[myRound.pick]}</p>}
            </div>
        );
    } else {
        // revealed
        const voided = game.last_round_survivors === 0;
        const result = myRound?.result;
        body = (
            <div className="text-center py-1">
                <p className="text-[13px] font-bold text-[#5B4E7A]">김대표의 선택</p>
                <p className="text-[38px] leading-none my-1">{RPS_EMOJI[game.host_pick]}</p>
                {voided ? (
                    <p className="text-[13px] font-black text-[#E11D48]">전원 탈락! 같은 멤버로 다시 한 번 🔁</p>
                ) : result === 'win' ? (
                    <p className="text-[14px] font-black text-emerald-600">이겼어요! 통과 🎉 (생존 {game.survivor_count}명)</p>
                ) : result === 'tie' ? (
                    <p className="text-[13px] font-black text-[#9CA3AF]">비겼어요… 탈락 😢</p>
                ) : result === 'lose' ? (
                    <p className="text-[13px] font-black text-[#9CA3AF]">졌어요… 탈락 😢</p>
                ) : (
                    <p className="text-[12px] font-bold text-[#5B4E7A]">생존 {game.survivor_count}명이 다음 대결로!</p>
                )}
            </div>
        );
    }

    return (
        <div className="rounded-2xl bg-white/95 backdrop-blur px-4 py-3 shadow-lg">
            <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-1.5">
                    <span className="text-[13px]">✊</span>
                    <p className="text-[12px] font-black text-[#1F1235]">김대표와 가위바위보</p>
                </div>
                <span className="text-[10px] font-bold text-[#9CA3AF]">
                    {round > 0 ? `${round}라운드 · ` : ''}최종 {game.winner_target}명
                </span>
            </div>
            {game.prize_label && <p className="text-[11px] font-bold text-[#9333EA] mb-2">🎁 {game.prize_label}</p>}
            {body}
            {error && <p className="text-[11px] font-bold text-red-500 mt-1.5 text-center">{error}</p>}
        </div>
    );
};

export default MocaLiveRpsCard;
