import React, { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
    fetchActiveMocaLive, fetchUpcomingMocaLive, subscribeToMocaLiveState, canAccessClassLive,
    isSubscribedToLiveReminder, addLiveReminderSubscription, removeLiveReminderSubscription,
} from '../services/mocaLiveService';
import { openLiveViewerPresence, closeLiveViewerPresence, bumpLivePeakViewers } from '../services/mocaLiveEngagementService';
import { getUserGrade, getUser } from '../services/userService';
import { useCountdownLabel } from '../hooks/useCountdownLabel';
import MocaLiveEngagement from './MocaLiveEngagement';
import { MocaLiveProductCards } from './MocaLiveProducts';

const GOLD_OR_ABOVE = ['GOLD', 'IMODEL', 'VIP'];

// RTMP(AWS IVS 등) 채널의 HLS 재생 URL을 재생하는 플레이어.
// MediaSource(hls.js)를 지원하는 브라우저는 전부 hls.js로 붙인다. Chrome/Android WebView는
// canPlayType('application/vnd.apple.mpegurl')에 "maybe"를 잘못 반환하는 경우가 있어
// (실제로는 네이티브 HLS 재생을 못 해 MEDIA_ERR_SRC_NOT_SUPPORTED로 조용히 실패함),
// canPlayType을 먼저 보지 않고 Hls.isSupported()를 우선 확인한다.
// 네이티브 HLS만 되고 MSE가 없는 환경(Safari/iOS)은 canPlayType 경로로 폴백한다.
// cover: 세로 방송 오버레이 화면용. 컨트롤 없이 화면을 꽉 채우므로, 소리 있는 자동재생이 막히면
// 음소거로 재생하고 "눌러서 소리 켜기" 버튼을 띄운다.
export const RtmpPlayer = ({ src, title, cover = false, onVertical }) => {
    const videoRef = useRef(null);
    const [needsUnmute, setNeedsUnmute] = useState(false);

    useEffect(() => {
        const video = videoRef.current;
        if (!video || !src) return;
        const play = () => video.play().catch(() => {
            video.muted = true;
            setNeedsUnmute(true);
            video.play().catch(() => {});
        });

        if (Hls.isSupported()) {
            const hls = new Hls();
            hls.loadSource(src);
            hls.attachMedia(video);
            hls.on(Hls.Events.MANIFEST_PARSED, play);
            // 네트워크가 끊겼다 붙으면(Connection reset 등) hls.js가 fatal로 멈춰 검은 화면이 되므로 스스로 재시도한다.
            let retryTimer;
            hls.on(Hls.Events.ERROR, (_, data) => {
                if (!data.fatal) return;
                if (data.type === Hls.ErrorTypes.MEDIA_ERROR) { hls.recoverMediaError(); return; }
                clearTimeout(retryTimer);
                retryTimer = setTimeout(() => hls.loadSource(src), 2000);
            });
            return () => { clearTimeout(retryTimer); hls.destroy(); };
        }

        if (video.canPlayType('application/vnd.apple.mpegurl')) {
            video.src = src;
            play();
            return;
        }
    }, [src]);

    return (
        <>
            <video
                ref={videoRef}
                className={`w-full h-full ${cover ? 'object-cover' : 'object-contain'}`}
                controls={!cover}
                autoPlay
                playsInline
                title={title}
                onLoadedMetadata={(e) => onVertical?.(e.currentTarget.videoHeight > e.currentTarget.videoWidth)}
            />
            {cover && needsUnmute && (
                <button
                    onClick={() => { videoRef.current.muted = false; setNeedsUnmute(false); }}
                    className="absolute left-1/2 -translate-x-1/2 bottom-[calc(35dvh+5rem)] z-20 flex items-center gap-1 bg-black/60 text-white text-[12px] font-black px-3 py-1.5 rounded-full"
                >
                    🔇 눌러서 소리 켜기
                </button>
            )}
        </>
    );
};

