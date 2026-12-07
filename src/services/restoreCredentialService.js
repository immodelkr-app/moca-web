/**
 * Google Play 자격증명 복원(Restore Credentials) — 새 폰에서 앱을 처음 열면 자동 로그인.
 * - 로그인 상태: 기기에 복원 키를 한 번 만들어 서버에 등록 (구글 백업으로 새 폰에 옮겨짐)
 * - 로그아웃 상태로 앱 시작: 복원 키가 있으면 서버가 검증 후 로그인 정보를 돌려줌
 * - 로그아웃: 복원 키 삭제 (logoutUser에서 호출)
 * 새 앱 버전(플러그인 포함)에서만 동작하고, 웹/구버전 앱에서는 아무것도 하지 않는다.
 */
import { Capacitor, registerPlugin } from '@capacitor/core';
import { getUser, saveUser, MOCA_SESSION_TOKEN_KEY } from './userService';

const RestoreCredential = registerPlugin('RestoreCredential');
const DONE_KEY = 'restore_key_uid'; // 이 기기에서 복원 키를 등록한 회원 id

const available = () => Capacitor.isPluginAvailable('RestoreCredential');

const api = async (body) => {
    const r = await fetch('/api/restore-key', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new Error(j?.error || `restore-key ${r.status}`);
    return j;
};

/** 로그인된 회원의 복원 키를 (아직 없으면) 만들어 등록. 실패해도 앱 사용에는 영향 없음 */
export const ensureRestoreKey = async () => {
    if (!available()) return;
    const user = getUser();
    const sessionToken = localStorage.getItem(MOCA_SESSION_TOKEN_KEY);
    if (!user?.id || !sessionToken || localStorage.getItem(DONE_KEY) === user.id) return;
    try {
        const options = await api({ action: 'reg-options', sessionToken });
        const { responseJson } = await RestoreCredential.create({ requestJson: JSON.stringify(options) });
        await api({ action: 'register', response: JSON.parse(responseJson) });
        localStorage.setItem(DONE_KEY, user.id);
    } catch (e) {
        console.warn('[restore] 복원 키 등록 실패 (비중단):', e.message);
    }
};

/**
 * 로그아웃 상태로 앱을 열었을 때 복원 키로 자동 로그인. 성공하면 회원 정보, 아니면 null.
 * 이 기기에 등록 기록(DONE_KEY)이 있으면 시도하지 않는다: 같은 폰에서 세션이 만료된 경우까지
 * 자동 로그인되면 1시간 세션 만료 정책이 무력화되기 때문. 새 폰·재설치는 기록이 없으므로 복원된다.
 */
export const tryRestoreLogin = async () => {
    if (!available() || getUser() || localStorage.getItem(DONE_KEY)) return null;
    try {
        const options = await api({ action: 'auth-options' });
        const { responseJson } = await RestoreCredential.get({ requestJson: JSON.stringify(options) });
        if (!responseJson) return null; // 복원 키 없음
        const { user, sessionToken } = await api({ action: 'login', response: JSON.parse(responseJson) });
        saveUser(user);
        localStorage.setItem(MOCA_SESSION_TOKEN_KEY, sessionToken);
        localStorage.setItem(DONE_KEY, user.id);
        return user;
    } catch (e) {
        console.warn('[restore] 자동 로그인 실패:', e.message);
        return null;
    }
};

/** 로그아웃 시 복원 키 삭제 (안 지우면 다음에 앱을 열 때 다시 자동 로그인됨) */
export const clearRestoreKey = async () => {
    localStorage.removeItem(DONE_KEY);
    if (!available()) return;
    try { await RestoreCredential.clear(); } catch (e) { console.warn('[restore] 복원 키 삭제 실패:', e.message); }
};
