// Google Play 자격증명 복원(Restore Credentials) 서버.
// 앱이 로그인 후 만든 "복원 키"(WebAuthn 공개키)를 등록해 두고, 새 폰에서 그 키로 서명한 응답을 검증해 자동 로그인시킨다.
// action: reg-options(세션 토큰 필요) → register → (새 폰) auth-options → login
// 환경변수: MOCA_SESSION_SECRET(챌린지·세션 서명), RESTORE_RPC_SECRET(DB app_secrets 'restore_rpc'와 같은 값)
import { verifyRegistrationResponse, verifyAuthenticationResponse } from '@simplewebauthn/server';
import { sign, verify, issueSession } from './_mocaToken.js';

const RP_ID = 'immoca.kr';
// 앱 서명 인증서 SHA-256 (Play 앱서명키, 업로드키). 앱에서 온 요청의 origin은 android:apk-key-hash:<이 값의 base64url>
const CERT_SHA256 = [
    '40:16:A9:A8:49:EA:75:02:D8:CD:BC:54:64:96:EA:B4:4B:7D:2E:C9:6B:91:0D:0C:33:CB:4D:D8:9C:02:05:14',
    '58:6C:9A:C7:59:75:1C:67:DC:58:98:16:2E:22:D3:90:94:29:3A:CC:53:31:64:97:79:DC:E2:15:78:0D:3C:62',
];
const ORIGINS = CERT_SHA256.map((h) => `android:apk-key-hash:${Buffer.from(h.replace(/:/g, ''), 'hex').toString('base64url')}`);
const CHALLENGE_MS = 5 * 60e3;

// 챌린지 = 서버 서명 토큰(목적·회원·만료). DB 저장 없이 위조·용도 혼용을 막는다.
const makeChallenge = (payload, secret) =>
    Buffer.from(sign({ ...payload, n: Math.random().toString(36).slice(2), exp: Date.now() + CHALLENGE_MS }, secret)).toString('base64url');
const readChallenge = (challenge, purpose, secret) => {
    try {
        const p = verify(Buffer.from(challenge, 'base64url').toString('utf8'), secret);
        return p?.p === purpose ? p : null;
    } catch { return null; }
};

const rpc = async (fn, args) => {
    const url = process.env.VITE_SUPABASE_URL, key = process.env.VITE_SUPABASE_ANON_KEY;
    const r = await fetch(`${url}/rest/v1/rpc/${fn}`, {
        method: 'POST',
        headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_secret: process.env.RESTORE_RPC_SECRET, ...args }),
    });
    const body = await r.json().catch(() => null);
    if (!r.ok) throw new Error(body?.message || `rpc ${fn} 실패(${r.status})`);
    return body;
};

export default async function handler(req, res) {
    if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
    const secret = process.env.MOCA_SESSION_SECRET;
    if (!secret || !process.env.RESTORE_RPC_SECRET) return res.status(500).json({ error: '서버 설정이 없습니다.' });
    const { action, sessionToken, response } = req.body || {};

    try {
        if (action === 'reg-options') {
            const s = verify(sessionToken, secret);
            if (!s?.uid) return res.status(401).json({ error: '로그인이 필요합니다.' });
            return res.status(200).json({
                challenge: makeChallenge({ p: 'reg', uid: s.uid }, secret),
                rp: { id: RP_ID, name: '모카' },
                user: { id: Buffer.from(s.uid).toString('base64url'), name: s.nickname || s.uid, displayName: s.nickname || '모카 회원' },
                pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
                timeout: 60000,
                attestation: 'none',
                excludeCredentials: [],
                authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
            });
        }

        if (action === 'register') {
            let uid = null;
            const v = await verifyRegistrationResponse({
                response,
                expectedChallenge: (c) => { uid = readChallenge(c, 'reg', secret)?.uid || null; return !!uid; },
                expectedOrigin: ORIGINS,
                expectedRPID: RP_ID,
                requireUserVerification: false, // 복원 키는 사용자 조작 없이 만들어진다
            });
            if (!v.verified || !uid) return res.status(400).json({ error: '복원 키 검증 실패' });
            const { id, publicKey, counter } = v.registrationInfo.credential;
            const ok = await rpc('restore_cred_save', {
                p_user_id: uid, p_credential_id: id, p_public_key: Buffer.from(publicKey).toString('base64url'), p_counter: counter,
            });
            return res.status(ok ? 200 : 400).json({ ok: !!ok });
        }

        if (action === 'auth-options') {
            return res.status(200).json({
                challenge: makeChallenge({ p: 'auth' }, secret),
                rpId: RP_ID,
                timeout: 60000,
                userVerification: 'preferred',
                allowCredentials: [],
            });
        }

        if (action === 'login') {
            const [cred] = (await rpc('restore_cred_get', { p_credential_id: response?.id || '' })) || [];
            if (!cred) return res.status(404).json({ error: '등록되지 않은 복원 키' });
            const v = await verifyAuthenticationResponse({
                response,
                expectedChallenge: (c) => !!readChallenge(c, 'auth', secret),
                expectedOrigin: ORIGINS,
                expectedRPID: RP_ID,
                credential: { id: response.id, publicKey: new Uint8Array(Buffer.from(cred.r_public_key, 'base64url')), counter: Number(cred.r_counter) },
                requireUserVerification: false,
            });
            if (!v.verified) return res.status(401).json({ error: '복원 키 검증 실패' });
            const user = await rpc('restore_cred_login', { p_credential_id: response.id, p_counter: v.authenticationInfo.newCounter });
            if (!user) return res.status(404).json({ error: '회원 정보를 찾을 수 없습니다.' });
            // 비번 해시는 일반 로그인 세션과 똑같이 기기에 저장돼 본인 확인 RPC에 쓰인다 (복원 키 소유 = 로그인 증명)
            return res.status(200).json({ user, sessionToken: issueSession(user, secret) });
        }

        return res.status(400).json({ error: '알 수 없는 요청' });
    } catch (e) {
        return res.status(500).json({ error: String(e.message || e) });
    }
}
