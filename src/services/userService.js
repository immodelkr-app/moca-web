/**
 * userService.js
 * 사용자 가입 정보를 localStorage + Supabase에 저장/관리
 *
 * Supabase가 설정되지 않으면 localStorage만 사용합니다.
 */
import { supabase, isSupabaseEnabled } from './supabaseClient';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { syncUserWithCore, updateGradeInCore } from '../lib/imCoreAuth';
import { notifyAdmin, sendSignupWelcome } from './solapiService';
import { USER_COLS_SAFE, CONTACT_COLS } from './userColumns';
import { shrinkImage } from './certificationService';
export { syncUserWithCore };

const USER_KEY = 'i_model_user';
const USERS_LIST_KEY = 'i_model_users_list';

/**
 * 비밀번호 단순 해시 (실제 프로덕션에서는 서버사이드에서 bcrypt 사용 권장)
 * 프론트엔드 임시 처리용
 */
const simpleHash = (str) => {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
        const char = str.charCodeAt(i);
        hash = ((hash << 5) - hash) + char;
        hash = hash & hash;
    }
    return hash.toString(36);
};

/**
 * 사용자의 현재 플랫폼 정보를 Supabase users 테이블에 동기화
 * @param {string} userId 
 */
/** 본인 행(연락처 포함) 조회. 닉네임+비밀번호 해시(또는 소셜 로그인 세션)로 서버가 본인 확인한다. 최신순. */
export const getMyUsers = async (nickname, hash) => {
    if (!supabase) return { data: [], error: null };
    const { data, error } = await supabase.rpc('get_my_users', { p_nickname: nickname || '', p_hash: hash || '' });
    return { data: Array.isArray(data) ? data : [], error };
};

// 등급·운영진·user_type·SSO id는 서버 RPC로만 바뀐다(20261115 잠금). 프로필 수정 payload에 섞여 있으면 update 전체가 거부되므로 제거.
const PROTECTED_USER_FIELDS = ['id', 'created_at', 'grade', 'grade_expires_at', 'is_staff_judge', 'user_type', 'master_user_id'];
const stripProtectedUserFields = (obj) => { PROTECTED_USER_FIELDS.forEach((k) => delete obj[k]); return obj; };

export const syncPlatformWithSupabase = async (userId) => {
    if (!supabase || !userId) return;
    const platform = Capacitor.getPlatform(); // 'android' | 'ios' | 'web'
    const isApp = platform === 'android' || platform === 'ios';
    const platformStr = isApp ? 'app' : 'web';

    try {
        const { error } = await supabase
            .from('users')
            .update({ last_platform: platformStr, last_active_at: new Date().toISOString() })
            .eq('id', userId);
        if (error) console.error('[syncPlatform] Error updating platform:', error);
        else console.log('[syncPlatform] Platform synced:', platformStr);
    } catch (err) {
        console.error('[syncPlatform] Exception:', err);
    }
};

/**
 * 사용자 정보 Supabase에 저장
 * @param {Object} userData
 * @returns {Promise<{data, error}>}
 */
export const saveUserToSupabase = async (userData) => {
    if (!isSupabaseEnabled()) {
        return { data: null, error: { message: 'Supabase not configured – using localStorage' } };
    }

    // 같은 전화번호로 이미 가입한 같은 유형(모델/업체) 계정이 있으면 가입 차단
    // (기존 DB에 하이픈 유무가 섞여 있어 두 형태 모두 비교)
    const phoneDigits = (userData.phone || '').replace(/\D/g, '');
    if (phoneDigits.length >= 10) {
        const { data: inUse, error: dupErr } = await supabase.rpc('phone_in_use', {
            p_phone: userData.phone,
            p_user_type: userData.user_type || 'model',
        });
        if (dupErr) return { data: null, error: dupErr };
        if (inUse) {
            return { data: null, error: { message: '이미 가입된 전화번호입니다. 아이디·비밀번호 찾기를 이용해 주세요.' } };
        }
    }

    const { data, error } = await supabase
        .from('users')
        .insert([{
            nickname: userData.nickname,
            password_hash: userData.password ? simpleHash(userData.password) : '',
            name: userData.name,
            phone: userData.phone,
            email: userData.email || null,
            address: userData.address,
            address_detail: userData.address_detail || userData.detailAddress || null,
            referral_source: userData.referralSource || [],
            grade: userData.grade || 'SILVER',
            gender: userData.gender || null,
            user_type: userData.user_type || 'model',
        }])
        .select(USER_COLS_SAFE)
        .single();

    // password_hash·연락처는 DB에서 바로 읽을 수 없으므로 세션용으로 방금 입력한 값을 직접 붙인다
    if (!error && data) {
        data.password_hash = userData.password ? simpleHash(userData.password) : '';
        data.phone = userData.phone;
        data.address = userData.address;
        data.address_detail = userData.address_detail || userData.detailAddress || null;
        data.email = userData.email || null;
    }

    if (!error && data) {
        notifyAdmin(`[모카] 신규 회원가입: ${userData.name || userData.nickname || '이름없음'} (${userData.phone || '연락처없음'})`);
        sendSignupWelcome(data.id); // 업체 계정은 서버에서 제외
    }

    // 업체 계정은 등급 개념이 없는 별도 계정 유형이므로 im-core-auth(아임모델공화국) SSO 동기화 대상에서 제외
    if (!error && data && userData.phone && userData.user_type !== 'company') {
        // im-core-auth SSO 동기화 (회원가입 직후)
        try {
            const syncResult = await syncUserWithCore({
                phoneNumber: userData.phone,
                localUserId: data.id,
                name: userData.name || userData.nickname,
                grade: data.grade, // 가입 시 서버가 정한 등급(신규 모델 GOLD)을 공화국에도 전달
            });
            if (syncResult?.success && syncResult?.masterUserId) {
                await supabase.rpc('set_master_user_id', { p_id: data.id, p_master: syncResult.masterUserId });
                data.master_user_id = syncResult.masterUserId;
                console.log('[userService] im-core-auth SSO 동기화 완료 (회원가입):', syncResult.masterUserId);
            }
        } catch (syncErr) {
            console.warn('[userService] im-core-auth SSO 동기화 실패 (비중단):', syncErr.message);
        }
    }

    return { data, error };
};

