import { useEffect, useRef } from 'react';
import { supabase, isSupabaseEnabled } from '../services/supabaseClient';
import { saveUser, getMyUsers, logoutUser, requestMocaSessionToken } from '../services/userService';
import { USER_COLS_SAFE } from '../services/userColumns';
import { syncUserWithCore } from '../lib/imCoreAuth';

export const useAuthSync = () => {
    const isLoggedOutRef = useRef(false);
    const syncInProgressRef = useRef(false);
    // OAuth 콜백 여부 감지 (hash에 access_token이 있었는지)
    const isOAuthCallbackRef = useRef(
        window.location.hash.includes('access_token') ||
        window.location.search.includes('code=')
    );

    useEffect(() => {
        const enabled = isSupabaseEnabled();
        if (!enabled) return;

        // URL에서 OAuth hash fragment 제거 (히스토리 오염 방지)
        if (window.location.hash.includes('access_token')) {
            window.history.replaceState(null, null, window.location.pathname);
        }

        const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
            console.log(`[useAuthSync] Event: ${event}, Session: ${!!session}, isOAuthCallback: ${isOAuthCallbackRef.current}`);

            if (event === 'SIGNED_OUT') {
                isLoggedOutRef.current = true;
                syncInProgressRef.current = false;
                return;
            }

            if (isLoggedOutRef.current) return;

            if (session?.user) {
                // SIGNED_IN: 명시적 로그인 → syncInProgress 무관하게 항상 처리
                // (다른 사람이 로그인하는 경우 이전 세션 오염 방지)
                if (event === 'SIGNED_IN') {
                    // 현재 localStorage 유저와 다른 사람이 로그인하면 즉시 클리어
                    const storedRaw = localStorage.getItem('i_model_user');
                    if (storedRaw) {
                        try {
                            const storedUser = JSON.parse(storedRaw);
                            if (storedUser?.id && storedUser.id !== session.user.id) {
                                console.log('[useAuthSync] Different user detected! Clearing stale session:', storedUser.id, '->', session.user.id);
                                localStorage.removeItem('i_model_user');
                            }
                        } catch (e) { /* ignore */ }
                    }
                    syncInProgressRef.current = true;
                    await syncAndRedirect(session, true);
                    syncInProgressRef.current = false;
                    return;
                }

                // INITIAL_SESSION / TOKEN_REFRESHED 등: 중복 실행 방지
                if (syncInProgressRef.current) return;

                // INITIAL_SESSION + OAuth 콜백: OAuth 복귀 후 세션 복원 → 리다이렉트 필요
                const shouldRedirect = event === 'INITIAL_SESSION' && isOAuthCallbackRef.current;

                // OAuth 콜백 플래그는 첫 번째 이벤트에서만 사용하고 리셋
                if (event === 'INITIAL_SESSION') {
                    isOAuthCallbackRef.current = false;
                }

                // INITIAL_SESSION에서도 다른 유저 세션 오염 방지
                if (event === 'INITIAL_SESSION') {
                    const storedRaw = localStorage.getItem('i_model_user');
                    if (storedRaw) {
                        try {
                            const storedUser = JSON.parse(storedRaw);
                            if (storedUser?.id && storedUser.id !== session.user.id) {
                                console.log('[useAuthSync] Stale session from different user on INITIAL_SESSION. Clearing.');
                                localStorage.removeItem('i_model_user');
                            }
                        } catch (e) { /* ignore */ }
                    }
                }

                syncInProgressRef.current = true;
                await syncAndRedirect(session, shouldRedirect);
                syncInProgressRef.current = false;
            }
        });

        async function syncAndRedirect(session, shouldRedirect) {
            const user = session.user;
            // 이메일 없는 소셜 유저(카카오 등)도 처리
            const email = (user.email || user.user_metadata?.email || '').toLowerCase();

            try {
                // 1. 현재 UUID 계정 확인
                // (소셜 로그인 세션으로 본인 확인 — 닉네임/해시 없이 auth.uid() 기준)
                const { data: myRows } = await getMyUsers('', '');
                const currentRecord = myRows.find((r) => r.id === user.id) || null;

                // 탈퇴(익명화)한 계정은 같은 구글 계정으로 다시 들어올 수 없게 차단
                if (currentRecord?.user_type === 'withdrawn') {
                    await logoutUser();
                    alert('탈퇴한 계정입니다. 다시 이용하시려면 고객센터로 문의해 주세요.');
                    shouldRedirect = false;
                    return;
                }

                // 2. 이메일로 기존 계정 검색 (이메일이 있는 경우만)
                let emailRecords = [];
                if (email) {
                    const { data: byEmail } = await supabase.rpc('get_my_email_users');
                    emailRecords = byEmail || [];
                }

                // 3. 가장 높은 등급 찾기
                const gradePriority = { VIP: 4, IMODEL: 3, GOLD: 2, SILVER: 1, BASIC: 0 };
                let bestRecord = emailRecords.reduce((prev, curr) => {
                    return (gradePriority[curr.grade] || 0) > (gradePriority[prev?.grade] || 0) ? curr : prev;
                }, currentRecord);

                const bestGrade = bestRecord?.grade || 'SILVER';

                if (currentRecord) {
                    // 기존 소셜 계정이 있으면 등급만 업데이트
                    if (gradePriority[bestGrade] > (gradePriority[currentRecord.grade] || 0)) {
                        await supabase.rpc('claim_social_grade');
                        currentRecord.grade = bestGrade;
                    }
                    // 다른 계정(bestRecord)의 연락처·닉네임이 섞이지 않도록 등급만 이어받는다
                    const mergedUser = { ...currentRecord, social: true };
                    saveUser(mergedUser);
                    // 모델뷰티 자동 로그인 토큰 (전화번호가 있는 회원만 의미 있음)
                    if (currentRecord.phone) await requestMocaSessionToken({ accessToken: session.access_token });

                    // im-core-auth SSO 동기화 (master_user_id 없는 경우에만)
                    if (!currentRecord.master_user_id && currentRecord.phone) {
                        try {
                            const syncResult = await syncUserWithCore({
                                phoneNumber: currentRecord.phone,
                                localUserId: currentRecord.id,
                                name: currentRecord.name || currentRecord.nickname,
                                grade: mergedUser.grade || bestGrade, // 아임모델 공화국에 등급 전달
                            });
                            if (syncResult?.success && syncResult?.masterUserId) {
                                await supabase.rpc('set_master_user_id', { p_id: currentRecord.id, p_master: syncResult.masterUserId });
                                saveUser({ ...mergedUser, master_user_id: syncResult.masterUserId });
                                console.log('[useAuthSync] im-core-auth SSO 동기화 완료:', syncResult.masterUserId);
                            }
                        } catch (syncErr) {
                            console.warn('[useAuthSync] im-core-auth SSO 동기화 실패 (비중단):', syncErr.message);
                        }
                    }
                } else {
                    // 처음 로그인한 경우: 기존 계정 정보가 있으면 가져오고, 없으면 새로 생성
                    const rawNickname =
                        user.user_metadata?.full_name ||
                        user.user_metadata?.name ||
                        (email ? email.split('@')[0] : `user_${user.id.substring(0, 6)}`);
                    // 필수 컬럼(phone·address·password_hash)은 빈값/무작위로 채우고, 전화·주소는 가입 직후 추가정보 화면에서 받는다.
                    // password_hash 무작위: 닉네임+비번 로그인 경로로는 이 계정에 들어올 수 없게 함
                    const newUser = {
                        id: user.id,
                        nickname: `${rawNickname.replace(/\s/g, '')}_${user.id.substring(0, 4)}`,
                        name: rawNickname,
                        email: email || null,
                        phone: '',
                        address: '',
                        password_hash: `social:${crypto.randomUUID()}`,
                        user_type: 'model',
                    };

                    const { data: created, error: insertError } = await supabase
                        .from('users').insert([newUser]).select(USER_COLS_SAFE).single();
                    if (insertError) {
                        console.warn('[useAuthSync] Insert failed:', insertError.message);
                    }
                    // 가입 INSERT의 등급은 서버가 SILVER로 고정하므로, 같은 이메일의 기존 최고 등급은 RPC로 이어받는다
                    if (created && bestGrade !== created.grade) {
                        const { data: claimed } = await supabase.rpc('claim_social_grade');
                        if (claimed) created.grade = claimed;
                    }
                    if (!created) throw insertError || new Error('회원 생성 실패');
                    const savedUser = { ...created, phone: '', social: true };
                    delete savedUser.password_hash;
                    saveUser(savedUser);

                    // im-core-auth SSO 동기화 (phone이 있는 경우에만)
                    const phoneForSync = savedUser.phone || bestRecord?.phone;
                    if (savedUser.id && phoneForSync) {
                        try {
                            const syncResult = await syncUserWithCore({
                                phoneNumber: phoneForSync,
                                localUserId: savedUser.id,
                                name: savedUser.name || savedUser.nickname,
                                grade: savedUser.grade || bestGrade, // 아임모델 공화국에 등급 전달
                            });
                            if (syncResult?.success && syncResult?.masterUserId) {
                                await supabase.rpc('set_master_user_id', { p_id: savedUser.id, p_master: syncResult.masterUserId });
                                saveUser({ ...savedUser, master_user_id: syncResult.masterUserId });
                                console.log('[useAuthSync] im-core-auth SSO 동기화 완료 (신규):', syncResult.masterUserId);
                            }
                        } catch (syncErr) {
                            console.warn('[useAuthSync] im-core-auth SSO 동기화 실패 (비중단):', syncErr.message);
                        }
                    }
                }

                console.log(`[useAuthSync] Sync complete. Grade: ${bestGrade}, shouldRedirect: ${shouldRedirect}`);

            } catch (err) {
                console.error('[useAuthSync] Sync failed:', err);
                // DB 회원 없이 로컬만 저장하면 반쯤 로그인된 깨진 상태가 되므로 로그아웃 처리
                await logoutUser();
                alert('구글 로그인 처리 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.');
                shouldRedirect = false;
            } finally {
                const isInteractive = sessionStorage.getItem('interactive_login') === 'true';
                if (isInteractive) {
                    sessionStorage.removeItem('interactive_login');
                }

                // 동기화 성공/실패 관계없이 shouldRedirect면 이동 (단, 인터랙티브 로그인이 아닐 때만)
                if (shouldRedirect && !isInteractive) {
                    redirectToDashboard();
                }
            }
        }

        function redirectToDashboard() {
            const currentPath = window.location.pathname;
            // 메인 페이지나 로그인 페이지에 있을 때만 대시보드로 리다이렉트
            if (currentPath === '/' || currentPath === '/index.html' || currentPath.includes('login')) {
                const redirectTo = sessionStorage.getItem('redirect_to');
                if (redirectTo) {
                    console.log('[useAuthSync] Redirecting to saved path:', redirectTo);
                    sessionStorage.removeItem('redirect_to');
                    window.location.replace(redirectTo);
                } else {
                    console.log('[useAuthSync] Redirecting to dashboard...');
                    window.location.replace('/home/dashboard');
                }
            }
        }

        return () => subscription.unsubscribe();
    }, []);
};
