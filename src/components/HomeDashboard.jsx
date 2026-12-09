import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getUser, getUserGrade, syncUserGrade, GRADE_INFO, GRADE_EMOJI } from '../services/userService';
import { checkGoldEligibilityWithAutoUpgrade } from '../services/goldEligibilityService';
import { fetchMessagesList } from '../services/messageService';
import { fetchAttendanceProgress, submitAttendanceCheck } from '../services/attendanceService';
import { fetchNewContentFlags, markContentSeen } from '../services/newContentService';
import ProfileEditModal from './ProfileEditModal';
import ModelBeautyBanner from './ModelBeautyBanner';
import TrialCampaignBanner from './TrialCampaignBanner';
import LiveStreamBanner from './LiveStreamBanner';
import MocaLiveBanner from './MocaLiveBanner';
import GoldGateModal from './GoldGateModal';
import MocaLiveReplaySection from './MocaLiveReplaySection';
import MocaGramStrip from './MocaGramStrip';
import NowRecruitingSection from './NowRecruitingSection';

const TOUR_ITEMS = [
    { icon: 'event_note', label: '투어일지', route: '/home/diary', color: 'text-[#8B5CF6]', bgLight: 'bg-[#F3E8FF]' },
    { icon: 'manage_accounts', label: '프로필 관리', route: '/home/smart-profile', color: 'text-[#8B5CF6]', bgLight: 'bg-[#F3E8FF]' },
    { icon: 'calendar_month', label: '투어 캘린더', route: '/home/calendar', color: 'text-[#8B5CF6]', bgLight: 'bg-[#F3E8FF]' },
    { icon: 'forum', label: '궁금해요(Q&A)', route: '/home/qna', color: 'text-[#8B5CF6]', bgLight: 'bg-[#F3E8FF]' },
];

const COMMUNITY_ITEMS = [
    { icon: 'campaign', label: '모카캐스팅', route: '/home/castings', newKey: 'casting', color: 'text-[#7C3AED]', bgLight: 'bg-[#EDE9FE]' },
    { icon: 'photo_camera', label: '모카그램', route: '/home/cert', newKey: 'cert', color: 'text-[#6D28D9]', bgLight: 'bg-[#EDE9FE]' },
    { icon: 'smart_display', label: '모카TV', route: '/home/tv', color: 'text-[#6D28D9]', bgLight: 'bg-[#EDE9FE]' },
    { icon: 'quiz', label: '모카퀴즈', route: '/home/quiz', color: 'text-[#A21CAF]', bgLight: 'bg-[#FAE8FF]' },
    // 신규 가입자는 GOLD로 시작하므로 당분간 숨김 (유료화 때 다시 노출)
    // { icon: 'workspace_premium', label: '등급 신청하기', route: '/upgrade', color: 'text-[#D97706]', bgLight: 'bg-[#FEF3C7]' },
];