/**
 * 사용자 전체 정보 localStorage 저장
 * @param {Object} userData - { nickname, name, phone, address, email, referralSource, grade, password }
 */
export const saveUser = (userData) => {
    const userWithMeta = {
        ...userData,
        grade: userData.grade === 'BASIC' ? 'SILVER' : (userData.grade || 'SILVER'),
        joinedAt: userData.joinedAt || new Date().toISOString(),
        auth_expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(), // 1시간 후 만료
    };
    // 비밀번호는 로컬 세션(현재 로그인 세션용)에 평문 저장 안 함
    const { password, ...safeData } = userWithMeta;
    localStorage.setItem(USER_KEY, JSON.stringify(safeData));

    // 로컬 가입자 목록 업데이트 (Supabase 환경이 아닐 때의 DB 역할)
    const usersListRaw = localStorage.getItem(USERS_LIST_KEY);
    let usersList = [];
    if (usersListRaw) {
        try {
            usersList = JSON.parse(usersListRaw);
        } catch (e) {
            usersList = [];
        }
    }

    const existingIndex = usersList.findIndex(u => u.nickname === userData.nickname);
    const userToSave = {
        ...safeData,
        password_hash: userData.password ? simpleHash(userData.password) : userData.password_hash || ''
    };

    if (existingIndex >= 0) {
        usersList[existingIndex] = { ...usersList[existingIndex], ...userToSave };
    } else {
        usersList.push(userToSave);
    }
    localStorage.setItem(USERS_LIST_KEY, JSON.stringify(usersList));

    // Sync platform and push token to Supabase if available
    if (safeData.id) {
        syncPlatformWithSupabase(safeData.id);
        import('./pushNotificationService').then(({ syncPushTokenWithSupabase }) => {
            syncPushTokenWithSupabase(safeData.id);
        }).catch(err => {
            console.error('[saveUser] failed to import pushNotificationService:', err);
        });
    }

    return safeData;
};

/**
 * 저장된 사용자 정보 불러오기
 * @returns {Object|null}
 */
export const getUser = () => {
    const data = localStorage.getItem(USER_KEY);
    if (!data) return null;
    try {
        let parsed = JSON.parse(data);
        if (typeof parsed === 'string') {
            return saveUser({ nickname: parsed, name: parsed });
        }

        // [Migration/Heal] 중첩 구조 보정 로직 (? { user: {...}, error: null })
        if (parsed && parsed.user && typeof parsed.user === 'object' && parsed.user.nickname) {
            console.log('[userService] Session nested structure detected. Healing session...', parsed.user.nickname);
            const healedUser = { ...parsed.user };
            // auth_expires_at 이나 기타 필드 보정
            if (!healedUser.auth_expires_at) {
                healedUser.auth_expires_at = new Date(Date.now() + 60 * 60 * 1000).toISOString();
            }
            localStorage.setItem(USER_KEY, JSON.stringify(healedUser));
            parsed = healedUser;
        }

        // 만료 시간 체크
        if (parsed.auth_expires_at) {
            const now = new Date();
            const expiresAt = new Date(parsed.auth_expires_at);
            if (now > expiresAt) {
                // 만료된 경우 로그아웃 처리
                logoutUser({ expired: true });
                return null;
            }
        }

        return parsed;
    } catch {
        return null;
    }
};

/**
 * 로그인 여부 확인
 */
export const isLoggedIn = () => !!getUser();

// 구글 OAuth "웹 클라이언트" ID (공개값, GCP 프로젝트 IMMOCA의 'immoca'). Supabase 구글 provider의 Client ID와 같아야 한다.
// 같은 프로젝트에 Android 클라이언트 2개(업로드키·Play 앱서명키 SHA-1)가 있어야 앱에서 계정창이 뜬다. 비어 있으면 버튼 숨김.
export const GOOGLE_WEB_CLIENT_ID = '1035713999053-4i9a5k0gsn0457uroib1eef93cjssedo.apps.googleusercontent.com';
const GoogleSignIn = registerPlugin('GoogleSignIn');

