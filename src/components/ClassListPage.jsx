import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { fetchClasses, fetchActiveApplicationCounts } from '../services/classService';
import { supabase } from '../services/supabaseClient';
import { getClassGradeBadgeClass, getClassGradeLabel } from '../utils/classGrade';

import { getUser, syncUserGrade } from '../services/userService';

// D-day 계산 유틸리티
export function getDday(cls) {
    if (cls.status === 'completed') return { label: '종료', type: 'ended' };
    const now = new Date();
    let targetDate = null;

    if (cls.schedule_type === 'one_time' && cls.event_datetime) {
        targetDate = new Date(cls.event_datetime);
    } else if (cls.schedule_type === 'weekly' && cls.day_of_week?.length > 0) {
        // 가장 가까운 다음 수업일 계산
        const today = now.getDay(); // 0=일, 1=월, ...
        const sortedDays = [...cls.day_of_week].sort((a, b) => a - b);
        let nextDay = sortedDays.find(d => d > today);
        if (nextDay === undefined) nextDay = sortedDays[0]; // 다음주 첫 수업일
        let daysUntil = nextDay - today;
        if (daysUntil <= 0) daysUntil += 7;
        targetDate = new Date(now);
        targetDate.setDate(now.getDate() + daysUntil);
        // end_date 체크
        if (cls.end_date && targetDate > new Date(cls.end_date)) {
            return { label: '종료', type: 'ended' };
        }
    }

    if (!targetDate) return null;

    const diffMs = targetDate.getTime() - now.getTime();
    const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));

    if (diffDays < 0) return { label: '종료', type: 'ended' };
    if (diffDays === 0) return { label: 'D-DAY', type: 'today' };
    if (diffDays <= 3) return { label: `D-${diffDays}`, type: 'urgent' };
    if (diffDays <= 6) return { label: `D-${diffDays}`, type: 'warning' };
    return { label: `D-${diffDays}`, type: 'normal' };
}