const HomeDashboard = () => {
    const navigate = useNavigate();
    const user = getUser();
    const [grade, setGrade] = useState(getUserGrade() || 'SILVER');
    const nickname = user?.nickname || user?.name || '모카';

    const [noticesList, setNoticesList] = useState([
        '📢 [필독] 프로필 관리 PPT 마이박스 & 구글 공유 설정 방법',
        '🎬 [오디션] 2026 S/S 브랜드 광고모델 수시 지원 채용 공지',
        '💡 [꿀팁] 에이전시 피드백 채팅을 통한 프로필 합격률 높이기',
    ]);
    const [noticeIdx, setNoticeIdx] = useState(0);
    const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);

    // 새 콘텐츠 N 뱃지 (최근 3일 내 + 아직 확인 안 한 경우만)
    const [showCastingGate, setShowCastingGate] = useState(false); // 모카캐스팅 GOLD 안내 팝업
    const [newFlags, setNewFlags] = useState({ class: false, cert: false, casting: false });
    useEffect(() => {
        fetchNewContentFlags(user?.nickname).then(setNewFlags).catch(() => { });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    const openWithSeen = (section, route) => {
        markContentSeen(section);
        navigate(route);
    };
    const NewBadge = () => (
        <span className="absolute -top-1.5 -right-1.5 min-w-[20px] h-5 px-1 rounded-full bg-[#EF4444] text-white text-[11px] font-black flex items-center justify-center shadow-md ring-2 ring-white">N</span>
    );

    // GOLD 조건 충족 여부 (커뮤니티 메뉴의 "등급 신청하기" 버튼에 남은 미션 수 표시용) + 자동 승급
    const isAlreadyGold = ['GOLD', 'IMODEL', 'VIP'].includes(grade);
    // 모카캐스팅은 GOLD 이상만 이용 가능 — SILVER는 열지 않고(확인 처리도 하지 않음) GOLD 조건 안내 팝업을 보여준다
    const handleOpenCasting = () => {
        if (!isAlreadyGold) {
            setShowCastingGate(true);
            return;
        }
        openWithSeen('casting', '/home/castings');
    };
    const [goldEligibility, setGoldEligibility] = useState(null);
    useEffect(() => {
        if (isAlreadyGold) return;
        let cancelled = false;
        checkGoldEligibilityWithAutoUpgrade(user).then(({ eligibility, upgraded }) => {
            if (cancelled) return;
            setGoldEligibility(eligibility);
            if (upgraded) window.location.reload();
        });
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isAlreadyGold]);
    const goldEligibilityRemaining = goldEligibility
        ? Math.max(0, goldEligibility.requiredCommentCount - goldEligibility.commentCount)
        : null;

    // 출석체크 & 참석 프리패스 진행률
    const [attendance, setAttendance] = useState(null);
    const [attendanceLoading, setAttendanceLoading] = useState(true);
    const [checkingIn, setCheckingIn] = useState(false);

    const loadAttendance = async () => {
        if (!user?.id || !user?.nickname) { setAttendanceLoading(false); return; }
        setAttendanceLoading(true);
        const progress = await fetchAttendanceProgress(user.id, user.nickname);
        setAttendance(progress);
        setAttendanceLoading(false);
    };

    useEffect(() => {
        syncUserGrade().then(() => {
            setGrade(getUserGrade() || 'SILVER');
        });

        fetchMessagesList().then(data => {
            if (data && data.length > 0) {
                const titles = data.map(d => d.title || d.content?.slice(0, 45)).filter(Boolean);
                if (titles.length > 0) {
                    setNoticesList(titles);
                }
            }
        }).catch(() => { });

        loadAttendance();
    }, []);

    const handleAttendanceCheck = async () => {
        if (!user?.id || checkingIn || attendance?.checkedToday) return;
        setCheckingIn(true);
        const { error } = await submitAttendanceCheck(user.id, user.nickname);
        if (!error) await loadAttendance();
        setCheckingIn(false);
    };

    const getEncourageMessage = (p) => {
        if (!p) return '';
        if (p.remaining === 0) return '🎉 30일 달성! 곧 담당자가 원데이클래스 참석 프리패스를 발급해드려요.';
        if (p.remaining <= 5) return '거의 다 왔어요! 오늘도 출석체크 잊지 마세요 🔥';
        return '30일 출석하면 원데이클래스 참석 프리패스를 드려요';
    };

    // 공지 롤링 타이머 (3.5초마다 슬라이딩 전환)
    useEffect(() => {
        if (noticesList.length <= 1) return;
        const timer = setInterval(() => {
            setNoticeIdx(prev => (prev + 1) % noticesList.length);
        }, 3500);
        return () => clearInterval(timer);
    }, [noticesList]);

    return (
        <div className="min-h-screen flex flex-col pb-24" style={{ backgroundColor: 'var(--moca-bg, #F3F0FF)' }}>

            {/* ── 1. 웰컴 타이틀 & 프로필/알림 헤더 (비율 및 위치 정갈한 수평 핏) ── */}
            <section className="px-6 pt-5 pb-3 flex items-center justify-between gap-3">
                <div className="flex-1 min-w-0">
                    <h2 className="text-xl font-bold tracking-tight mb-1 flex items-baseline flex-wrap">
                        <span className="font-serif italic font-semibold text-[#8B5CF6] text-xl mr-1.5">Hello,</span>
                        <span className="font-bold text-[#1F1235]">{nickname}모델님!</span>
                    </h2>
                    <p className="text-xs font-medium text-[#64748B]">
                        오늘도 MOCA와 함께 멋진 하루 보내세요!
                    </p>
                </div>

                <div className="flex items-center gap-2 flex-shrink-0">
                    {/* 마이페이지 진입 버튼 (등급+닉네임) */}
                    <button
                        onClick={() => setIsProfileModalOpen(true)}
                        className="flex items-center gap-1 px-3 py-2 rounded-full bg-[#F3E8FF] border border-[#E8E0FA] active:scale-95 transition-transform"
                        title="마이페이지"
                    >
                        <span className="text-[12px]">{GRADE_EMOJI[grade] || '🤍'}</span>
                        <span className={`font-black text-[11px] ${(grade === 'GOLD' || grade === 'IMODEL' || grade === 'VIP') ? 'text-[#D97706]' : 'text-[#7C3AED]'}`}>
                            {GRADE_INFO[grade]?.label || grade}
                        </span>
                        <span className="text-[#1F1235] font-bold text-[11px] truncate max-w-[90px]">{nickname}님</span>
                    </button>
                </div>
            </section>

            {/* ── 3. 옵션 B: 확대된 소프트 캡슐 공지바 (자동 롤링 애니메이션) ── */}
            <div className="px-6 mb-6">
                <div
                    onClick={() => navigate('/home/message')}
                    className="flex items-center gap-3 pl-5 pr-4 py-3.5 rounded-full bg-white/95 border border-[#DDD6FE] text-[#6D28D9] shadow-2xs cursor-pointer active:scale-[0.99] transition-all overflow-hidden"
                >
                    <div className="w-7.5 h-7.5 rounded-full bg-[#EDE9FE] text-[#7C3AED] flex items-center justify-center flex-shrink-0 shadow-2xs ml-0.5">
                        <span className="material-symbols-outlined text-[17px]">campaign</span>
                    </div>

                    <div className="flex-1 h-5 overflow-hidden relative">
                        <div
                            className="transition-transform duration-500 ease-in-out"
                            style={{ transform: `translateY(-${noticeIdx * 20}px)` }}
                        >
                            {noticesList.map((item, i) => (
                                <p key={i} className="h-5 text-xs font-black text-[#1F1235] truncate flex items-center gap-1.5 leading-none">
                                    <span className="px-1.5 py-0.5 rounded bg-[#EDE9FE] text-[#7C3AED] text-[10px] font-black flex-shrink-0">공지</span>
                                    <span className="truncate">{item}</span>
                                </p>
                            ))}
                        </div>
                    </div>

                    <span className="material-symbols-outlined text-[#8B5CF6] text-[18px] flex-shrink-0 mr-0.5">chevron_right</span>
                </div>
            </div>

            {/* ── 4. 메인 2열 그리드 CTA 카드 (시안 목업 100% 대치) ── */}
            <div className="px-6 mb-8">
                <div className="grid grid-cols-2 gap-4">

                    {/* 카드 1: 에이전시 */}
                    <button
                        onClick={() => navigate('/agencies')}
                        className="flex flex-col items-center justify-start h-[200px] px-2 py-6 rounded-3xl bg-gradient-to-b from-[#F3E8FF] via-[#E9D5FF] to-[#D8B4FE] border border-white/60 shadow-sm active:scale-95 transition-all text-center group"
                    >
                        <div className="w-16 h-16 rounded-2xl bg-white/70 backdrop-blur-md flex items-center justify-center shadow-inner mb-4 group-hover:scale-105 transition-transform">
                            <span className="material-symbols-outlined text-[#7C3AED] text-[34px]">folder_managed</span>
                        </div>
                        <h3 className="text-lg whitespace-nowrap font-black text-[#1F1235] mb-1">
                            에이전시
                        </h3>
                        <p className="text-[11px] font-bold text-[#6D28D9]/80 leading-tight">
                            광고전문<br />에이전시 확인
                        </p>
                    </button>

                    {/* 카드 2: 모카캐스팅 */}
                    <button
                        onClick={handleOpenCasting}
                        className="relative flex flex-col items-center justify-start h-[200px] px-2 py-6 rounded-3xl bg-gradient-to-b from-[#F3E8FF] via-[#E9D5FF] to-[#D8B4FE] border border-white/60 shadow-sm active:scale-95 transition-all text-center group"
                    >
                        {newFlags.casting && isAlreadyGold && <NewBadge />}
                        <div className="w-16 h-16 rounded-2xl bg-white/70 backdrop-blur-md flex items-center justify-center shadow-inner mb-4 group-hover:scale-105 transition-transform">
                            <span className="material-symbols-outlined text-[#7C3AED] text-[34px]">campaign</span>
                        </div>
                        <h3 className="text-lg whitespace-nowrap font-black text-[#1F1235] mb-1">
                            모카캐스팅
                        </h3>
                        <p className="text-[11px] font-bold text-[#6D28D9]/80 leading-tight">
                            모델캐스팅 공고<br />확인하기
                        </p>
                    </button>

                </div>
            </div>

            {/* ── 4-1. 모카퀴즈 / 모카클래스 2열 카드 ── */}
            <div className="px-6 mb-8">
                <div className="grid grid-cols-2 gap-4">

                    {/* 카드 1: 모델 프로필 (내 공개 프로필 설정) */}
                    <button
                        onClick={() => navigate('/home/profiles')}
                        className="flex flex-col items-center justify-start h-[200px] px-2 py-6 rounded-3xl bg-gradient-to-b from-[#FDF4FF] via-[#F5D0FE] to-[#F0ABFC] border border-white/60 shadow-sm active:scale-95 transition-all text-center group"
                    >
                        <div className="w-16 h-16 rounded-2xl bg-white/70 backdrop-blur-md flex items-center justify-center shadow-inner mb-4 group-hover:scale-105 transition-transform">
                            <span className="material-symbols-outlined text-[#A21CAF] text-[34px]">badge</span>
                        </div>
                        <h3 className="text-lg whitespace-nowrap font-black text-[#1F1235] mb-1">모델 프로필</h3>
                        <p className="text-[11px] font-bold text-[#A21CAF]/80 leading-tight">모델 프로필<br />둘러보기</p>
                    </button>

                    {/* 카드 2: 모카클래스 */}
                    <button
                        onClick={() => openWithSeen('class', '/home/class')}
                        className="relative flex flex-col items-center justify-start h-[200px] px-2 py-6 rounded-3xl bg-gradient-to-b from-[#EEF2FF] via-[#DDD6FE] to-[#C4B5FD] border border-white/60 shadow-sm active:scale-95 transition-all text-center group"
                    >
                        {newFlags.class && <NewBadge />}
                        <div className="w-16 h-16 rounded-2xl bg-white/70 backdrop-blur-md flex items-center justify-center shadow-inner mb-4 group-hover:scale-105 transition-transform">
                            <span className="material-symbols-outlined text-[#6D28D9] text-[34px]">school</span>
                        </div>
                        <h3 className="text-lg whitespace-nowrap font-black text-[#1F1235] mb-1">모카 클래스</h3>
                        <p className="text-[11px] font-bold text-[#6D28D9]/80 leading-tight">실전 커리큘럼으로<br />배우는 모델 클래스</p>
                    </button>

                </div>
            </div>

            {/* ── 4-1-1. 모델들의 일상 (모카그램 최신 사진) ── */}
            <MocaGramStrip onOpen={(route) => openWithSeen('cert', route)} />

            {/* ── 4-2. 출석체크: 출석 전엔 도장 카드, 출석 후엔 한 줄로 접힘 ── */}
            <div className="px-6 mb-8">
                {attendanceLoading ? (
                    <div className="h-14 rounded-2xl bg-white/70 animate-pulse" />
                ) : attendance?.checkedToday ? (
                    <div className="flex items-center gap-2 px-4 py-3 rounded-2xl bg-white border border-[#E8E0FA] text-xs font-bold text-[#1F1235]">
                        <span className="material-symbols-outlined text-[#8B5CF6] text-[18px]">task_alt</span>
                        {attendance.remaining === 0
                            ? getEncourageMessage(attendance)
                            : <>오늘 출석 완료 <span className="text-[#8B5CF6]">· {attendance.progress}/30 · 프리패스 D-{attendance.remaining}</span></>}
                    </div>
                ) : (
                    <div className="rounded-3xl bg-white border border-[#E8E0FA] p-4 shadow-sm">
                        <div className="flex items-center gap-1.5 mb-3">
                            <span className="material-symbols-outlined text-[#8B5CF6] text-[18px]">local_activity</span>
                            <h3 className="text-[#1F1235] font-black text-sm">
                                출석 {attendance?.progress ?? 0}일째 <span className="text-[#8B5CF6]">· {attendance?.remaining === 0 ? '30일 달성 🎉' : `프리패스까지 ${attendance?.remaining ?? 30}일`}</span>
                            </h3>
                        </div>
                        <div className="grid gap-1.5 mb-3 max-w-sm" style={{ gridTemplateColumns: 'repeat(15, minmax(0, 1fr))' }}>
                            {Array.from({ length: 30 }, (_, i) => (
                                <span key={i} className={`aspect-square rounded-full ${i < (attendance?.progress ?? 0) ? 'bg-[#8B5CF6]' : 'bg-[#EDE9FE]'}`} />
                            ))}
                        </div>
                        <div className="flex items-center justify-between gap-3">
                            <p className="text-[11px] font-bold text-[#6B5B8C] leading-snug">{getEncourageMessage(attendance)}</p>
                            <button
                                onClick={handleAttendanceCheck}
                                disabled={checkingIn}
                                className="flex-shrink-0 px-4 py-2.5 rounded-xl bg-[#7C3AED] text-white text-xs font-black active:scale-95 transition-all disabled:opacity-60"
                            >
                                {checkingIn ? '처리 중...' : '오늘 출석하기'}
                            </button>
                        </div>
                    </div>
                )}
            </div>

            {/* ── 4-3. 지금 모집 중 (클래스 포스터 + 캐스팅 공고) ── */}
            <NowRecruitingSection
                onOpenClass={(route) => openWithSeen('class', route)}
                onOpenCasting={(route) => (isAlreadyGold ? openWithSeen('casting', route) : setShowCastingGate(true))}
            />

            {/* ── 5. 모델 투어 관리 (정갈한 소프트 파스텔 카드) ── */}
            <div className="px-6 mb-6">
                <h3 className="text-[#1F1235] font-extrabold text-sm mb-3 flex items-center gap-1.5">
                    <span className="material-symbols-outlined text-[#8B5CF6] text-[18px]">explore</span>
                    모델 투어 관리
                </h3>
                <div className="grid grid-cols-2 gap-3">
                    {TOUR_ITEMS.map((item) => (
                        <button
                            key={item.label}
                            onClick={() => navigate(item.route)}
                            className="flex items-center gap-3 p-3.5 bg-white border border-[#E8E0FA] rounded-2xl shadow-2xs hover:border-[#8B5CF6]/40 active:scale-95 transition-all text-left"
                        >
                            <div className={`w-10 h-10 rounded-xl ${item.bgLight} flex items-center justify-center flex-shrink-0`}>
                                <span className={`material-symbols-outlined text-[20px] ${item.color}`}>{item.icon}</span>
                            </div>
                            <span className="text-[#1F1235] font-bold text-xs leading-snug">{item.label}</span>
                        </button>
                    ))}
                </div>
            </div>

            {/* ── 6. 커뮤니티 & 활동 ── */}
            <div className="px-6 mb-6">
                <h3 className="text-[#1F1235] font-extrabold text-sm mb-3 flex items-center gap-1.5">
                    <span className="material-symbols-outlined text-[#8B5CF6] text-[18px]">diversity_3</span>
                    커뮤니티 &amp; 활동
                </h3>
                <div className="grid grid-cols-2 gap-3">
                    {COMMUNITY_ITEMS.map((item) => {
                        const isGradeItem = item.route === '/upgrade';
                        const missionsLeft = isGradeItem && !isAlreadyGold ? goldEligibilityRemaining : null;
                        const showMissionHint = missionsLeft !== null && missionsLeft > 0;
                        return (
                            <button
                                key={item.label}
                                onClick={() => {
                                    if (showMissionHint) return; // 조건 미달성이면 페이지 이동 없이 남은 미션 수만 안내
                                    if (item.newKey === 'casting') { handleOpenCasting(); return; }
                                    else if (item.newKey) openWithSeen(item.newKey, item.route);
                                    else navigate(item.route);
                                }}
                                className="relative flex items-center gap-3 p-3.5 bg-white border border-[#E8E0FA] rounded-2xl shadow-2xs hover:border-[#8B5CF6]/40 active:scale-95 transition-all text-left"
                            >
                                {item.newKey && newFlags[item.newKey] && (item.newKey !== 'casting' || isAlreadyGold) && <NewBadge />}
                                <div className={`w-10 h-10 rounded-xl ${item.bgLight} flex items-center justify-center flex-shrink-0`}>
                                    <span className={`material-symbols-outlined text-[20px] ${item.color}`}>{item.icon}</span>
                                </div>
                                <span className="text-[#1F1235] font-bold text-xs leading-snug">
                                    {showMissionHint ? `GOLD 미션 ${missionsLeft}개 남음` : item.label}
                                </span>
                            </button>
                        );
                    })}
                </div>
            </div>

            {/* ── 6-1. 모카TV LIVE (모카 자체 소통/교육 라이브) ── */}
            <MocaLiveBanner />

            {/* ── 7. 모델뷰티TV LIVE (모델뷰티 판매방송 연동) ── */}
            <LiveStreamBanner />

            {/* ── 7-1. 체험단 모집중 (모델뷰티 연동) ── */}
            <TrialCampaignBanner />

            {/* ── 8. 모델뷰티 배너 ── */}
            <div className="px-6 mb-6">
                <ModelBeautyBanner variant="card" />
            </div>

            {/* ── 9. 모카TV 다시보기 ── */}
            <MocaLiveReplaySection />

            {/* Profile Edit Modal */}
            {isProfileModalOpen && (
                <ProfileEditModal
                    onClose={() => setIsProfileModalOpen(false)}
                    onUpdateSuccess={() => {
                        setIsProfileModalOpen(false);
                        window.location.reload();
                    }}
                />
            )}


            {showCastingGate && (
                <GoldGateModal
                    title="모카캐스팅은 열정모델 등급부터 이용할 수 있어요"
                    onClose={() => setShowCastingGate(false)}
                />
            )}

        </div>
    );
};

export default HomeDashboard;