/** 앱(안드로이드) 구글 로그인 버튼을 보여줄 수 있는지: 새 앱 버전 + 클라이언트 ID 설정 완료 */
export const isGoogleNativeAvailable = () => !!GOOGLE_WEB_CLIENT_ID && Capacitor.isPluginAvailable('GoogleSignIn');

/**
 * 앱 구글 계정 선택창 → Supabase 로그인. 회원 생성/이동은 useAuthSync(SIGNED_IN)가 처리.
 * nonce: 구글엔 SHA-256 해시를, Supabase엔 원문을 넘겨 토큰 재사용 공격을 막는다.
 */
export const signInWithGoogleNative = async () => {
    const rawNonce = crypto.randomUUID();
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rawNonce));
    const hashedNonce = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
    const { idToken } = await GoogleSignIn.signIn({ serverClientId: GOOGLE_WEB_CLIENT_ID, nonce: hashedNonce });
    const { error } = await supabase.auth.signInWithIdToken({ provider: 'google', token: idToken, nonce: rawNonce });
    if (error) throw error;
};

/**
 * 소셜 가입 추가정보 저장 (이름·전화·주소·약관). 본인 확인은 auth.uid()(구글 세션).
 */
export const completeSocialProfile = async ({ name, phone, address, address_detail, marketing }) => {
    const user = getUser();
    if (!user?.id) return { error: { message: '로그인 정보가 없습니다.' } };
    const { data: inUse, error: dupErr } = await supabase.rpc('phone_in_use', { p_phone: phone, p_user_type: 'model' });
    if (dupErr) return { error: dupErr };
    if (inUse) return { error: { message: '이미 가입된 전화번호입니다. 기존 아이디로 로그인해 주세요. (아이디 찾기 이용 가능)' } };

    const { error: contactErr } = await supabase.rpc('update_my_contact', {
        p_nickname: '', p_hash: '', p_id: user.id, p_patch: { phone, address, address_detail },
    });
    if (contactErr) return { error: { message: '정보를 저장하지 못했습니다. 다시 로그인해 주세요.' } };
    const now = new Date().toISOString();
    const { error } = await supabase.from('users').update({
        name, terms_consent: true, terms_consent_at: now, marketing_consent: !!marketing, marketing_consent_at: marketing ? now : null,
    }).eq('id', user.id);
    if (error) return { error: { message: '정보를 저장하지 못했습니다.' } };

    const updated = { ...user, name, phone, address, address_detail, terms_consent: true, marketing_consent: !!marketing };
    saveUser(updated);
    const { data: { session } } = await supabase.auth.getSession();
    if (session) await requestMocaSessionToken({ accessToken: session.access_token });
    notifyAdmin(`[모카] 신규 회원가입(구글): ${name} (${phone})`);
    sendSignupWelcome(user.id);
    try {
        const syncResult = await syncUserWithCore({ phoneNumber: phone, localUserId: user.id, name });
        if (syncResult?.success && syncResult?.masterUserId) {
            await supabase.rpc('set_master_user_id', { p_id: user.id, p_master: syncResult.masterUserId });
            saveUser({ ...updated, master_user_id: syncResult.masterUserId });
        }
    } catch (e) { console.warn('[completeSocialProfile] im-core-auth 동기화 실패 (비중단):', e.message); }
    return { error: null };
};

/**
 * 소셜 로그인 (간편 로그인) 시작
 * @param {string} provider - 'kakao' | 'google'
 */
export const signInWithSocial = async (provider) => {
    if (!isSupabaseEnabled()) {
        throw new Error('Supabase가 활성화되지 않았습니다.');
    }
    const { error } = await supabase.auth.signInWithOAuth({
        provider,
        options: {
            redirectTo: window.location.origin + '/'
        }
    });
    if (error) throw error;
};

export const MOCA_SESSION_TOKEN_KEY = 'moca_session_token';

/**
 * 모델뷰티 자동 로그인용 서버 서명 토큰 발급 (실패해도 로그인은 그대로 진행).
 * 일반 회원은 { nickname, passwordHash }, 구글 회원은 { accessToken }(Supabase 로그인 토큰)으로 본인 확인.
 */
export const requestMocaSessionToken = async (proof) => {
    try {
        const r = await fetch('/api/moca-session', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(proof),
        });
        const j = r.ok ? await r.json() : null;
        if (j?.token) localStorage.setItem(MOCA_SESSION_TOKEN_KEY, j.token);
    } catch (e) { /* 토큰 없으면 모델뷰티는 일반 로그인으로 열림 */ }
};

/**
 * 사용자 로그인 로직
 * @param {string} nickname
 * @param {string} password
 * @returns {Promise<{user, error}>}
 */