const ClassListPage = () => {
    const navigate = useNavigate();
    const [classes, setClasses] = useState([]);
    const [myApplications, setMyApplications] = useState([]);
    const [applicantCounts, setApplicantCounts] = useState({});
    const [loading, setLoading] = useState(true);
    const [currentUser, setCurrentUser] = useState(null);

    useEffect(() => {
        loadData();
    }, []);

    const loadData = async () => {
        setLoading(true);
        // 1. 유저 정보 (등급 확인용) - 최신 등급 DB 동기화
        await syncUserGrade();
        const localUser = getUser();
        if (localUser && localUser.id) {
            setCurrentUser({ id: localUser.id, grade: localUser.grade || 'SILVER' });

            // 2. 내가 신청한 클래스 목록
            const { data: apps } = await supabase
                .from('class_applications')
                .select('class_id, approval_status')
                .eq('user_id', localUser.id);
            if (apps) setMyApplications(apps.filter(a => !['cancelled', 'awaiting_payment'].includes(a.approval_status)).map(a => a.class_id));
        } else if (localUser) {
            setCurrentUser({ id: localUser.id, grade: localUser.grade || 'SILVER' });
        }

        // 3. 클래스 목록
        const { data } = await fetchClasses();
        if (data) setClasses(data);

        // 4. 클래스별 활성 신청자 수 (정원마감 뱃지용)
        const { data: counts } = await fetchActiveApplicationCounts();
        if (counts) setApplicantCounts(counts);

        setLoading(false);
    };


    return (
        <div className="min-h-screen bg-[var(--moca-bg)] pb-24">
            {/* Header */}
            <div className="sticky top-0 z-30 bg-white/80 backdrop-blur-md border-b border-[var(--moca-border)] px-5 py-4 flex items-center gap-3">
                <button onClick={() => navigate(-1)} className="material-symbols-outlined text-[var(--moca-text-2)]">arrow_back</button>
                <h1 className="text-lg font-black text-[var(--moca-text)]">모카 클래스</h1>
            </div>

            <div className="px-5 py-8">
                {loading ? (
                    <div className="flex flex-col items-center justify-center py-20 text-[var(--moca-text-3)]">
                        <span className="material-symbols-outlined text-4xl animate-spin mb-3">progress_activity</span>
                        <p className="text-sm font-bold">클래스를 불러오는 중...</p>
                    </div>
                ) : classes.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-20 text-[var(--moca-text-3)]">
                        <span className="material-symbols-outlined text-5xl mb-3 opacity-20">school</span>
                        <p className="text-sm font-bold">진행 중인 클래스가 없습니다.</p>
                    </div>
                ) : (() => {
                    const activeClasses = classes.filter(c => (c.status || 'active') === 'active');
                    const completedClasses = classes.filter(c => c.status === 'completed');

                    const ClassCard = ({ cls }) => {
                        const isApplied = myApplications.includes(cls.id);
                        const isCompleted = cls.status === 'completed';
                        const isFull = !isCompleted && !isApplied && !cls.date_options?.length && !!cls.capacity &&(applicantCounts[cls.id] || 0) >= cls.capacity;
                        return (
                            <div
                                key={cls.id}
                                onClick={() => navigate(`/home/class/${cls.id}`)}
                                className={`bg-white rounded-2xl overflow-hidden shadow-moca-sm active:scale-[0.98] transition-all relative border flex flex-col ${isCompleted ? 'border-green-100 opacity-80' : 'border-[#E8E0FA]'}`}
                            >
                                {/* 신청완료 배지 */}
                                {isApplied && !isCompleted && (
                                    <div className="absolute top-2 right-2 z-10 bg-[#7C3AED] text-white px-2 py-1 rounded-full text-[9px] font-black shadow-lg flex items-center gap-0.5 whitespace-nowrap">
                                        <span className="material-symbols-outlined text-[12px]">check_circle</span>
                                        신청완료
                                    </div>
                                )}
                                {/* 완료 배지 */}
                                {isCompleted && (
                                    <div className="absolute top-2 right-2 z-10 bg-green-500 text-white px-2 py-1 rounded-full text-[9px] font-black shadow-lg flex items-center gap-0.5 whitespace-nowrap">
                                        <span className="material-symbols-outlined text-[12px]">task_alt</span>
                                        종료됨
                                    </div>
                                )}
                                {/* 정원마감 배지 */}
                                {isFull && (
                                    <div className="absolute top-2 right-2 z-10 bg-slate-700 text-white px-2 py-1 rounded-full text-[9px] font-black shadow-lg flex items-center gap-0.5 whitespace-nowrap">
                                        <span className="material-symbols-outlined text-[12px]">block</span>
                                        모집마감
                                    </div>
                                )}
                                <div className={`aspect-[3/4] w-full bg-[#F8F5FF] relative overflow-hidden`}>
                                    {cls.image_url ? (
                                        <img src={cls.image_url} alt={cls.title} className={`w-full h-full object-contain block ${isCompleted ? 'grayscale-[30%]' : 'opacity-90'}`} />
                                    ) : (
                                        <div className="w-full h-full flex items-center justify-center">
                                            <span className="material-symbols-outlined text-[#E8E0FA] text-6xl">school</span>
                                        </div>
                                    )}
                                    {/* D-day 뱃지 */}
                                    {(() => {
                                        const dday = getDday(cls);
                                        if (!dday || isCompleted) return null;
                                        const ddayColors = {
                                            normal: 'bg-blue-500',
                                            warning: 'bg-amber-500',
                                            urgent: 'bg-red-500',
                                            today: 'bg-red-500 animate-pulse',
                                            ended: 'bg-gray-400'
                                        };
                                        return (
                                            <div className={`absolute top-2 left-2 z-10 ${ddayColors[dday.type]} text-white px-2 py-1 rounded-full text-[10px] whitespace-nowrap font-black shadow-lg backdrop-blur-sm`}>
                                                {dday.label}
                                            </div>
                                        );
                                    })()}
                                </div>
                                <div className="p-3 flex-1 flex flex-col">
                                    <div className="mb-2">
                                        <div className="flex flex-wrap gap-1 mb-2">
                                            <span className="inline-block px-2 py-0.5 rounded-full bg-[#F3E8FF] text-[#7C3AED] text-[9px] font-black">
                                                {cls.schedule_type === 'weekly' ? '정기강좌' : '원데이'}
                                            </span>
                                            <span className={`inline-block px-2 py-0.5 rounded-full text-[9px] font-black ${getClassGradeBadgeClass(cls.target_grade)}`}>
                                                {getClassGradeLabel(cls.target_grade)}
                                            </span>
                                        </div>
                                        <h3 className="text-[#5B4E7A] font-black text-[13px] leading-snug mb-1.5 break-keep line-clamp-2">{cls.title}</h3>
                                        <div className="flex flex-col gap-0.5">
                                            <p className="text-[#7C3AED] text-[11px] font-bold flex items-start gap-1">
                                                <span className="material-symbols-outlined text-[14px] shrink-0">calendar_today</span>
                                                {cls.class_date?.replace(/(\d{1,2}:\d{2}):\d{2}$/, '$1')}
                                            </p>
                                            {cls.location && (
                                                <p className="text-[#7C3AED] text-[11px] font-bold flex items-start gap-1">
                                                    <span className="material-symbols-outlined text-[14px] shrink-0">location_on</span>
                                                    {cls.location}
                                                </p>
                                            )}
                                        </div>
                                    </div>
                                    <div className="border-t border-[#E8E0FA] pt-2 mt-auto">
                                        <div className={`w-full flex items-center justify-center gap-1 py-2 rounded-lg font-black text-[12px] ${isCompleted ? 'bg-green-50 text-green-600' : isFull ? 'bg-slate-100 text-slate-400' : 'bg-[#F8F5FF] text-[#7C3AED]'}`}>
                                            {isCompleted ? '후기 보기' : isFull ? '모집이 마감되었습니다' : '클래스 확인하기'}
                                            <span className="material-symbols-outlined text-[16px]">arrow_forward</span>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        );
                    };

                    return (
                        <div className="space-y-10">
                            {/* 진행 중 클래스 */}
                            {activeClasses.length > 0 && (
                                <div>
                                    <div className="flex items-center gap-2 mb-4">
                                        <span className="w-2.5 h-2.5 rounded-full bg-green-400 animate-pulse"></span>
                                        <h3 className="text-base font-black text-[#5B4E7A]">진행 중인 클래스</h3>
                                        <span className="text-xs font-bold text-slate-400">{activeClasses.length}개</span>
                                    </div>
                                    <div className="grid grid-cols-2 gap-3 items-stretch">
                                        {activeClasses.map(cls => <ClassCard key={cls.id} cls={cls} />)}
                                    </div>
                                </div>
                            )}
                            {/* 완료된 클래스 */}
                            {completedClasses.length > 0 && (
                                <div>
                                    <div className="flex items-center gap-2 mb-4">
                                        <span className="material-symbols-outlined text-[16px] text-green-500">check_circle</span>
                                        <h3 className="text-base font-black text-[#5B4E7A]">완료된 클래스</h3>
                                        <span className="text-xs font-bold text-slate-400">{completedClasses.length}개</span>
                                    </div>
                                    <div className="grid grid-cols-2 gap-3 items-stretch">
                                        {completedClasses.map(cls => <ClassCard key={cls.id} cls={cls} />)}
                                    </div>
                                </div>
                            )}
                        </div>
                    );
                })()}
            </div>
        </div>
    );
};

export default ClassListPage;
