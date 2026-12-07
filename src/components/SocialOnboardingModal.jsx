import React, { useState } from 'react';
import DaumPostcode from 'react-daum-postcode';
import TermsModal from './TermsModal';
import { getUser, completeSocialProfile, logoutUser } from '../services/userService';

/**
 * 구글로 처음 가입한 회원의 추가정보(이름·전화·주소·약관) 입력.
 * 전화번호가 있어야 통합포인트 연동·문자 안내가 되므로 입력 전에는 닫을 수 없다.
 */
const SocialOnboardingModal = ({ onDone }) => {
    const user = getUser();
    const [form, setForm] = useState({ name: user?.name || '', phone: '', address: '', address_detail: '' });
    const [agreed, setAgreed] = useState(false);
    const [marketing, setMarketing] = useState(false);
    const [showPostcode, setShowPostcode] = useState(false);
    const [showTerms, setShowTerms] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

    const set = (k) => (e) => setForm((p) => ({ ...p, [k]: e.target.value }));

    const handleSubmit = async (e) => {
        e.preventDefault();
        const phoneDigits = form.phone.replace(/\D/g, '');
        if (!form.name.trim()) return setError('이름을 입력해 주세요.');
        if (!/^01\d{8,9}$/.test(phoneDigits)) return setError('휴대폰 번호를 정확히 입력해 주세요.');
        if (!form.address) return setError('주소를 입력해 주세요.');
        if (!agreed) return setError('필수 약관에 동의해 주세요.');
        setSaving(true);
        setError('');
        const { error: err } = await completeSocialProfile({ ...form, name: form.name.trim(), phone: phoneDigits, marketing });
        setSaving(false);
        if (err) return setError(err.message);
        onDone();
    };

    const handleLogout = async () => {
        await logoutUser();
        window.location.href = '/';
    };

    const input = 'w-full px-4 py-3 rounded-2xl bg-[#F8F5FF] border border-[#E8E0FA] focus:border-[#9333EA] outline-none font-bold text-[#1F1235] text-sm';

    return (
        <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
            <form onSubmit={handleSubmit} className="bg-white rounded-3xl w-full max-w-md p-6 space-y-3 shadow-2xl max-h-[90vh] overflow-y-auto">
                <h2 className="text-lg font-black text-[#1F1235]">가입을 마무리해 주세요</h2>
                <p className="text-xs text-[#9CA3AF] font-bold">캐스팅·클래스 안내를 받으려면 아래 정보가 필요해요.</p>
                <input className={input} placeholder="이름" value={form.name} onChange={set('name')} />
                <input className={input} placeholder="휴대폰 번호 (- 없이)" inputMode="numeric" value={form.phone} onChange={set('phone')} />
                <button type="button" onClick={() => setShowPostcode(true)} className={`${input} text-left ${form.address ? '' : 'text-[#9CA3AF]'}`}>
                    {form.address || '주소 검색'}
                </button>
                {form.address && <input className={input} placeholder="상세주소" value={form.address_detail} onChange={set('address_detail')} />}

                <label className="flex items-center gap-2 text-xs font-bold text-[#1F1235] pt-1">
                    <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="accent-[#9333EA] w-4 h-4" />
                    [필수] 서비스 이용약관 및 개인정보 수집·이용 동의
                    <button type="button" onClick={() => setShowTerms(true)} className="ml-auto text-[#9CA3AF] underline">보기</button>
                </label>
                <label className="flex items-center gap-2 text-xs font-bold text-[#1F1235]">
                    <input type="checkbox" checked={marketing} onChange={(e) => setMarketing(e.target.checked)} className="accent-[#9333EA] w-4 h-4" />
                    [선택] 마케팅 정보 수신 동의
                </label>

                {error && <p className="text-red-500 text-xs font-bold text-center">{error}</p>}
                <button type="submit" disabled={saving} className="w-full py-3.5 rounded-2xl bg-[#9333EA] text-white font-black text-base disabled:opacity-50">
                    {saving ? '저장 중...' : '가입 완료'}
                </button>
                <button type="button" onClick={handleLogout} className="w-full text-center text-[11px] text-[#9CA3AF] underline">로그아웃</button>
            </form>

            {showPostcode && (
                <div className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/60 p-4">
                    <div className="bg-white rounded-2xl w-full max-w-md overflow-hidden">
                        <div className="flex items-center justify-between px-5 py-4 border-b">
                            <h3 className="font-black text-[#1F1235]">주소 검색</h3>
                            <button type="button" onClick={() => setShowPostcode(false)} className="material-symbols-outlined text-[#9CA3AF]">close</button>
                        </div>
                        <DaumPostcode
                            scriptUrl="https://t1.kakaocdn.net/mapjsapi/bundle/postcode/prod/postcode.v2.js"
                            onComplete={(d) => { setForm((p) => ({ ...p, address: d.address })); setShowPostcode(false); }}
                            style={{ height: '450px' }}
                        />
                    </div>
                </div>
            )}
            {showTerms && <TermsModal onClose={() => setShowTerms(false)} initialTab={0} />}
        </div>
    );
};

export default SocialOnboardingModal;