export const loginUser = async (nickname, password) => {

    const hash = simpleHash(password);

    if (isSupabaseEnabled()) {
        // password_hash 직접 조회는 막혀 있어 RPC로 닉네임+해시를 서버에서 대조한다
        const { data, error } = await supabase.rpc('login_user', { p_nickname: nickname, p_hash: hash }).maybeSingle();

        if (error?.message?.includes('locked')) {
            return { user: null, error: { message: '로그인 시도가 너무 많습니다. 15분 뒤에 다시 시도하거나 비밀번호 찾기를 이용해 주세요.' } };
        }
        if (error || !data) {
            return { user: null, error: { message: '닉네임 또는 비밀번호가 일치하지 않습니다.' } };
        }

        // --- 골드 회원 자동 강등 처리 ---
        if (data.grade === 'GOLD' && data.grade_expires_at) {
            const now = new Date();
            const expiresAt = new Date(data.grade_expires_at);
            if (now > expiresAt) {
                // 만료됨 -> 강등
                const { error: downgradeError } = await supabase.rpc('expire_user_grade', { p_id: data.id });

                if (!downgradeError) {
                    data.grade = 'SILVER';
                    data.grade_expires_at = null;
                    // 아임모델 공화국에 실시간 등급 강등 반영
                    if (data.master_user_id) {
                        updateGradeInCore({ masterUserId: data.master_user_id, grade: 'SILVER' });
                    }
                }
            }
        }

        // im-core-auth SSO 동기화 (로그인 시 master_user_id 없으면 시도)
        if (!data.master_user_id && data.phone) {
            try {
                const syncResult = await syncUserWithCore({
                    phoneNumber: data.phone,
                    localUserId: data.id,
                    name: data.name || data.nickname,
                    grade: data.grade, // 아임모델 공화국에 등급 전달
                });
                if (syncResult?.success && syncResult?.masterUserId) {
                    await supabase.rpc('set_master_user_id', { p_id: data.id, p_master: syncResult.masterUserId });
                    data.master_user_id = syncResult.masterUserId;
                    console.log('[userService] im-core-auth SSO 동기화 완료 (로그인):', syncResult.masterUserId);
                }
            } catch (syncErr) {
                console.warn('[userService] im-core-auth SSO 동기화 실패 (비중단):', syncErr.message);
            }
        }

        await requestMocaSessionToken({ nickname, passwordHash: hash });

        return { user: data, error: null };
    } else {
        // 로컬 fallback
        const usersListRaw = localStorage.getItem(USERS_LIST_KEY);
        if (!usersListRaw) {
            return { user: null, error: { message: '가입된 사용자가 없습니다. 회원가입을 먼저 진행해주세요.' } };
        }
        let usersList = [];
        try {
            usersList = JSON.parse(usersListRaw);
        } catch (e) { }

        const user = usersList.find(u => u.nickname === nickname && u.password_hash === hash);
        if (!user) {
            return { user: null, error: { message: '닉네임 또는 비밀번호가 일치하지 않습니다.' } };
        }

        return { user, error: null };
    }
};

/**
 * 비밀번호 재설정 로직 (닉네임과 연락처로 본인 확인)
 * @param {string} nickname 
 * @param {string} phone 
 * @param {string} newPassword 
 * @returns {Promise<{success: boolean, error: object|null}>}
 */
// 비밀번호 재설정 1단계: 닉네임+연락처가 일치하면 서버(password-reset 함수)가 인증번호를 문자로 발송
export const sendPasswordResetCode = async (nickname, phone) => {
    if (!isSupabaseEnabled()) return { success: true, error: null }; // 로컬 fallback은 인증 없음
    const { data, error } = await supabase.functions.invoke('password-reset', { body: { action: 'send', nickname, phone } });
    if (error || !data?.success) {
        return { success: false, error: { message: data?.error || '인증번호 발송에 실패했습니다.' } };
    }
    return { success: true, error: null };
};

// 비밀번호 재설정 2단계: 문자로 받은 인증번호가 맞을 때만 서버가 비밀번호를 교체
export const resetUserPassword = async (nickname, phone, code, newPassword) => {
    const newHash = simpleHash(newPassword);

    if (isSupabaseEnabled()) {
        const { data, error } = await supabase.functions.invoke('password-reset', {
            body: { action: 'reset', nickname, phone, code, newHash },
        });
        if (error || !data?.success) {
            return { success: false, error: { message: data?.error || '비밀번호 재설정 중 오류가 발생했습니다.' } };
        }
        return { success: true, error: null };
    } else {
        // 로컬 fallback
        const usersListRaw = localStorage.getItem(USERS_LIST_KEY);
        if (!usersListRaw) {
            return { success: false, error: { message: '가입된 사용자가 없습니다.' } };
        }

        let usersList = [];
        try { usersList = JSON.parse(usersListRaw); } catch (e) { }

        const index = usersList.findIndex(u => u.nickname === nickname && u.phone === phone);
        if (index === -1) {
            return { success: false, error: { message: '일치하는 통합 정보를 찾을 수 없습니다.' } };
        }

        usersList[index].password_hash = newHash;
        localStorage.setItem(USERS_LIST_KEY, JSON.stringify(usersList));

        return { success: true, error: null };
    }
};

