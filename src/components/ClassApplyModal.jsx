import React, { useState, useEffect } from 'react';
import { supabase } from '../services/supabaseClient';
import { fetchMyUnusedCoupons, fetchClassCouponUsageCount, markCouponUsed } from '../services/attendanceService';
import { notifyAdmin } from '../services/solapiService';
import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';

const GRADE_EMOJI = {
    GUEST: '👤', MEMBER: '👤', SILVER: '🤍', GOLD: '👑', IMODEL: '🌸', VIP: '👑', 전속모델: '👑'
};

const ClassApplyModal = ({ cls, currentUser, myPriceInfo, myPrice, onClose, onSuccess, isWaitlist = false, dateCounts = {} }) => {
    const [agreed1, setAgreed1] = useState(false);
    const [agreed2, setAgreed2] = useState(false);
    // 날짜 옵션형 클래스: 1개 이상 선택 (정원 찬 날짜는 선택 불가, 대기신청은 전체 선택 가능)
    const dateOptions = cls?.date_options || [];
    const hasDateOptions = dateOptions.length > 0;
    const [selectedDateIds, setSelectedDateIds] = useState([]);
    const isOptionFull = (o) => (dateCounts[o.id] || 0) >= o.capacity;
    const singleSelect = cls?.date_select_mode === 'single';
    const toggleDate = (id) => setSelectedDateIds(prev => singleSelect
        ? (prev.includes(id) ? [] : [id])
        : (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
    // 초상권·저작권·촬영물 활용(필수) / 마케팅 수신(선택) — consent_required 클래스에만 노출
    const consentRequired = !!cls?.consent_required;
    const [agreedPortrait, setAgreedPortrait] = useState(false);
    const [agreedMarketing, setAgreedMarketing] = useState(false);
    const canSubmit = agreed1 && agreed2 && (!consentRequired || agreedPortrait) && (!hasDateOptions || selectedDateIds.length > 0);
    const [submitting, setSubmitting] = useState(false);
    const [done, setDone] = useState(false);
    const [error, setError] = useState('');
    const [appliedWithCoupon, setAppliedWithCoupon] = useState(false);

    // 카드결제 클래스: 신청서 제출 → 페이앱 결제창 → 서버 웹노티로 확정되면 approval_status='paid' (클라이언트는 상태만 확인)
    const payFlow = !!cls?.online_payment && !isWaitlist && myPrice > 0;
    const [payStage, setPayStage] = useState(null); // null | 'waiting' | 'paid' | 'waitlisted'
    const [payUrl, setPayUrl] = useState('');
    const [payApplicationId, setPayApplicationId] = useState(null);

    const openPayUrl = (url) => (Capacitor.isNativePlatform() ? Browser.open({ url }) : window.location.assign(url));

    useEffect(() => {
        if (payStage !== 'waiting' || !payApplicationId) return;
        let finished = false; // 앱 복귀 시 밀린 타이머가 한꺼번에 실행돼도 완료 처리는 한 번만
        const t = setInterval(async () => {
            const { data } = await supabase.from('class_applications').select('approval_status').eq('id', payApplicationId).maybeSingle();
            const st = data?.approval_status;
            if (finished || (st !== 'paid' && st !== 'waitlisted')) return;
            finished = true;
            clearInterval(t);
            setPayStage(st === 'paid' ? 'paid' : 'waitlisted');
            if (onSuccess) onSuccess(st);
        }, 3000);
        return () => { finished = true; clearInterval(t); };
    }, [payStage, payApplicationId]);

    // 참석 프리패스
    const [myCoupons, setMyCoupons] = useState([]);
    const [couponUsedCount, setCouponUsedCount] = useState(0);
    const couponCapacity = cls?.coupon_capacity || 0;
    const couponSeatAvailable = couponUsedCount < couponCapacity;
    const hasUnusedCoupon = myCoupons.length > 0;

    useEffect(() => {
        if (!currentUser?.id || !cls?.id) return;
        fetchMyUnusedCoupons(currentUser.id).then(setMyCoupons);
        fetchClassCouponUsageCount(cls.id).then(setCouponUsedCount);
    }, [currentUser?.id, cls?.id]);

    const gradeKey = (currentUser?.grade || 'MEMBER').toUpperCase();
    const gradeEmoji = GRADE_EMOJI[gradeKey] || '👤';
    // 가격표 라벨이 없을 때 내부 등급코드(VIP/IMODEL)가 그대로 노출되지 않도록 한글 등급명으로 변환
    const GRADE_NAME = { VIP: '전속모델', IMODEL: '아임모델', GOLD: '액티브모델', SILVER: '루키모델' };
    const gradeDisplay = myPriceInfo?.grade_label || GRADE_NAME[gradeKey] || currentUser?.grade || 'MEMBER';

    const handleSubmit = async (useCoupon = false) => {
        if (!canSubmit) {
            setError(hasDateOptions && selectedDateIds.length === 0 ? '참석할 날짜를 1개 이상 선택해주세요.' : '필수 항목에 모두 동의해야 신청이 가능합니다.');
            return;
        }
        const consentAt = new Date().toISOString();
        setError('');
        setSubmitting(true);

        try {
            const coupon = useCoupon ? myCoupons[0] : null;

            // Upsert: 중복 방지 (class_id + user_id unique)
            const { data: savedApp, error: insertErr } = await supabase
                .from('class_applications')
                .upsert({
                    class_id: cls.id,
                    user_id: currentUser.id,
                    grade_label: gradeDisplay,
                    applied_price: useCoupon ? 0 : myPrice,
                    payment_type: isWaitlist ? 'waitlist' : (useCoupon ? 'coupon' : (payFlow ? 'payapp' : 'pending_confirm')),
                    payment_status: 'pending',
                    approval_status: isWaitlist ? 'waitlisted' : (payFlow && !useCoupon ? 'awaiting_payment' : 'pending'),
                    user_phone: currentUser.phone || '',
                    is_coupon_applied: !!useCoupon,
                    coupon_id: coupon?.id || null,
                    selected_dates: hasDateOptions
                        ? dateOptions.filter(o => selectedDateIds.includes(o.id)).map(({ id, label }) => ({ id, label }))
                        : null,
                    ...(consentRequired && {
                        portrait_consent: agreedPortrait,
                        portrait_consent_at: agreedPortrait ? consentAt : null,
                        marketing_consent: agreedMarketing,
                        marketing_consent_at: agreedMarketing ? consentAt : null,
                    }),
                }, { onConflict: 'class_id,user_id', ignoreDuplicates: false })
                .select('id')
                .single();

            if (insertErr) throw insertErr;

            const dateText = hasDateOptions ? ` [${dateOptions.filter(o => selectedDateIds.includes(o.id)).map(o => o.label).join(', ')}]` : '';
            const usePay = payFlow && !useCoupon;
            notifyAdmin(`[모카] 클래스 신청: ${currentUser?.name || currentUser?.nickname || '회원'} - ${cls?.title || '클래스'}${dateText}${isWaitlist ? ' (대기)' : ''}${usePay ? ' (카드결제 진행)' : ''}`);

            if (usePay) {
                const r = await fetch('/api/class-pay', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ action: 'begin', applicationId: savedApp.id, userId: currentUser.id }),
                });
                const j = await r.json().catch(() => ({}));
                if (!r.ok || !j.payurl) throw new Error(j.error || '결제창을 열 수 없습니다.');
                setPayApplicationId(savedApp.id);
                setPayUrl(j.payurl);
                setPayStage('waiting');
                openPayUrl(j.payurl);
                return;
            }

            if (useCoupon && coupon) {
                await markCouponUsed(coupon.id, cls.id);
            }

            setAppliedWithCoupon(!!useCoupon);
            setDone(true);
            if (onSuccess) onSuccess();
        } catch (err) {
            setError('신청 중 오류가 발생했습니다: ' + (err.message || '다시 시도해주세요.'));
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div className="fixed inset-0 z-[500] flex items-end sm:items-center justify-center">
            <div className="fixed inset-0 bg-black/75 backdrop-blur-md" onClick={() => !submitting && onClose()} />
            <div className="relative w-full max-w-lg bg-white rounded-t-[40px] sm:rounded-[40px] shadow-2xl z-10 overflow-hidden animate-slideUp">

                {payStage ? (
                    <div className="px-10 pt-10 pb-[15vh] sm:pb-10 text-center">
                        <div className={`w-20 h-20 rounded-full flex items-center justify-center mx-auto mb-6 shadow-2xl ${payStage === 'paid' ? 'bg-indigo-600 shadow-indigo-500/30' : 'bg-amber-500 shadow-amber-500/30'}`}>
                            {payStage === 'waiting'
                                ? <div className="w-8 h-8 border-4 border-white/40 border-t-white rounded-full animate-spin" />
                                : <span className="material-symbols-outlined text-4xl text-white">{payStage === 'paid' ? 'task_alt' : 'hourglass_top'}</span>}
                        </div>
                        {payStage === 'waiting' && (<>
                            <h3 className="text-2xl font-black text-[var(--moca-text)] mb-3">결제를 진행해주세요</h3>
                            <p className="text-[var(--moca-text-3)] text-sm font-bold leading-relaxed mb-8">결제창에서 결제를 마치고 앱으로 돌아오면<br />자동으로 신청이 확정됩니다.</p>
                            <button onClick={() => openPayUrl(payUrl)} className="w-full bg-indigo-600 text-white font-black py-4 rounded-[24px] shadow-xl shadow-indigo-500/20 mb-3">결제창 다시 열기</button>
                            <button onClick={onClose} className="w-full bg-gray-100 text-gray-500 font-black py-3 rounded-[24px]">닫기</button>
                        </>)}
                        {payStage === 'paid' && (<>
                            <h3 className="text-2xl font-black text-[var(--moca-text)] mb-3">결제 완료! 참석이 확정되었습니다</h3>
                            <p className="text-[var(--moca-text-3)] text-sm font-bold leading-relaxed mb-8">일정 안내는 <span className="text-indigo-600 font-black">카카오톡 또는 문자</span>로 보내드립니다.</p>
                            <button onClick={onClose} className="w-full bg-indigo-600 text-white font-black py-4 rounded-[24px] shadow-xl shadow-indigo-500/20">확인했습니다</button>
                        </>)}
                        {payStage === 'waitlisted' && (<>
                            <h3 className="text-2xl font-black text-[var(--moca-text)] mb-3">정원이 마감되어 대기로 접수되었어요</h3>
                            <p className="text-[var(--moca-text-3)] text-sm font-bold leading-relaxed mb-8">결제하신 금액은 자동으로 전액 환불됩니다.<br />자리가 나면 순서대로 안내드립니다.</p>
                            <button onClick={onClose} className="w-full bg-indigo-600 text-white font-black py-4 rounded-[24px] shadow-xl shadow-indigo-500/20">확인했습니다</button>
                        </>)}
                    </div>
                ) : done ? (
                    /* ── 완료 화면 ── */
                    <div className="px-10 pt-10 pb-[15vh] sm:pb-10 text-center">
                        <div className="w-20 h-20 bg-indigo-600 rounded-full flex items-center justify-center mx-auto mb-6 shadow-2xl shadow-indigo-500/30">
                            <span className="material-symbols-outlined text-4xl text-white">task_alt</span>
                        </div>
                        <h3 className="text-2xl font-black text-[var(--moca-text)] mb-3">{isWaitlist ? '대기 신청 완료!' : '신청 완료!'}</h3>
                        <p className="text-[var(--moca-text-3)] text-sm font-bold leading-relaxed mb-8">
                            {isWaitlist ? (
                                <>대기 신청서가 접수되었습니다.<br /></>
                            ) : appliedWithCoupon ? (
                                <>참석 프리패스로 신청서가 접수되었습니다.<br /></>
                            ) : (
                                <>수강 신청서가 접수되었습니다.<br /></>
                            )}
                            {isWaitlist ? (
                                <>자리가 나면 순서대로 <span className="text-indigo-600 font-black">카카오톡 또는 문자</span>로<br />안내드립니다.</>
                            ) : (
                                <>담당자 검토 후 <span className="text-indigo-600 font-black">카카오톡 또는 문자</span>로<br />
                                수강 참여 및 승인 안내를 드립니다. (영업일 기준 1일 내)</>
                            )}
                        </p>
                        <button
                            onClick={onClose}
                            className="w-full bg-indigo-600 text-white font-black py-4 rounded-[24px] shadow-xl shadow-indigo-500/20 active:scale-[0.98] transition-all"
                        >
                            확인했습니다
                        </button>
                    </div>
                ) : (
                    /* ── 신청서 화면 ── */
                    <div className="p-8 max-h-[80vh] overflow-y-auto hide-scrollbar pb-[15vh] sm:pb-12">
                        {/* 헤더 */}
                        <div className="flex items-center justify-between mb-8">
                            <div>
                                <p className="text-[10px] font-black text-indigo-500 uppercase tracking-widest mb-1">{isWaitlist ? 'Waitlist Application' : 'Class Application'}</p>
                                <h3 className="text-xl font-black text-[var(--moca-text)]">{isWaitlist ? '대기 신청서' : '수강 참여 신청서'}</h3>
                                {isWaitlist && <p className="text-[11px] font-bold text-amber-500 mt-1">정원이 마감되어 대기 신청으로 접수됩니다. 자리가 나면 순서대로 안내드립니다.</p>}
                            </div>
                            <button
                                onClick={onClose}
                                className="w-9 h-9 rounded-full bg-gray-100 flex items-center justify-center text-[var(--moca-text-3)] hover:bg-gray-200 transition-all"
                            >
                                <span className="material-symbols-outlined text-[18px]">close</span>
                            </button>
                        </div>

                        {/* 신청자 정보 */}
                        <div className="bg-[var(--moca-surface-2,#F8F5FF)] rounded-2xl p-5 mb-4 border border-[var(--moca-border,#E8E0FA)]">
                            <p className="text-[10px] font-black text-[var(--moca-text-3)] uppercase tracking-widest mb-4">신청자 정보</p>
                            <div className="space-y-3">
                                <div className="flex justify-between items-center">
                                    <span className="text-xs font-bold text-[var(--moca-text-3)]">이름</span>
                                    <span className="text-sm font-black text-[var(--moca-text)]">
                                        {currentUser?.name || currentUser?.nickname}
                                    </span>
                                </div>
                                <div className="flex justify-between items-center">
                                    <span className="text-xs font-bold text-[var(--moca-text-3)]">연락처</span>
                                    <span className="text-sm font-black text-[var(--moca-text)]">
                                        {currentUser?.phone || '미등록'}
                                    </span>
                                </div>
                                <div className="flex justify-between items-center">
                                    <span className="text-xs font-bold text-[var(--moca-text-3)]">회원 등급</span>
                                    <span className="text-sm font-black text-indigo-600">
                                        {gradeEmoji} {gradeDisplay}
                                    </span>
                                </div>
                            </div>
                        </div>

                        {/* 신청 클래스 정보 */}
                        <div className="bg-indigo-50 rounded-2xl p-5 mb-6 border border-indigo-100">
                            <p className="text-[10px] font-black text-indigo-400 uppercase tracking-widest mb-4">신청 클래스</p>
                            <div className="space-y-3">
                                <div className="flex justify-between items-start gap-3">
                                    <span className="text-xs font-bold text-indigo-400 flex-shrink-0">클래스</span>
                                    <span className="text-sm font-black text-[var(--moca-text)] text-right">{cls.title}</span>
                                </div>
                                {!hasDateOptions && (
                                    <div className="flex justify-between items-center">
                                        <span className="text-xs font-bold text-indigo-400">일시</span>
                                        <span className="text-sm font-black text-[var(--moca-text)]">{cls.class_date}</span>
                                    </div>
                                )}
                                <div className="flex justify-between items-center">
                                    <span className="text-xs font-bold text-indigo-400">장소</span>
                                    <span className="text-sm font-black text-[var(--moca-text)]">{cls.location}</span>
                                </div>
                                <div className="pt-3 border-t border-indigo-100 flex justify-between items-center">
                                    <span className="text-xs font-bold text-indigo-400">참가 구분</span>
                                    <span className="text-sm font-black text-[var(--moca-text)]">{gradeDisplay} 회원</span>
                                </div>
                            </div>
                        </div>

                        {/* 참석 날짜 선택 (날짜 옵션형 클래스) */}
                        {hasDateOptions && (
                            <div className="mb-6">
                                <p className="text-[10px] font-black text-indigo-500 uppercase tracking-widest mb-1">참석 날짜 선택</p>
                                <p className="text-[11px] font-bold text-[var(--moca-text-3)] mb-3">{singleSelect ? '참석할 날짜를 1개 선택해주세요.' : '참석 가능한 날짜를 모두 선택해주세요. (복수 선택 가능)'}</p>
                                <div className="space-y-2">
                                    {dateOptions.map(o => {
                                        const full = isOptionFull(o);
                                        const disabled = full && !isWaitlist;
                                        const on = selectedDateIds.includes(o.id);
                                        return (
                                            <label
                                                key={o.id}
                                                className={`flex items-center gap-3 p-4 rounded-2xl border-2 transition-all ${disabled ? 'opacity-50 cursor-not-allowed border-[var(--moca-border)] bg-gray-50' : on ? 'cursor-pointer border-indigo-500 bg-indigo-50' : 'cursor-pointer border-[var(--moca-border)] bg-white'}`}
                                                onClick={(e) => { e.preventDefault(); if (!disabled) toggleDate(o.id); }}
                                            >
                                                <div className={`w-6 h-6 rounded-lg border-2 flex items-center justify-center flex-shrink-0 transition-all ${on ? 'border-indigo-500 bg-indigo-500' : 'border-gray-300'}`}>
                                                    {on && <span className="material-symbols-outlined text-white text-[14px]">check</span>}
                                                </div>
                                                <p className="flex-1 text-sm font-black text-[var(--moca-text)]">{o.label}</p>
                                                <span className={`text-[11px] font-black ${full ? 'text-red-500' : 'text-[var(--moca-text-3)]'}`}>
                                                    {full ? '마감' : `${dateCounts[o.id] || 0}/${o.capacity}명`}
                                                </span>
                                            </label>
                                        );
                                    })}
                                </div>
                            </div>
                        )}

                        {/* 약관 동의 체크박스 */}
                        <div className="space-y-3 mb-6">
                            <label
                                className={`flex items-start gap-3 p-4 rounded-2xl border-2 cursor-pointer transition-all ${agreed1 ? 'border-indigo-500 bg-indigo-50' : 'border-[var(--moca-border)] bg-white'}`}
                                onClick={() => setAgreed1(!agreed1)}
                            >
                                <div className={`w-6 h-6 rounded-lg border-2 flex items-center justify-center flex-shrink-0 mt-0.5 transition-all ${agreed1 ? 'border-indigo-500 bg-indigo-500' : 'border-gray-300'}`}>
                                    {agreed1 && <span className="material-symbols-outlined text-white text-[14px]">check</span>}
                                </div>
                                <p className="text-sm font-bold text-[var(--moca-text)] leading-relaxed">
                                    위 내용을 모두 확인했으며, <span className="text-indigo-600 font-black">{cls.title}</span> 수강을 신청합니다.
                                </p>
                            </label>

                            <label
                                className={`flex items-start gap-3 p-4 rounded-2xl border-2 cursor-pointer transition-all ${agreed2 ? 'border-indigo-500 bg-indigo-50' : 'border-[var(--moca-border)] bg-white'}`}
                                onClick={() => setAgreed2(!agreed2)}
                            >
                                <div className={`w-6 h-6 rounded-lg border-2 flex items-center justify-center flex-shrink-0 mt-0.5 transition-all ${agreed2 ? 'border-indigo-500 bg-indigo-500' : 'border-gray-300'}`}>
                                    {agreed2 && <span className="material-symbols-outlined text-white text-[14px]">check</span>}
                                </div>
                                <p className="text-sm font-bold text-[var(--moca-text)] leading-relaxed">
                                    상세 내용은 담당자 확인 후 카카오톡/문자로 안내를 받아 진행하겠습니다.
                                </p>
                            </label>

                            {consentRequired && (
                                <>
                                    <label
                                        className={`flex items-start gap-3 p-4 rounded-2xl border-2 cursor-pointer transition-all ${agreedPortrait ? 'border-indigo-500 bg-indigo-50' : 'border-[var(--moca-border)] bg-white'}`}
                                        onClick={() => setAgreedPortrait(!agreedPortrait)}
                                    >
                                        <div className={`w-6 h-6 rounded-lg border-2 flex items-center justify-center flex-shrink-0 mt-0.5 transition-all ${agreedPortrait ? 'border-indigo-500 bg-indigo-500' : 'border-gray-300'}`}>
                                            {agreedPortrait && <span className="material-symbols-outlined text-white text-[14px]">check</span>}
                                        </div>
                                        <div>
                                            <p className="text-sm font-bold text-[var(--moca-text)] leading-relaxed">
                                                <span className="text-indigo-600 font-black">[필수]</span> 초상권·저작권 및 촬영물 활용 동의
                                            </p>
                                            <p className="text-[11px] font-medium text-[var(--moca-text-3)] leading-relaxed mt-1.5">
                                                클래스 진행 중 촬영된 사진·영상의 저작권은 아임모델에 귀속되며, 본인의 초상이 담긴 촬영물을 아임모델·아임모카의 홍보 및 마케팅(홈페이지, 앱, 블로그, SNS, 유튜브 등)에 활용하고 포트폴리오·아카이브 목적으로 게시·보관하는 것에 동의합니다.
                                            </p>
                                        </div>
                                    </label>

                                    <label
                                        className={`flex items-start gap-3 p-4 rounded-2xl border-2 cursor-pointer transition-all ${agreedMarketing ? 'border-indigo-500 bg-indigo-50' : 'border-[var(--moca-border)] bg-white'}`}
                                        onClick={() => setAgreedMarketing(!agreedMarketing)}
                                    >
                                        <div className={`w-6 h-6 rounded-lg border-2 flex items-center justify-center flex-shrink-0 mt-0.5 transition-all ${agreedMarketing ? 'border-indigo-500 bg-indigo-500' : 'border-gray-300'}`}>
                                            {agreedMarketing && <span className="material-symbols-outlined text-white text-[14px]">check</span>}
                                        </div>
                                        <div>
                                            <p className="text-sm font-bold text-[var(--moca-text)] leading-relaxed">
                                                <span className="text-[var(--moca-text-3)] font-black">[선택]</span> 마케팅 정보 수신 동의
                                            </p>
                                            <p className="text-[11px] font-medium text-[var(--moca-text-3)] leading-relaxed mt-1.5">
                                                새로운 클래스, 캐스팅, 이벤트 소식을 문자·카카오톡으로 받아보는 것에 동의합니다. 동의하지 않아도 클래스 신청이 가능합니다.
                                            </p>
                                        </div>
                                    </label>
                                </>
                            )}
                        </div>

                        {hasUnusedCoupon && !isWaitlist && (
                            <div className={`flex items-center gap-3 p-4 rounded-2xl mb-4 border ${couponSeatAvailable ? 'bg-[#F3EEFF] border-[#E1D3FD]' : 'bg-gray-50 border-gray-100'}`}>
                                <span className="material-symbols-outlined text-[22px] text-[#633AE8]">confirmation_number</span>
                                <div className="flex-1">
                                    <p className="text-xs font-black text-[#1F1235]">보유 참석 프리패스 {myCoupons.length}장</p>
                                    <p className="text-[10px] font-bold text-[#9CA3AF] mt-0.5">
                                        {couponSeatAvailable
                                            ? `이 클래스는 프리패스 전용석 ${couponCapacity - couponUsedCount}석 남았어요`
                                            : '이 클래스의 프리패스 전용석이 모두 마감되었습니다'}
                                    </p>
                                </div>
                            </div>
                        )}

                        {error && (
                            <p className="text-red-500 text-xs font-black text-center mb-4 bg-red-50 p-3 rounded-2xl border border-red-100">
                                {error}
                            </p>
                        )}

                        <div className="space-y-2.5">
                            <button
                                onClick={() => handleSubmit(false)}
                                disabled={submitting || !canSubmit}
                                className={`w-full py-4 rounded-[24px] font-black text-base shadow-xl active:scale-[0.98] transition-all flex items-center justify-center gap-2
                                    ${!canSubmit
                                        ? 'bg-gray-100 text-gray-400 cursor-not-allowed'
                                        : 'bg-indigo-600 text-white shadow-indigo-500/20 hover:bg-indigo-700'
                                    }`}
                            >
                                {submitting ? (
                                    <>
                                        <div className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />
                                        신청 중...
                                    </>
                                ) : (
                                    <>
                                        <span className="material-symbols-outlined text-[20px]">{isWaitlist ? 'hourglass_top' : 'send'}</span>
                                        {isWaitlist ? '대기 신청하기' : payFlow ? `${Number(myPrice).toLocaleString()}원 결제하기` : '일반 신청하기'}
                                    </>
                                )}
                            </button>

                            {hasUnusedCoupon && !isWaitlist && (
                                <button
                                    onClick={() => handleSubmit(true)}
                                    disabled={submitting || !canSubmit || !couponSeatAvailable}
                                    className={`w-full py-4 rounded-[24px] font-black text-base shadow-xl active:scale-[0.98] transition-all flex items-center justify-center gap-2
                                        ${!canSubmit || !couponSeatAvailable
                                            ? 'bg-gray-100 text-gray-400 cursor-not-allowed'
                                            : 'bg-[#633AE8] text-white shadow-[#633AE8]/20 hover:bg-[#5327c9]'
                                        }`}
                                >
                                    <span className="material-symbols-outlined text-[20px]">confirmation_number</span>
                                    {couponSeatAvailable ? '프리패스로 신청하기' : '프리패스석 마감'}
                                </button>
                            )}
                        </div>

                        {payFlow ? (
                            <p className="text-[10px] text-center text-[var(--moca-text-3)] font-medium mt-3 leading-relaxed opacity-60">
                                * 결제가 완료되면 참석이 바로 확정됩니다.<br />환불은 수업 시작 3일 전까지 전액 가능하며, 이후에는 환불되지 않습니다.
                            </p>
                        ) : (
                            <p className="text-[10px] text-center text-[var(--moca-text-3)] font-medium mt-3 leading-relaxed opacity-60">
                                * 신청 즉시 담당자에게 알림이 전달되며,<br />영업일 기준 1일 내로 확인 및 승인 안내를 드립니다.
                            </p>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
};

export default ClassApplyModal;
