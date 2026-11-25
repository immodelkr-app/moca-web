import React from 'react';

// 오디션 참가자 사진. 사진이 없으면 참가번호로 색을 고른 아바타를 앱 안에서 그린다 (외부 서비스로 이름이 나가지 않게).
const PALETTE = [
    ['#f5d0fe', '#a21caf'], ['#fde68a', '#b45309'], ['#bae6fd', '#0369a1'], ['#bbf7d0', '#15803d'],
    ['#fecaca', '#b91c1c'], ['#ddd6fe', '#6d28d9'], ['#fed7aa', '#c2410c'], ['#a5f3fc', '#0e7490'],
];

const AuditionPhoto = ({ entry }) => {
    if (entry.photo_url) return <img src={entry.photo_url} alt="" className="w-full h-full object-cover" />;
    const [bg, fg] = PALETTE[Math.abs(Number(entry.entry_number) || 0) % PALETTE.length];
    return (
        <svg viewBox="0 0 100 100" className="w-full h-full" role="img" aria-label={`${entry.entry_number}번 아바타`}>
            <rect width="100" height="100" fill={bg} />
            <circle cx="50" cy="40" r="18" fill={fg} />
            <path d="M14 100c0-22 16-36 36-36s36 14 36 36z" fill={fg} />
            <text x="88" y="18" textAnchor="end" fontSize="16" fontWeight="900" fill={fg}>{entry.entry_number}</text>
        </svg>
    );
};

export default AuditionPhoto;