/**
 * 로그아웃
 * @param {{ expired?: boolean }} opts expired: 세션 만료로 인한 자동 로그아웃이면 true → 자격증명 복원 키는 유지
 */
export const logoutUser = async ({ expired = false } = {}) => {
    // 1. 로컬 저장소를 먼저 비워 UI가 즉시 반응하게 함
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem(MOCA_SESSION_TOKEN_KEY);

    // 직접 로그아웃하면 복원 키도 삭제 (남겨두면 새 폰·재설치 때 이 계정으로 자동 로그인됨). 순환 import 방지로 동적 import
    if (!expired) import('./restoreCredentialService').then((m) => m.clearRestoreKey()).catch(() => {});

    // 2. Supabase 세션 종료 (await으로 완전히 종료 후 반환)
    try {
        if (isSupabaseEnabled()) {
            await supabase.auth.signOut();
        }
    } catch (error) {
        console.error('[userService] SignOut Error:', error);
    }
};


/**
 * 회원 탈퇴 (본인 확인 RPC로 users 행 삭제 후 로그아웃)
 */
export const deleteMyAccount = async () => {
    const user = getUser();
    if (!user?.id || !isSupabaseEnabled()) return { error: { message: '로그인 정보가 없습니다.' } };
    const { data, error } = await supabase.rpc('delete_my_account', {
        p_nickname: user.nickname || '',
        p_hash: user.password_hash || '',
        p_id: user.id,
    });
    if (error || !data) {
        console.error('[userService] delete_my_account error:', error);
        return { error: { message: '탈퇴 처리에 실패했습니다. 다시 로그인한 뒤 시도해 주세요.' } };
    }
    await logoutUser();
    return { error: null };
};

/**
 * 회원 등급 조회
 */
export const getUserGrade = () => {
    const user = getUser();
    let grade = user?.grade || 'SILVER';
    if (grade === 'BASIC') grade = 'SILVER';
    return grade;
};

/**
 * 회원 등급 업데이트
 */
export const updateGrade = (grade) => {
    const user = getUser();
    if (!user) return null;
    return saveUser({ ...user, grade });
};

/**
 * DB에서 최신 회원 정보(등급 포함)를 동기화하여 로컬스토리지에 반영
 */
export const syncUserGrade = async () => {
    if (!isSupabaseEnabled()) return;
    const user = getUser();
    if (!user || (!user.id && !user.nickname)) return;

    try {
        // [개선] 닉네임으로 모든 레코드를 가져와서 가장 '높은 등급'을 가진 정보를 우선함
        const { data: dbRows, error: fetchError } = await getMyUsers(user.nickname, user.password_hash);

        if (fetchError) {
            console.error('[syncUserGrade] DB Fetch Error:', fetchError);
            return;
        }

        // ── [핵심] 가장 '좋은' 계정 선택 (어드민 설정 우선) ──
        let data = null;
        const gradePriority = { VIP: 4, IMODEL: 3, GOLD: 2, SILVER: 1, BASIC: 1 };

        if (dbRows && dbRows.length > 0) {
            dbRows.forEach(u => {
                if (!data) {
                    data = u;
                } else {
                    const bestPrio = gradePriority[data.grade] || 0;
                    const currentPrio = gradePriority[u.grade] || 0;
                    if (currentPrio > bestPrio) {
                        data = u; // 어드민에서 설정한 더 높은 등급 발견
                    }
                }
            });
        }

        if (data) {
            let currentGrade = data.grade === 'BASIC' ? 'SILVER' : (data.grade || 'SILVER');

            // 골드 강등 체크 로직
            if (currentGrade === 'GOLD' && data.grade_expires_at) {
                const now = new Date();
                const expiresAt = new Date(data.grade_expires_at);
                if (now > expiresAt) {
                    console.log(`[syncUserGrade] Grade Expired (${data.grade_expires_at}). Downgrading to SILVER.`);
                    const { error: updateError } = await supabase.rpc('expire_user_grade', { p_id: data.id });
                    if (!updateError) {
                        currentGrade = 'SILVER';
                        // 아임모델 공화국에 실시간 등급 강등 반영
                        if (data.master_user_id) {
                            updateGradeInCore({ masterUserId: data.master_user_id, grade: 'SILVER' });
                        }
                    }
                }
            }

            // 로컬 데이터 동기화 (등급 차이, ID 불일치, 또는 프로필 데이터 불일치 시)
            const shouldSync = user.grade !== currentGrade ||
                user.id !== data.id ||
                user.grade_expires_at !== data.grade_expires_at ||
                user.portfolio_link !== data.portfolio_link ||
                user.instagram_id !== data.instagram_id ||
                user.shoe_size !== data.shoe_size ||
                user.career_ad !== data.career_ad ||
                user.career_other !== data.career_other ||
                user.age !== data.age ||
                user.height !== data.height ||
                user.weight !== data.weight ||
                user.terms_consent !== data.terms_consent ||
                user.marketing_consent !== data.marketing_consent ||
                user.gender !== data.gender;

            if (shouldSync) {
                console.log(`[syncUserGrade] Syncing: ${user.grade} -> ${currentGrade}, ID: ${user.id} -> ${data.id}`);
                saveUser({
                    ...user,
                    id: data.id, // 핵심: DB의 최신 ID로 로컬 세션 교정
                    grade: currentGrade,
                    grade_expires_at: data.grade_expires_at,
                    // 이름, 연락처 등 기본 정보도 DB 기준으로 최신화
                    name: data.name || user.name,
                    phone: data.phone || user.phone,
                    address: data.address || user.address,
                    address_detail: data.address_detail || user.address_detail,
                    portfolio_link: data.portfolio_link || user.portfolio_link,
                    instagram_id: data.instagram_id || user.instagram_id,
                    shoe_size: data.shoe_size || user.shoe_size,
                    career_ad: data.career_ad || user.career_ad,
                    career_other: data.career_other || user.career_other,
                    age: data.age || user.age,
                    height: data.height || user.height,
                    weight: data.weight || user.weight,
                    terms_consent: data.terms_consent ?? user.terms_consent,
                    marketing_consent: data.marketing_consent ?? user.marketing_consent,
                    email: data.email || user.email,
                    gender: data.gender || user.gender || null
                });
            } else {
                console.log('[syncUserGrade] Already in sync, no update needed.');
            }
        } else {
            console.warn('[syncUserGrade] No matching user found in DB for nickname:', user.nickname);
        }
    } catch (e) {
        console.error('[syncUserGrade] Fatal Sync Error:', e);
    }
};