// 아직 라이브 시작 전, 방송 예정 일시(scheduled_at)만 등록된 상태의 예고 카드.
// 탭해도 재생할 콘텐츠가 없으므로 버튼이 아닌 정적 카드로 표시한다.
const UpcomingMocaLiveTeaser = ({ upcoming }) => {
    const countdownLabel = useCountdownLabel(upcoming.scheduled_at);
    const thumbnail = upcoming.cover_image_url
        || (upcoming.stream_type === 'rtmp' ? null : `https://img.youtube.com/vi/${upcoming.youtube_video_id}/hqdefault.jpg`);

    const user = getUser();
    const [subscribed, setSubscribed] = useState(null); // null = 조회 중
    const [toggling, setToggling] = useState(false);

    useEffect(() => {
        let mounted = true;
        if (!user?.id) { setSubscribed(false); return; }
        isSubscribedToLiveReminder(upcoming.id, user.id).then((v) => { if (mounted) setSubscribed(v); });
        return () => { mounted = false; };
    }, [upcoming.id, user?.id]);

    // 방송 10분 전 리마인드 푸시 신청/해제. 실제 발송은 DB의 pg_cron 스케줄러가
    // 신청자 닉네임만 골라 자동으로 처리한다 (여기선 신청 여부만 저장).
    const handleToggleSubscribe = async () => {
        if (!user?.id || toggling) return;
        setToggling(true);
        if (subscribed) {
            setSubscribed(false);
            await removeLiveReminderSubscription(upcoming.id, user.id);
        } else {
            setSubscribed(true);
            await addLiveReminderSubscription(upcoming.id, user.id, user.nickname || user.name || '');
        }
        setToggling(false);
    };

    return (
        <div className="px-6 mb-6">
            <div className="flex items-center gap-1.5 mb-3">
                <span className="w-2.5 h-2.5 rounded-full bg-violet-400" />
                <h3 className="text-[#1F1235] font-black text-base">모카TV LIVE 예고</h3>
            </div>

            <div className="relative w-full aspect-video rounded-3xl overflow-hidden shadow-md bg-gradient-to-br from-gray-800 to-gray-900">
                {thumbnail && (
                    <img
                        src={thumbnail}
                        alt={upcoming.title}
                        className="absolute inset-0 w-full h-full object-cover opacity-60"
                        loading="lazy"
                    />
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
                <span className="absolute top-3 left-3 flex items-center gap-1 bg-violet-600 text-white text-[11px] font-black px-2.5 py-1 rounded-full">
                    📅 예고
                </span>
                <div className="absolute bottom-0 left-0 right-0 p-4 flex items-end justify-between gap-3">
                    <div className="min-w-0">
                        <h4 className="text-white font-black text-[15px] leading-snug mb-0.5 line-clamp-1">{upcoming.title}</h4>
                        <p className="text-amber-300 text-xs font-black">{countdownLabel}</p>
                    </div>
                    {user?.id && subscribed !== null && (
                        <button
                            onClick={handleToggleSubscribe}
                            disabled={toggling}
                            className={`flex-shrink-0 px-3 py-2 rounded-full text-[11px] font-black transition-colors disabled:opacity-60 ${
                                subscribed ? 'bg-white text-violet-700' : 'bg-violet-600 text-white'
                            }`}
                        >
                            {subscribed ? '🔔 알림 신청됨' : '🔕 알림 받기'}
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
};

// 시청 중이던 라이브가 끝났을 때 보여주는 안내 모달
const EndedLiveModal = ({ live, onClose }) => (
    <div
        className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/90 px-4 py-6"
        onClick={onClose}
    >
        <div className="w-full max-w-sm bg-white rounded-3xl p-6 text-center" onClick={(e) => e.stopPropagation()}>
            <div className="text-[40px] mb-2">📴</div>
            <h4 className="text-[#1F1235] font-black text-base mb-1">종료된 방송입니다</h4>
            <p className="text-[13px] font-bold text-[#6B7280] mb-1 line-clamp-2">{live.title}</p>
            <p className="text-[12px] text-[#9CA3AF] mb-5 leading-relaxed">
                라이브 방송이 끝났어요. 시청해 주셔서 감사합니다!<br />
                다시보기가 등록되면 모카TV 다시보기에서 볼 수 있어요.
            </p>
            <button onClick={onClose} className="w-full py-3 rounded-2xl bg-[#8B5CF6] text-white font-black text-sm">확인</button>
        </div>
    </div>
);

// 모카 자체 라이브방송(김대표 소통/교육) 배너.
// 모델뷰티 판매방송(LiveStreamBanner)과 달리 모카 회원이면 누구나 앱 안에서 바로 시청할 수 있다.
const MocaLiveBanner = () => {
    const [live, setLive] = useState(null);
    const [upcoming, setUpcoming] = useState(null);
    const [loading, setLoading] = useState(true);
    const [showPlayer, setShowPlayer] = useState(false);
    const [viewerCount, setViewerCount] = useState(0);
    const [shareSuccess, setShareSuccess] = useState(false);

    // 시청 중이던 방송이 종료되면 모달을 그냥 닫지 않고 "종료된 방송" 안내를 보여주기 위한 스냅샷
    const [endedLive, setEndedLive] = useState(null);

    const liveRef = useRef(null);
    const showPlayerRef = useRef(false);
    useEffect(() => { liveRef.current = live; }, [live]);
    useEffect(() => { showPlayerRef.current = showPlayer; }, [showPlayer]);

    // 낙찰 안내 문자 링크(?openLive=1)로 들어오면 방송 화면(결제 카드)을 바로 연다. 한 번만.
    const autoOpenedRef = useRef(false);
    useEffect(() => {
        if (autoOpenedRef.current || !live) return;
        if (new URLSearchParams(window.location.search).get('openLive') !== '1') return;
        autoOpenedRef.current = true;
        setShowPlayer(true);
    }, [live]);

    // 클래스 전용 방송(class_id)은 해당 클래스 참석 확정자만 볼 수 있다. null = 확인 중.
    const [classAccess, setClassAccess] = useState(null);
    useEffect(() => {
        const target = live || upcoming;
        const classId = target?.class_id;
        if (!classId) { setClassAccess(true); return; }
        let mounted = true;
        setClassAccess(null);
        canAccessClassLive(getUser()?.id, classId).then((ok) => { if (mounted) setClassAccess(ok); });
        return () => { mounted = false; };
    }, [live?.id, live?.class_id, upcoming?.id, upcoming?.class_id]);

    useEffect(() => {
        let mounted = true;
        (async () => {
            const active = await fetchActiveMocaLive();
            if (!mounted) return;
            if (active) {
                setLive(active);
                setLoading(false);
                return;
            }
            const nextUp = await fetchUpcomingMocaLive();
            if (mounted) {
                setUpcoming(nextUp);
                setLoading(false);
            }
        })();
        return () => { mounted = false; };
    }, []);

    // 관리자가 방송을 시작/종료하거나 예고를 등록/수정하면 즉시 반영 (안 하면 이미 화면을
    // 열어둔 사용자에게는 종료된 뒤에도 새로고침 전까지 눌러도 재생 안 되는 죽은 썸네일이
    // 계속 남아있게 됨)
    useEffect(() => {
        const applyState = ({ active, upcoming: nextUp }) => {
            const prev = liveRef.current;
            if (prev && (!active || active.id !== prev.id)) {
                // 보던 방송이 끝났거나 다른 방송으로 바뀜: 플레이어를 열어둔 사람에게는 종료 안내를 보여준다
                if (showPlayerRef.current) setEndedLive(prev);
                setShowPlayer(false);
            }
            setLive(active);
            setUpcoming(nextUp);
        };
        const unsubscribe = subscribeToMocaLiveState(applyState);

        // Realtime이 끊겨도 종료/시작이 반영되도록 폴링 보강
        const poll = setInterval(async () => {
            const active = await fetchActiveMocaLive();
            const nextUp = active ? null : await fetchUpcomingMocaLive();
            const prev = liveRef.current;
            if ((active?.id ?? null) !== (prev?.id ?? null)) applyState({ active, upcoming: nextUp });
        }, 10000);

        return () => { clearInterval(poll); unsubscribe(); };
    }, []);

    // 플레이어를 실제로 열어놓은 동안만 시청자로 집계 (닫으면 카운트에서 빠짐)
    useEffect(() => {
        if (!showPlayer || !live?.id) return;
        // 어드민 화면이 닫혀 있어도 피크가 남도록 시청자 쪽에서도 기록 (이 탭에서 본 최댓값을 넘을 때만 전송)
        let seenMax = 0;
        const channel = openLiveViewerPresence(live.id, (n) => {
            setViewerCount(n);
            if (n > seenMax) { seenMax = n; bumpLivePeakViewers(live.id, n); }
        }, true);
        return () => {
            closeLiveViewerPresence(channel);
            setViewerCount(0);
        };
    }, [showPlayer, live?.id]);

    // 가로로 보기: 전체화면 + 가로 잠금 시도. 방향 잠금을 못 하는 기기(iOS 등)는 전체화면만 적용된다.
    const playerRef = useRef(null);
    const handleLandscape = async () => {
        try {
            if (!document.fullscreenElement) await playerRef.current?.requestFullscreen?.();
            await screen.orientation?.lock?.('landscape');
        } catch (e) { /* 미지원 기기: 무시 */ }
    };
    const closePlayer = () => {
        try { screen.orientation?.unlock?.(); if (document.fullscreenElement) document.exitFullscreen(); } catch (e) { /* 무시 */ }
        setShowPlayer(false);
    };

    // 세로(9:16) 방송 + 휴대폰 세로 화면일 때만 영상 꽉 채움 + 채팅 오버레이. 세로 여부는 영상 메타데이터로 자동 판별.
    const [videoVertical, setVideoVertical] = useState(false);
    const [narrow, setNarrow] = useState(false);
    useEffect(() => {
        const mq = window.matchMedia('(max-width: 768px) and (orientation: portrait)');
        const update = () => setNarrow(mq.matches);
        update();
        mq.addEventListener('change', update);
        return () => mq.removeEventListener('change', update);
    }, []);
    useEffect(() => { setVideoVertical(false); }, [live?.id]);
    const verticalMode = showPlayer && live?.stream_type === 'rtmp' && videoVertical && narrow;

    const handleShare = async () => {
        const shareData = {
            title: `🔴 모카TV 라이브 - ${live.title}`,
            text: `${live.streamer_name}님의 라이브 방송이 진행 중이에요! 지금 아임모카에서 함께 보세요 🎥`,
            url: window.location.href,
        };
        if (navigator.share) {
            try { await navigator.share(shareData); } catch (e) {}
        } else {
            await navigator.clipboard.writeText(window.location.href);
            setShareSuccess(true);
            setTimeout(() => setShareSuccess(false), 2500);
        }
    };

    if (loading) return null;

    const endedModal = endedLive && (
        <EndedLiveModal live={endedLive} onClose={() => setEndedLive(null)} />
    );

    if (!live) {
        // 골드모카 등급 전용 예고 / 클래스 전용 예고는 해당 회원에게만 노출
        const showTeaser = upcoming
            && !(upcoming.target_grade === 'GOLD' && !GOLD_OR_ABOVE.includes(getUserGrade()))
            && !(upcoming.class_id && classAccess !== true);
        if (!showTeaser && !endedModal) return null;
        return (
            <>
                {showTeaser && <UpcomingMocaLiveTeaser upcoming={upcoming} />}
                {endedModal}
            </>
        );
    }

    // 골드모카 등급 전용 방송은 GOLD 이상 회원에게만 노출
    if (live.target_grade === 'GOLD' && !GOLD_OR_ABOVE.includes(getUserGrade())) return null;

    // 클래스 참석 확정자 전용 방송: 확인 중이거나 확정자가 아니면 노출하지 않음
    if (live.class_id && classAccess !== true) return null;

    const thumbnail = live.cover_image_url
        || (live.stream_type === 'rtmp' ? null : `https://img.youtube.com/vi/${live.youtube_video_id}/hqdefault.jpg`);

    return (
        <>
            <div className="px-6 mb-6">
                <div className="flex items-center gap-1.5 mb-3">
                    <span className="relative flex h-2.5 w-2.5">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-500 opacity-75" />
                        <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-red-500" />
                    </span>
                    <h3 className="text-[#1F1235] font-black text-base">모카TV LIVE</h3>
                </div>

                <button
                    onClick={() => setShowPlayer(true)}
                    className="relative w-full aspect-video rounded-3xl overflow-hidden shadow-md active:scale-[0.98] transition-all text-left bg-gradient-to-br from-gray-800 to-gray-900"
                >
                    {thumbnail && (
                        <img
                            src={thumbnail}
                            alt={live.title}
                            className="absolute inset-0 w-full h-full object-cover opacity-80"
                            loading="lazy"
                        />
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/10 to-transparent" />
                    <span className="absolute top-3 left-3 flex items-center gap-1 bg-red-500 text-white text-[11px] font-black px-2.5 py-1 rounded-full">
                        <span className="w-1.5 h-1.5 rounded-full bg-white" />
                        LIVE
                    </span>
                    <div className="absolute bottom-0 left-0 right-0 p-4">
                        <h4 className="text-white font-black text-[15px] leading-snug mb-0.5 line-clamp-1">{live.title}</h4>
                        <p className="text-white/80 text-xs font-bold">{live.streamer_name}</p>
                    </div>
                </button>
            </div>

            {showPlayer && (
                <div
                    ref={playerRef}
                    className={`fixed inset-0 z-[1100] bg-black ${verticalMode ? 'overflow-hidden' : 'overflow-y-auto landscape:overflow-hidden'}`}
                >
                    {/* 세로: 영상 위 / 제품·채팅 아래. 가로: 영상 좌(전체높이) / 제품·채팅 우측 패널. 세로 방송(verticalMode): 영상 꽉 채움 + 위에 채팅 겹침 */}
                    <div className="w-full max-w-3xl mx-auto landscape:max-w-none landscape:flex landscape:h-full">
                      <div className="landscape:relative landscape:flex-1 landscape:min-w-0 landscape:h-full">
                        <div className="flex items-center justify-between h-12 px-4 landscape:absolute landscape:top-0 landscape:inset-x-0 landscape:z-10 landscape:bg-gradient-to-b landscape:from-black/70 landscape:to-transparent">
                            <div className="flex items-center gap-2 min-w-0">
                                {!verticalMode && <h4 className="text-white font-black text-sm truncate">{live.title}</h4>}
                                {!verticalMode && viewerCount > 0 && (
                                    <span className="flex-shrink-0 text-[10px] font-black text-white/70">👀 {viewerCount}명 시청 중</span>
                                )}
                            </div>
                            <div className="flex items-center gap-3 flex-shrink-0">
                                <button onClick={handleShare} className={shareSuccess ? 'text-emerald-400' : 'text-white/80 hover:text-white'}>
                                    <span className="material-symbols-outlined text-[22px]">{shareSuccess ? 'check' : 'ios_share'}</span>
                                </button>
                                {/* 가로 화면에선 불필요. 아이콘 폰트 서브셋에 screen_rotation이 없어 글자로 깨지므로 인라인 SVG 사용 */}
                                <button onClick={handleLandscape} className={`text-white/80 hover:text-white landscape:hidden ${verticalMode ? 'hidden' : ''}`} aria-label="가로로 보기">
                                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                        <rect x="3" y="8" width="13" height="9" rx="1.5" />
                                        <path d="M19 6a5 5 0 0 1 2 4M21 10l-2 .5M19 6l-.5 2" />
                                    </svg>
                                </button>
                                <button onClick={closePlayer} className="text-white/80 hover:text-white" aria-label="닫기">
                                    <span className="material-symbols-outlined text-[26px]">close</span>
                                </button>
                            </div>
                        </div>
                        {/* 화면 높이 기준 전체화면형: 세로 영상도 크게, 가로 모드에서는 화면 전체 높이 */}
                        <div className={`relative w-full bg-black ${verticalMode ? 'h-[calc(100dvh-3rem)] overflow-hidden' : 'h-[62dvh] landscape:h-full'}`}>
                            {live.stream_type === 'rtmp' ? (
                                <RtmpPlayer src={live.playback_url} title={live.title} cover={verticalMode} onVertical={setVideoVertical} />
                            ) : (
                                <iframe
                                    src={`https://www.youtube.com/embed/${live.youtube_video_id}?autoplay=1&rel=0`}
                                    title={live.title}
                                    className="w-full h-full"
                                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                                    allowFullScreen
                                />
                            )}
                            {verticalMode && (
                                <>
                                    <div className="absolute top-3 left-3 z-10 pointer-events-none">
                                        <div className="flex items-center gap-1.5">
                                            <span className="flex items-center gap-1 bg-red-500 text-white text-[11px] font-black px-2.5 py-1 rounded-full">
                                                <span className="w-1.5 h-1.5 rounded-full bg-white" />
                                                LIVE
                                            </span>
                                            {viewerCount > 0 && (
                                                <span className="bg-black/50 text-white text-[11px] font-black px-2.5 py-1 rounded-full">👀 {viewerCount}</span>
                                            )}
                                        </div>
                                        <p className="mt-1.5 max-w-[60vw] truncate text-white text-[13px] font-bold [text-shadow:0_1px_3px_rgba(0,0,0,0.9)]">{live.title}</p>
                                    </div>
                                    {/* 빈 곳 터치는 영상으로 통과. 상품·게임카드·채팅·입력창만 터치에 반응 */}
                                    <div className="absolute inset-x-0 bottom-0 z-10 flex flex-col pointer-events-none">
                                        <div className="px-3 pointer-events-auto"><MocaLiveProductCards slugs={live.mb_products} /></div>
                                        <MocaLiveEngagement liveId={live.id} overlay />
                                    </div>
                                </>
                            )}
                        </div>
                      </div>
                      {!verticalMode && <div className="px-4 pb-6 landscape:flex landscape:flex-col landscape:flex-none landscape:w-[30%] landscape:min-w-[320px] landscape:h-full landscape:overflow-y-auto landscape:overflow-x-hidden landscape:pt-3 landscape:pb-3 landscape:bg-[#111]">
                            <MocaLiveProductCards slugs={live.mb_products} />
                            <MocaLiveEngagement liveId={live.id} />
                      </div>}
                    </div>
                </div>
            )}
        </>
    );
};

export default MocaLiveBanner;
