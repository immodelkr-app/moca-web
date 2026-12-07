// /api/restore-key 자체 점검: 소프트웨어 인증기로 등록 → 로그인 전 과정을 돌린다. 실행: node tests/restore-key.test.mjs
import crypto from 'crypto';
import assert from 'assert';
import { encodeCBOR } from '@levischuck/tiny-cbor';

process.env.MOCA_SESSION_SECRET = 'test-session-secret';
process.env.RESTORE_RPC_SECRET = 'test-rpc-secret';
process.env.VITE_SUPABASE_URL = 'https://db.test';
process.env.VITE_SUPABASE_ANON_KEY = 'anon';

const { sign } = await import('../api/_mocaToken.js');
const { default: handler } = await import('../api/restore-key.js');

// ── 가짜 DB ──
const creds = new Map();
const USER = { id: '11111111-1111-1111-1111-111111111111', nickname: 'tester', phone: '01012345678', password_hash: 'h', user_type: 'model' };
globalThis.fetch = async (url, init) => {
    const fn = url.split('/rpc/')[1];
    const a = JSON.parse(init.body);
    assert.equal(a.p_secret, 'test-rpc-secret');
    const ok = (b) => ({ ok: true, json: async () => b });
    if (fn === 'restore_cred_save') { creds.set(a.p_credential_id, { r_user_id: a.p_user_id, r_public_key: a.p_public_key, r_counter: a.p_counter }); return ok(true); }
    if (fn === 'restore_cred_get') { const c = creds.get(a.p_credential_id); return ok(c ? [c] : []); }
    if (fn === 'restore_cred_login') { const c = creds.get(a.p_credential_id); return ok(c ? USER : null); }
    throw new Error('unexpected ' + fn);
};
const call = async (body) => {
    let status, json;
    await handler({ method: 'POST', body }, { status(s) { status = s; return this; }, json(j) { json = j; return this; } });
    return { status, json };
};

// ── 소프트웨어 인증기 ──
const ORIGIN = `android:apk-key-hash:${Buffer.from('4016A9A849EA7502D8CDBC546496EAB44B7D2EC96B910D0C33CB4DD89C020514', 'hex').toString('base64url')}`;
const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
const jwk = publicKey.export({ format: 'jwk' });
const credId = crypto.randomBytes(16);
const rpHash = crypto.createHash('sha256').update('immoca.kr').digest();
const b64u = (b) => Buffer.from(b).toString('base64url');
const cose = encodeCBOR(new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]));
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };

const register = async (origin = ORIGIN, sessionUid = USER.id) => {
    const sessionToken = sign({ uid: sessionUid, nickname: 'tester', exp: Date.now() + 60e3 }, 'test-session-secret');
    const opt = await call({ action: 'reg-options', sessionToken });
    assert.equal(opt.status, 200);
    const clientData = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge: opt.json.challenge, origin }));
    const authData = Buffer.concat([rpHash, Buffer.from([0x45]), u32(0), Buffer.alloc(16), Buffer.from([0, credId.length]), credId, Buffer.from(cose)]);
    const att = encodeCBOR(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', new Uint8Array(authData)]]));
    return call({ action: 'register', response: {
        id: b64u(credId), rawId: b64u(credId), type: 'public-key', clientExtensionResults: {},
        response: { clientDataJSON: b64u(clientData), attestationObject: b64u(att), transports: [] },
    } });
};
const login = async (mutate = (x) => x) => {
    const opt = await call({ action: 'auth-options' });
    const clientData = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: mutate(opt.json.challenge), origin: ORIGIN }));
    const authData = Buffer.concat([rpHash, Buffer.from([0x05]), u32(0)]);
    const sig = crypto.sign('sha256', Buffer.concat([authData, crypto.createHash('sha256').update(clientData).digest()]), privateKey);
    return call({ action: 'login', response: {
        id: b64u(credId), rawId: b64u(credId), type: 'public-key', clientExtensionResults: {},
        response: { clientDataJSON: b64u(clientData), authenticatorData: b64u(authData), signature: b64u(sig), userHandle: b64u(USER.id) },
    } });
};

// 1) 세션 없이 등록 옵션 요청 → 거부
assert.equal((await call({ action: 'reg-options', sessionToken: 'bad' })).status, 401);
// 2) 다른 앱(서명 인증서가 다른 origin)에서 만든 키 → 거부
assert.notEqual((await register('android:apk-key-hash:AAAA')).status, 200);
// 3) 정상 등록
const reg = await register();
assert.equal(reg.status, 200, JSON.stringify(reg.json));
assert.equal(creds.get(b64u(credId)).r_user_id, USER.id);
// 4) 정상 로그인 → 회원 + 세션 토큰
const ok = await login();
assert.equal(ok.status, 200, JSON.stringify(ok.json));
assert.equal(ok.json.user.id, USER.id);
assert.ok(ok.json.sessionToken);
// 5) 등록용 챌린지를 로그인에 재사용 → 거부 (용도 혼용 방지)
const regChallenge = (await call({ action: 'reg-options', sessionToken: sign({ uid: USER.id, exp: Date.now() + 60e3 }, 'test-session-secret') })).json.challenge;
assert.notEqual((await login(() => regChallenge)).status, 200);
// 6) 서버가 발급하지 않은 챌린지 → 거부
assert.notEqual((await login(() => b64u('forged'))).status, 200);

console.log('restore-key self-check: all 6 cases passed');