/**
 * 등급별 한글 라벨 / 컬러
 */
export const GRADE_INFO = {
    SILVER: { label: '루키모델', color: '#C0C0C0', bg: 'bg-slate-400/20', text: 'text-slate-600' },
    GOLD: { label: '열정모델', color: '#F59E0B', bg: 'bg-yellow-500/20', text: 'text-amber-700' },
    IMODEL: { label: '아임모델', color: '#EC4899', bg: 'bg-pink-500/20', text: 'text-pink-600' },
    VIP: { label: '전속모델', color: '#8B5CF6', bg: 'bg-purple-500/20', text: 'text-purple-700' },
};

/**
 * 등급별 이모티콘 (이름 앞에 표시)
 * SILVER: 🤍 / GOLD: 👑 / IMODEL: 🌸 / VIP: 💎
 */
export const GRADE_EMOJI = {
    SILVER: '🤍',
    GOLD: '👑',
    IMODEL: '🌸',
    VIP: '💎',
};

/**
 * 프로필 사진을 Supabase Storage에 업로드하고 공개 URL 반환
 * @param {File} file
 * @param {string} userNickname
 * @returns {Promise<{url: string|null, error: string|null}>}
 */
export const uploadProfilePhoto = async (file, userNickname) => {
    if (!isSupabaseEnabled()) return { url: null, error: 'Supabase 미설정' };
    file = await shrinkImage(file);
    const ext = file.name.split('.').pop();
    const path = `profiles/${userNickname}_${Date.now()}.${ext}`;
    const { error } = await supabase.storage
        .from('profile-photos')
        .upload(path, file, { upsert: true, contentType: file.type });
    if (error) return { url: null, error: error.message };
    const { data } = supabase.storage.from('profile-photos').getPublicUrl(path);
    return { url: data.publicUrl, error: null };
};

/**
 * 스마트 프로필 저장 (포트폴리오 링크, 스펙, 사진 등)
 * localStorage에 즉시 반영 + Supabase 업데이트 시도 (스키마 없어도 무중단)
 * @param {string|undefined} userId
 * @param {Object} profileData - { height, weight, age, portfolio_link, reply_email, photo_base64, photo_url }
 */
export const updateSmartProfile = async (userId, profileData) => {
    // 1. localStorage 즉시 반영 (항상 성공)
    const currentUser = getUser();
    if (currentUser) {
        const updatedUser = { ...currentUser, ...profileData };
        localStorage.setItem(USER_KEY, JSON.stringify(updatedUser));

        const usersListRaw = localStorage.getItem(USERS_LIST_KEY);
        let usersList = [];
        try { usersList = JSON.parse(usersListRaw) || []; } catch (e) { }
        const idx = usersList.findIndex(u => u.nickname === currentUser.nickname);
        if (idx >= 0) {
            usersList[idx] = { ...usersList[idx], ...profileData };
        } else {
            usersList.push(updatedUser);
        }
        localStorage.setItem(USERS_LIST_KEY, JSON.stringify(usersList));
    }

    // 2. Supabase 업데이트 (photo_base64 제외 - DB 용량 이슈, 로컬스토리지 유지)
    if (isSupabaseEnabled()) {
        let targetId = userId;

        // userId가 없거나 UUID 형식이 아닐 때 nickname으로 ID 조회
        if (!targetId || (typeof targetId === 'string' && targetId.length < 20)) {
            const lookupNickname = currentUser?.nickname || targetId;
            if (lookupNickname) {
                const { data: dbRows } = await supabase
                    .from('users')
                    .select('id')
                    .eq('nickname', lookupNickname)
                    .order('created_at', { ascending: false })
                    .limit(1);
                if (dbRows && dbRows.length > 0) {
                    targetId = dbRows[0].id;
                    console.log('[updateSmartProfile] Resolved ID by nickname:', lookupNickname, '->', targetId);
                }
            }
        }

        if (targetId && typeof targetId === 'string' && targetId.length > 20) {
            const { photo_base64, ...rest } = profileData;
            const supabaseFields = stripProtectedUserFields(rest);
            const { error } = await supabase
                .from('users')
                .update(supabaseFields)
                .eq('id', targetId);
            if (error) {
                console.warn('[updateSmartProfile] Supabase 업데이트 실패 (마이그레이션 확인):', error.message);
            } else {
                console.log('[updateSmartProfile] Supabase 업데이트 성공:', Object.keys(supabaseFields));
            }
        } else {
            console.warn('[updateSmartProfile] No valid UUID found, skipping Supabase update');
        }
    }

    return { success: true };
};

