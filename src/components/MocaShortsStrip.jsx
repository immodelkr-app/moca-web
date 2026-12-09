import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { fetchKimDaepyoVideos } from '../services/youtubeService';
import { fetchFeaturedVideos } from '../services/mocaTVService';

// 홈 '모카TV 숏츠' - 세로 영상(유튜브 쇼츠 + 릴스/틱톡)만 최신순 가로 스크롤, 없으면 숨김
const MocaShortsStrip = () => {
    const navigate = useNavigate();
    const [videos, setVideos] = useState([]);

    useEffect(() => {
        let mounted = true;
        Promise.all([fetchKimDaepyoVideos().catch(() => []), fetchFeaturedVideos().catch(() => [])])
            .then(([yt, featured]) => {
                if (!mounted) return;
                const vertical = [...yt, ...featured].filter((v) => v.isShorts && v.thumbnail);
                vertical.sort((a, b) => new Date(b.pubDate) - new Date(a.pubDate));
                setVideos(vertical.slice(0, 8));
            });
        return () => { mounted = false; };
    }, []);

    if (videos.length === 0) return null;

    const open = (video) => {
        // 앱 안 재생기가 없는 릴스/틱톡은 탭한 순간 바로 원본으로 (나중에 열면 팝업 차단됨)
        if (video.isFeatured && !video.embedUrl) {
            window.open(video.link, '_blank', 'noopener,noreferrer');
            return;
        }
        navigate(`/home/tv?v=${encodeURIComponent(video.id)}`);
    };

    return (
        <div className="px-6 mb-6">
            <div className="flex items-center justify-between mb-3">
                <h3 className="text-[#1F1235] font-black text-base flex items-center gap-1.5">
                    <span className="material-symbols-outlined text-[#8B5CF6] text-[18px]">smart_display</span>
                    모카TV 숏츠
                </h3>
                <button onClick={() => navigate('/home/tv')} className="text-xs font-bold text-[#8B5CF6] flex items-center">
                    전체보기<span className="material-symbols-outlined text-[16px]">chevron_right</span>
                </button>
            </div>
            <div className="flex gap-2.5 overflow-x-auto hide-scrollbar pb-1">
                {videos.map((video) => (
                    <button
                        key={video.id}
                        onClick={() => open(video)}
                        className="relative flex-shrink-0 w-28 aspect-[9/16] rounded-2xl overflow-hidden bg-black active:scale-95 transition-all"
                    >
                        <img src={video.thumbnail} alt={video.title} loading="lazy" className="w-full h-full object-cover" />
                        <span className="absolute top-1.5 right-1.5 w-7 h-7 rounded-full bg-black/40 flex items-center justify-center">
                            <span className="material-symbols-outlined text-white text-[18px]">play_arrow</span>
                        </span>
                        <span className="absolute inset-x-0 bottom-0 px-2 pt-6 pb-2 bg-gradient-to-t from-black/75 to-transparent text-left">
                            <span className="text-white text-[11px] font-bold leading-snug line-clamp-2">{video.title.replace(/#\S+/g, '').trim()}</span>
                        </span>
                    </button>
                ))}
            </div>
        </div>
    );
};

export default MocaShortsStrip;
