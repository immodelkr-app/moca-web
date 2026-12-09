import React, { useEffect, useState } from 'react';
import { fetchCertPosts, parseImageUrls } from '../services/certificationService';

// 홈 '모델들의 일상' - 모카그램 최신 사진을 가로 스크롤로 노출 (HOT/베스트픽 우선)
const MocaGramStrip = ({ onOpen }) => {
    const [posts, setPosts] = useState([]);

    useEffect(() => {
        let mounted = true;
        fetchCertPosts(null, 20).then((data) => {
            if (!mounted) return;
            const withImage = (data || []).filter((p) => parseImageUrls(p.image_url).length > 0);
            const featured = (p) => (p.is_hot || p.is_marketing_pick ? 0 : 1);
            setPosts(withImage.sort((a, b) => featured(a) - featured(b)).slice(0, 7));
        }).catch(() => { });
        return () => { mounted = false; };
    }, []);

    if (posts.length === 0) return null;

    return (
        <div className="px-6 mb-8">
            <div className="flex items-center justify-between mb-3">
                <h3 className="text-[#1F1235] font-black text-base flex items-center gap-1.5">
                    <span className="material-symbols-outlined text-[#8B5CF6] text-[18px]">photo_camera</span>
                    모델들의 일상 · 모카그램
                </h3>
                <button onClick={() => onOpen('/home/cert')} className="text-xs font-bold text-[#8B5CF6] flex items-center">
                    전체보기<span className="material-symbols-outlined text-[16px]">chevron_right</span>
                </button>
            </div>
            <div className="flex gap-2.5 overflow-x-auto hide-scrollbar pb-1">
                {posts.map((post) => (
                    <button
                        key={post.id}
                        onClick={() => onOpen(`/home/cert?post=${post.id}`)}
                        className="relative flex-shrink-0 w-28 h-28 rounded-2xl overflow-hidden bg-[#EDE9FE] active:scale-95 transition-all"
                    >
                        <img
                            src={parseImageUrls(post.image_url)[0]}
                            alt={`${post.user_nickname}님의 모카그램`}
                            loading="lazy"
                            className="w-full h-full object-cover"
                        />
                        {(post.is_hot || post.is_marketing_pick) && (
                            <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-[#EF4444] text-white text-[10px] font-black">
                                {post.is_marketing_pick ? 'BEST' : 'HOT'}
                            </span>
                        )}
                        <span className="absolute inset-x-0 bottom-0 px-2 pt-4 pb-1.5 bg-gradient-to-t from-black/60 to-transparent text-white text-[11px] font-bold text-left truncate">
                            @{post.user_nickname}
                        </span>
                    </button>
                ))}
                <button
                    onClick={() => onOpen('/home/cert?upload=1')}
                    className="flex-shrink-0 w-28 h-28 rounded-2xl border-2 border-dashed border-[#C4B5FD] bg-white flex flex-col items-center justify-center gap-1 active:scale-95 transition-all"
                >
                    <span className="material-symbols-outlined text-[#8B5CF6] text-[28px]">add_a_photo</span>
                    <span className="text-[11px] font-black text-[#6D28D9] leading-tight">내 일상 올리기</span>
                    <span className="text-[10px] font-bold text-[#8B5CF6]/70">+100P</span>
                </button>
            </div>
        </div>
    );
};

export default MocaGramStrip;