/**
 * 회원 정보 업데이트 (비밀번호, 이름, 연락처, 주소 등)
 * @param {string} userId - 유저 ID (Supabase row id)
 * @param {Object} updateData - 업데이트 할 필드들 { name, phone, address, password }
 */
export const updateUserProfile = async (userId, updateData) => {
    const patches = { ...updateData };
    let newPasswordHash = null;
    if (patches.password) {
        newPasswordHash = simpleHash(patches.password);
        delete patches.password;
    }
    delete patches.password_hash; // 해시 직접 수정은 막혀 있어 아래 set_password RPC로만 변경
    stripProtectedUserFields(patches);
    // 연락처 열은 직접 수정이 막혀 있어 update_my_contact RPC로 따로 보낸다
    const contactPatch = {};
    CONTACT_COLS.forEach((k) => { if (k in patches) { contactPatch[k] = patches[k]; delete patches[k]; } });

    let targetId = userId;
    const currentUser = getUser();

    // userId가 없거나 UUID 형식이 아닐 때(nickname인 경우) nickname으로 Supabase에서 ID 찾기 시도
    // ※ .maybeSingle() 대신 limit(1) + 배열 인덱스 사용 → 중복 레코드 있어도 에러 없음
    if (isSupabaseEnabled() && (!targetId || targetId === currentUser?.nickname)) {
        const lookupNickname = currentUser?.nickname || userId;
        const { data: dbRows } = await supabase
            .from('users')
            .select('id')
            .eq('nickname', lookupNickname)
            .order('created_at', { ascending: false })
            .limit(1);

        if (dbRows && dbRows.length > 0) {
            targetId = dbRows[0].id;
            console.log('[updateUserProfile] Resolved ID by nickname:', lookupNickname, '->', targetId);
        } else {
            console.warn('[updateUserProfile] No DB record found for nickname:', lookupNickname);
        }
    }

    if (isSupabaseEnabled() && targetId && targetId.length > 20) { // UUID check
        console.log('[updateUserProfile] Updating DB record with ID:', targetId);
        // 연락처 수정(비밀번호도 같이 바꾸는 경우 현재 해시로 본인 확인해야 하므로 비밀번호 변경보다 먼저)
        if (Object.keys(contactPatch).length) {
            const { error: contactErr } = await supabase.rpc('update_my_contact', {
                p_nickname: currentUser?.nickname || '',
                p_hash: currentUser?.password_hash || '',
                p_id: targetId,
                p_patch: contactPatch,
            });
            if (contactErr) {
                console.error('[updateUserProfile] update_my_contact error:', contactErr);
                return { error: { message: '연락처를 수정할 수 없습니다. 다시 로그인한 뒤 시도해 주세요.' } };
            }
        }

        // 비밀번호 변경은 현재 세션의 닉네임+해시로 본인 확인하는 RPC로 처리
        if (newPasswordHash) {
            const { data: changed, error: pwError } = await supabase.rpc('set_password', {
                p_nickname: currentUser?.nickname || null,
                p_current_hash: currentUser?.password_hash || null,
                p_new_hash: newPasswordHash,
            });
            if (pwError || !changed) {
                return { error: { message: '비밀번호를 변경할 수 없습니다. 다시 로그인한 뒤 시도해 주세요.' } };
            }
        }

        // 비밀번호만 바꾸는 경우 patches가 비어 update가 불가하므로 조회로 대체
        const base = supabase.from('users');
        const { data: row, error } = await (Object.keys(patches).length ? base.update(patches) : base.select(USER_COLS_SAFE))
            .eq('id', targetId)
            .select(USER_COLS_SAFE)
            .single();

        if (error) {
            console.error('[updateUserProfile] Supabase Error:', error);
            // 만약 인증 오류(RLS)라면 더 구체적인 메시지 제공
            if (error.code === 'PGRST116') {
                return { error: { message: '정보를 수정할 권한이 없거나 해당 레코드를 찾을 수 없습니다.' } };
            }
            return { error: { message: `정부 수정 중 오류가 발생했습니다: ${error.message || '알 수 없는 에러'}` } };
        }

        const data = { ...row, ...contactPatch }; // 방금 저장한 연락처 값을 세션에 반영
        if (newPasswordHash) data.password_hash = newPasswordHash;

        // 업데이트 된 정보 로컬스토리지 최신화
        if (currentUser && (currentUser.id === targetId || currentUser.nickname === data.nickname)) {
            console.log('[updateUserProfile] Refreshing localStorage session');
            const updatedMeta = { ...currentUser, ...data };
            localStorage.setItem(USER_KEY, JSON.stringify(updatedMeta));

            // 가입자 목록도 업데이트
            const usersListRaw = localStorage.getItem(USERS_LIST_KEY);
            let usersList = [];
            try { usersList = JSON.parse(usersListRaw) || []; } catch (e) { }
            const index = usersList.findIndex(u => u.nickname === updatedMeta.nickname);
            if (index >= 0) {
                usersList[index] = { ...usersList[index], ...updatedMeta };
                localStorage.setItem(USERS_LIST_KEY, JSON.stringify(usersList));
            }
        }

        return { user: data, error: null };
    } else {
        // 로컬스토리지 fallback (ID가 아예 없거나 Supabase 비활성 시)
        console.warn('[updateUserProfile] Falling back to localStorage update. ID:', targetId);
        if (currentUser) {
            const updatedMeta = { ...currentUser, ...patches };
            localStorage.setItem(USER_KEY, JSON.stringify(updatedMeta));
            return { user: updatedMeta, error: null };
        }
        return { error: { message: '로그인 정보가 유효하지 않습니다.' } };
    }
};

