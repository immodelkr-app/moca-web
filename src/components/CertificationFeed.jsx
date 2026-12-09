import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { getUser } from '../services/userService';
import {
    fetchCertPosts,
    createCertPost,
    updateCertPost,
    deleteCertPost,
    fetchMyLikedPostIds,
} from '../services/certificationService';
import CertificationUploadModal from './CertificationUploadModal';
import CertificationEditModal from './CertificationEditModal';
import CertificationPostCard from './CertificationPostCard';

const EMPTY_MESSAGES = {
    '전체': '아직 모카그램 포스트가 없어요!\n첫 번째 일상이나 활동 후기를 올려보세요 📸',
};

const CertificationFeed = () => {
    const navigate = useNavigate();
    const user = getUser();
    const myNickname = user?.nickname || user?.name || '익명모카';

    const [posts, setPosts] = useState([]);
    const [likedPostIds, setLikedPostIds] = useState([]);
    const [isLoading, setIsLoading] = useState(true);
    // 홈 '내 일상 올리기'에서 ?upload=1로 들어오면 업로드 창을 바로 연다
    const [showUploadModal, setShowUploadModal] = useState(() => new URLSearchParams(window.location.search).get('upload') === '1');
    const [editingPost, setEditingPost] = useState(null);
    const [isRefreshing, setIsRefreshing] = useState(false);

    const loadData = useCallback(async (showSpinner = true) => {
        if (showSpinner) setIsLoading(true);
        try {
            const [postsData, likesData] = await Promise.all([
                fetchCertPosts('전체'),
                fetchMyLikedPostIds(myNickname),
            ]);
            setPosts(postsData);
            setLikedPostIds(likesData);
        } finally {
            setIsLoading(false);
        }
    }, [myNickname]);

    useEffect(() => {
        loadData();
    }, [loadData]);

    // 홈 사진 줄에서 ?post=<id>로 들어오면 그 게시물 위치로 스크롤
    useEffect(() => {
        if (isLoading) return;
        const postId = new URLSearchParams(window.location.search).get('post');
        if (postId) document.getElementById(`cert-post-${postId}`)?.scrollIntoView({ block: 'start' });
    }, [isLoading]);

    const handleUploadSuccess = async ({ activityType, tagLabel, caption, imageFiles, isMarketingAgreed }) => {
        const { post, error } = await createCertPost({
            userNickname: myNickname,
            activityType,
            tagLabel,
            caption,
            imageFiles,
            isMarketingAgreed,
        });
        if (error) {
            throw error;
        }
        if (post) {
            setPosts(prev => [post, ...prev]);
        }
    };

    const handleEditSuccess = async ({ activityType, tagLabel, caption }) => {
        const { post, error } = await updateCertPost(editingPost.id, { activityType, tagLabel, caption });
        if (error) {
            throw error;
        }
        if (post) {
            setPosts(prev => prev.map(p => p.id === post.id ? post : p));
        }
    };

    const handleDelete = async (postId) => {
        if (!window.confirm('이 게시물을 삭제할까요?')) return;
        await deleteCertPost(postId);
        setPosts(prev => prev.filter(p => p.id !== postId));
    };

    const handleLikeChange = (postId, isLiked) => {
        setLikedPostIds(prev =>
            isLiked ? [...prev, postId] : prev.filter(id => id !== postId)
        );
    };

    const handleRefresh = async () => {
        setIsRefreshing(true);
        await loadData(false);
        setIsRefreshing(false);
    };

    return (
        <div className="min-h-screen flex flex-col" style={{backgroundColor:'var(--moca-bg)',color:'var(--moca-text)'}}>
            {/* Header */}
            <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-[#E8E0FA]">
                <div className="flex items-center justify-between px-4 pt-4 pb-3">
                    <button
                        onClick={() => navigate('/home/dashboard')}
                        className="w-10 h-10 rounded-full bg-[#F3E8FF] flex items-center justify-center border border-[#E8E0FA] hover:bg-[#EDE8FF] transition-colors"
                    >
                        <span className="material-symbols-outlined text-[20px] text-[#7C3AED]">arrow_back</span>
                    </button>

                    <div className="text-center">
                        <h1 className="text-[#1F1235] font-black text-[17px] tracking-tight">📸 모카그램</h1>
                        <p className="text-[#9CA3AF] text-[11px] mt-0.5 font-bold">모델들의 일상 & 후기 소통 공간</p>
                    </div>

                    <button
                        onClick={handleRefresh}
                        className="w-10 h-10 rounded-full bg-[#F3E8FF] flex items-center justify-center border border-[#E8E0FA] hover:bg-[#EDE8FF] transition-colors"
                    >
                        <span className={`material-symbols-outlined text-[20px] text-[#7C3AED] ${isRefreshing ? 'animate-spin' : ''}`}>
                            refresh
                        </span>
                    </button>
                </div>
            </header>

            {/* Feed Content */}
            <div className="flex-1 px-4 py-4 pb-32 space-y-4">
                {isLoading ? (
                    /* Skeleton Loading */
                    <div className="space-y-4">
                        {[1, 2, 3].map(i => (
                            <div key={i} className="bg-white border border-[#E8E0FA] rounded-3xl overflow-hidden animate-pulse">
                                <div className="flex items-center gap-3 px-4 py-4">
                                    <div className="w-9 h-9 rounded-full bg-[#F3E8FF]" />
                                    <div className="space-y-1.5">
                                        <div className="w-24 h-3 bg-[#F3E8FF] rounded-full" />
                                        <div className="w-16 h-2.5 bg-[#F8F5FF] rounded-full" />
                                    </div>
                                </div>
                                <div className="w-full aspect-square bg-[#F8F5FF]" />
                                <div className="px-4 py-3 space-y-2">
                                    <div className="w-20 h-3 bg-[#F3E8FF] rounded-full" />
                                    <div className="w-40 h-2.5 bg-[#F8F5FF] rounded-full" />
                                </div>
                            </div>
                        ))}
                    </div>
                ) : posts.length === 0 ? (
                    /* Empty State */
                    <div className="flex flex-col items-center justify-center py-20 gap-4">
                        <div className="w-20 h-20 rounded-3xl bg-gradient-to-br from-[#6C63FF]/20 to-[#A78BFA]/10 border border-[#6C63FF]/20 flex items-center justify-center">
                            <span className="material-symbols-outlined text-[#A78BFA] text-[40px]">photo_camera</span>
                        </div>
                        <p className="text-[#5B4E7A] text-[15px] text-center leading-relaxed whitespace-pre-line font-medium">
                            {EMPTY_MESSAGES[activeFilter]}
                        </p>
                        <button
                            onClick={() => setShowUploadModal(true)}
                            className="mt-2 flex items-center gap-2 px-6 py-3 rounded-2xl bg-gradient-to-r from-[#6C63FF] to-[#A78BFA] text-white font-black text-[14px] shadow-lg shadow-[#6C63FF]/30 active:scale-95 transition-transform"
                        >
                            <span className="material-symbols-outlined text-[18px]">add_photo_alternate</span>
                            모카그램 포스트 작성
                        </button>
                    </div>
                ) : (
                    /* Posts Feed */
                    posts.map(post => (
                        <div key={post.id} id={`cert-post-${post.id}`} className="scroll-mt-20">
                            <CertificationPostCard
                                post={post}
                                myNickname={myNickname}
                                likedPostIds={likedPostIds}
                                onLikeChange={handleLikeChange}
                                onDelete={handleDelete}
                                onEdit={setEditingPost}
                            />
                        </div>
                    ))
                )}
            </div>

            {/* FAB - Upload Button */}
            <div className="fixed bottom-32 right-5 z-20">
                <button
                    onClick={() => setShowUploadModal(true)}
                    className="w-14 h-14 rounded-2xl bg-gradient-to-br from-[#6C63FF] to-[#A78BFA] flex items-center justify-center shadow-xl shadow-[#6C63FF]/40 hover:shadow-[#6C63FF]/60 transition-all active:scale-90"
                    style={{
                        animation: 'float 3s ease-in-out infinite',
                    }}
                >
                    <span className="material-symbols-outlined text-white text-[26px]">add_photo_alternate</span>
                </button>
            </div>

            {/* Upload Modal */}
            {showUploadModal && (
                <CertificationUploadModal
                    onClose={() => setShowUploadModal(false)}
                    onSuccess={handleUploadSuccess}
                />
            )}

            {/* Edit Modal */}
            {editingPost && (
                <CertificationEditModal
                    post={editingPost}
                    onClose={() => setEditingPost(null)}
                    onSuccess={handleEditSuccess}
                />
            )}

            <style>{`
                @keyframes float {
                    0%, 100% { transform: translateY(0px); }
                    50% { transform: translateY(-6px); }
                }
            `}</style>
        </div>
    );
};

export default CertificationFeed;
