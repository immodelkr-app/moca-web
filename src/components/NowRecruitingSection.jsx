import React, { useEffect, useState } from 'react';
import { fetchClasses, fetchActiveApplicationCounts } from '../services/classService';
import { fetchCastings, getCastingStatus, sortCastingsByDeadline } from '../services/modelCastingService';
import { getDday } from './ClassListPage';
import CastingDdayBadge from './CastingDdayBadge';

const uniq = (arr) => [...new Set(arr.filter(Boolean))].join(', ');
// D-day 라벨 → 정렬용 숫자 (D-DAY=0, 날짜 없음=맨 뒤)
const ddayOrder = (d) => (!d ? 999 : d.type === 'today' ? 0 : parseInt(d.label.replace('D-', ''), 10) || 999);

// 홈 '지금 모집 중' - 모집중 클래스 포스터 + 모집중 캐스팅 공고 3개. 둘 다 없으면 통째로 숨김
const NowRecruitingSection = ({ onOpenClass, onOpenCasting }) => {
    const [classes, setClasses] = useState([]);
    const [counts, setCounts] = useState({});
    const [castings, setCastings] = useState([]);

    useEffect(() => {
        let mounted = true;
        Promise.all([fetchClasses(), fetchActiveApplicationCounts(), fetchCastings({ excludeClosed: true })])
            .then(([cls, cnt, cast]) => {
                if (!mounted) return;
                const active = (cls.data || [])
                    .filter((c) => (c.status || 'active') === 'active' && getDday(c)?.type !== 'ended')
                    .sort((a, b) => ddayOrder(getDday(a)) - ddayOrder(getDday(b)));
                setClasses(active.slice(0, 6));
                setCounts(cnt.data || {});
                setCastings(sortCastingsByDeadline(cast.data || []).filter((c) => getCastingStatus(c) === 'open').slice(0, 3));
            })
            .catch(() => { });
        return () => { mounted = false; };
    }, []);

    if (classes.length === 0 && castings.length === 0) return null;

    const seatLabel = (c) => {
        if (!c.capacity || c.date_options?.length) return null;
        const left = c.capacity - (counts[c.id] || 0);
        if (left <= 0) return '모집마감';
        return left <= 5 ? `잔여 ${left}석` : null;
    };

    const Header = ({ title, onAll }) => (
        <div className="flex items-center justify-between mb-2.5">
            <p className="text-[#6D28D9] font-black text-xs">{title}</p>
            <button onClick={onAll} className="text-xs font-bold text-[#8B5CF6] flex items-center">
                전체보기<span className="material-symbols-outlined text-[16px]">chevron_right</span>
            </button>
        </div>
    );

    return (
        <div className="px-6 mb-8">
            <h3 className="text-[#1F1235] font-black text-base flex items-center gap-1.5 mb-3">
                <span className="material-symbols-outlined text-[#8B5CF6] text-[18px]">local_fire_department</span>
                지금 모집 중
            </h3>

            {classes.length > 0 && (
                <div className="mb-5">
                    <Header title="모카클래스" onAll={() => onOpenClass('/home/class')} />
                    <div className="flex gap-2.5 overflow-x-auto hide-scrollbar pb-1">
                        {classes.map((c) => {
                            const dday = getDday(c);
                            const seats = seatLabel(c);
                            return (
                                <button
                                    key={c.id}
                                    onClick={() => onOpenClass(`/home/class/${c.id}`)}
                                    className="flex-shrink-0 w-32 text-left rounded-2xl overflow-hidden bg-white border border-[#E8E0FA] active:scale-95 transition-all"
                                >
                                    <div className="relative aspect-[3/4] bg-[#F8F5FF]">
                                        {c.image_url ? (
                                            <img src={c.image_url} alt={c.title} loading="lazy" className="w-full h-full object-cover" />
                                        ) : (
                                            <span className="material-symbols-outlined text-[#E8E0FA] text-5xl absolute inset-0 m-auto w-fit h-fit">school</span>
                                        )}
                                        {dday && (
                                            <span className={`absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md text-white text-[10px] font-black ${['today', 'urgent'].includes(dday.type) ? 'bg-[#EF4444]' : 'bg-[#7C3AED]'}`}>
                                                {dday.label}
                                            </span>
                                        )}
                                    </div>
                                    <div className="p-2">
                                        <p className="text-[11px] font-black text-[#1F1235] leading-snug line-clamp-2 break-keep">{c.title}</p>
                                        {seats && <p className={`text-[10px] font-black mt-0.5 ${seats === '모집마감' ? 'text-[#9CA3AF]' : 'text-[#EF4444]'}`}>{seats}</p>}
                                    </div>
                                </button>
                            );
                        })}
                    </div>
                </div>
            )}

            {castings.length > 0 && (
                <div>
                    <Header title="모카캐스팅" onAll={() => onOpenCasting('/home/castings')} />
                    <div className="space-y-2">
                        {castings.map((c) => (
                            <button
                                key={c.id}
                                onClick={() => onOpenCasting(`/home/castings/${c.id}`)}
                                className="w-full flex items-center gap-3 p-3 rounded-2xl bg-white border border-[#E8E0FA] text-left active:scale-[0.99] transition-all"
                            >
                                <div className="min-w-0 flex-1">
                                    <p className="text-[10px] font-bold text-[#9CA3AF] truncate">
                                        {c.category} · {c.companies?.company_name || c.producer_name || '업체'}
                                    </p>
                                    <p className="text-[13px] font-black text-[#1F1235] truncate">{c.title}</p>
                                </div>
                                <div className="flex flex-col items-end gap-1 flex-shrink-0 max-w-[35%]">
                                    <CastingDdayBadge casting={c} />
                                    <span className="text-[11px] font-black text-[#7C3AED] truncate max-w-full">
                                        {uniq((c.model_casting_roles || []).map((r) => r.pay)) || '협의'}
                                    </span>
                                </div>
                            </button>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
};

export default NowRecruitingSection;