/**
 * 아이디(닉네임) 찾기: 이름 + 연락처로 닉네임 조회
 * @param {string} name - 가입 시 입력한 실명
 * @param {string} phone - 가입 시 입력한 연락처
 * @returns {Promise<{nickname: string|null, error: object|null}>}
 */
export const findNicknameByNameAndPhone = async (name, phone) => {
    if (isSupabaseEnabled()) {
        const { data: nickname, error } = await supabase.rpc('find_nickname', { p_name: name, p_phone: phone });

        if (error || !nickname) {
            return { nickname: null, error: { message: '일치하는 회원 정보를 찾을 수 없습니다.\n입력하신 이름과 연락처를 다시 확인해 주세요.' } };
        }
        return { nickname, error: null };
    } else {
        // localStorage fallback
        const usersListRaw = localStorage.getItem(USERS_LIST_KEY);
        let usersList = [];
        try { usersList = JSON.parse(usersListRaw || '[]'); } catch (e) { }
        const user = usersList.find(u => u.name === name && u.phone === phone);
        if (!user) {
            return { nickname: null, error: { message: '일치하는 회원 정보를 찾을 수 없습니다.\n입력하신 이름과 연락처를 다시 확인해 주세요.' } };
        }
        return { nickname: user.nickname, error: null };
    }
};

/**
 * 닉네임 마스킹 유틸리티 (개인정보 보호)
 * 예: '핸썸언니' → '핸썸*니', '모델A' → '모*A'
 * @param {string} nickname
 * @returns {string}
 */
export const maskNickname = (nickname) => {
    if (!nickname) return '*';
    if (nickname.length === 1) return '*';
    if (nickname.length === 2) return nickname[0] + '*';
    const mid = Math.floor(nickname.length / 2);
    return nickname.slice(0, mid) + '*'.repeat(nickname.length - mid - 1) + nickname.slice(-1);
};


/**
 * MOCA users 테이블의 master_user_id 필드 업데이트
 * @param {string} userId - MOCA DB의 users.id (UUID)
 * @param {string} masterUserId - im-core-auth에서 발급된 master_user_id
 * @returns {Promise<void>}
 */
export const updateMasterUserIdInSupabase = async (userId, masterUserId) => {
    if (!isSupabaseEnabled() || !userId || !masterUserId) return;
    try {
        const { error } = await supabase.rpc('set_master_user_id', { p_id: userId, p_master: masterUserId });
        if (error) {
            console.warn('[updateMasterUserIdInSupabase] 업데이트 실패:', error.message);
        } else {
            console.log('[updateMasterUserIdInSupabase] master_user_id 저장 완료:', masterUserId);
        }
    } catch (err) {
        console.error('[updateMasterUserIdInSupabase] 예외 발생:', err);
    }
};

/**
 * 닉네임 중복 확인
 * @param {string} nickname
 * @returns {Promise<{available: boolean, error: object|null}>}
 */
export const checkNicknameDuplicate = async (nickname) => {
    if (!nickname) return { available: false, error: { message: '아이디를 입력해 주세요.' } };

    if (isSupabaseEnabled()) {
        const { data, error } = await supabase
            .from('users')
            .select('nickname')
            .eq('nickname', nickname)
            .maybeSingle();

        if (error) return { available: false, error };
        return { available: !data, error: null };
    } else {
        const usersListRaw = localStorage.getItem(USERS_LIST_KEY);
        let usersList = [];
        try { usersList = JSON.parse(usersListRaw || '[]'); } catch (e) { }
        const exists = usersList.some(u => u.nickname === nickname);
        return { available: !exists, error: null };
    }
};
