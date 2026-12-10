import { serve } from "https://deno.land/std@0.224.0/http/server.ts"

const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

// 🔐 쏠라피 키 — Supabase Edge Function Secrets에서 로드 (절대 하드코딩 금지)
// Supabase 대시보드 > Edge Functions > aligo-send > Secrets 에 아래 키 등록 필요:
//   SOLAPI_API_KEY, SOLAPI_SECRET_KEY, SOLAPI_PF_ID (발신번호는 아래 상수로 고정)
const SOLAPI_API_KEY    = Deno.env.get("SOLAPI_API_KEY") ?? "";
const SOLAPI_SECRET_KEY = Deno.env.get("SOLAPI_SECRET_KEY") ?? "";
const PF_ID             = Deno.env.get("SOLAPI_PF_ID") ?? ""; // 카톡 채널 PF ID
const SOLAPI_SENDER     = "01055439674"; // 인증된 발신번호 (고정)

// 🛡️ 발송 남용 방지: 이 함수는 anon 키로 누구나 호출할 수 있으므로
//  - 관리자 알림(admin_notify)은 수신자를 서버가 관리자 번호로 고정하고 길이·시간당 횟수를 제한하며,
//  - 그 밖의 모든 발송(문자/알림톡/친구톡)은 관리자 키(adminKey)를 서버에서 확인한 뒤에만 보낸다.
// shortcut: 관리자 키가 클라이언트 번들(VITE_ADMIN_PASSWORD)에 들어 있어 비밀이 아님, 진짜 관리자 로그인(서버 세션)으로 교체할 때까지의 임시 방어.
const ADMIN_NOTIFY_PHONE = "01055439674";
const LEGACY_ADMIN_PHONE = "01090424521"; // 구버전 앱이 sms로 보내던 관리자 번호 — 받아서 새 번호로 보낸다
const ADMIN_NOTIFY_MAX_LEN = 300;
const ADMIN_NOTIFY_MAX_PER_HOUR = 60;
const WELCOME_TEMPLATE_ID = "KA01TP261209031001437CFINDlkl1QR"; // 회원가입 완료 안내 (2026-12 승인)
const WELCOME_PF_ID = "KA01PF260309085923456gdN56tP4xVG";
const SUPABASE_URL =Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY  = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const dbCall = (path: string, init: RequestInit = {}) =>
    fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
        ...init,
        headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
    });

async function isAdminKey(key: unknown): Promise<boolean> {
    if (typeof key !== 'string' || !key) return false;
    const r = await dbCall('rpc/admin_key_ok', { method: 'POST', body: JSON.stringify({ p_key: key }) });
    return r.ok && (await r.json()) === true;
}

// 최근 1시간 관리자 알림 발송 수가 한도 안이면 기록하고 true
async function takeAdminNotifySlot(): Promise<boolean> {
    const since = new Date(Date.now() - 3600_000).toISOString();
    const r = await dbCall(`sms_notify_log?select=id&created_at=gte.${since}`);
    if (!r.ok || (await r.json()).length >= ADMIN_NOTIFY_MAX_PER_HOUR) return false;
    await dbCall('sms_notify_log', { method: 'POST', body: JSON.stringify({}) });
    return true;
}

const denied = (error: string) =>
    new Response(JSON.stringify({ success: false, error }), { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

// 쏠라피 인증 헤더 생성기 (Web Crypto API 사용)
async function getSolapiAuth() {
    const date = new Date().toISOString();
    const salt = crypto.randomUUID().replace(/-/g, '');
    const data = date + salt;

    const encoder = new TextEncoder();
    const keyData = encoder.encode(SOLAPI_SECRET_KEY);
    
    const cryptoKey = await crypto.subtle.importKey(
        "raw",
        keyData,
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"]
    );

    const signatureBuf = await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(data));
    const signatureArray = Array.from(new Uint8Array(signatureBuf));
    const signatureHex = signatureArray.map(b => b.toString(16).padStart(2, '0')).join('');

    return `HMAC-SHA256 apiKey=${SOLAPI_API_KEY}, date=${date}, salt=${salt}, signature=${signatureHex}`;
}

// 🌐 네트워크 오류 발생 시 재시도 로직
async function fetchWithRetry(url: string, options: RequestInit, maxRetries = 3): Promise<Response> {
    let lastError: any = null;
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
            const response = await fetch(url, options);
            return response;
        } catch (error: any) {
            lastError = error;
            console.warn(`[aligo-send] Fetch attempt ${attempt} failed:`, error.message || error);
            
            if (attempt === maxRetries) {
                break;
            }
            // 500ms, 1000ms 간격으로 지수 백오프 대기
            await new Promise(resolve => setTimeout(resolve, attempt * 500));
        }
    }
    throw lastError || new Error(`Fetch failed after ${maxRetries} attempts`);
}

// 📤 쏠라피 다건 발송 (send-many/detail: 건별 접수 실패 목록을 함께 반환)
// 일부만 실패해도 HTTP 200이므로 failedMessageList로 실제 성공/실패 건수를 계산한다.
async function sendMany(messages: any[], label: string): Promise<Response> {
    const response = await fetchWithRetry('https://api.solapi.com/messages/v4/send-many/detail', {
        method: 'POST',
        headers: {
            'Authorization': await getSolapiAuth(),
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({ messages })
    });
    const responseData = await response.json();

    if (!response.ok || responseData.errorCode) {
        throw new Error(responseData.errorMessage || JSON.stringify(responseData));
    }

    const failed: any[] = responseData.failedMessageList || [];
    const total = messages.length;
    const successCount = total - failed.length;
    const failReasons = [...new Set(failed.map((f: any) => f.statusMessage).filter(Boolean))];

    console.log(`[aligo-send] ${label} 발송: 총 ${total}건 / 접수성공 ${successCount}건 / 실패 ${failed.length}건`, failReasons);

    const body = {
        success: successCount > 0,
        message: failed.length === 0
            ? `${label} ${total}건 발송 접수 완료`
            : `${label} 접수성공 ${successCount}건 / 실패 ${failed.length}건${failReasons.length ? ` (${failReasons.join(', ')})` : ''}`,
        error: successCount === 0 ? `${label} 전체 발송 실패: ${failReasons.join(', ') || '원인 미상'}` : undefined,
        total,
        successCount,
        failedCount: failed.length,
        failedList: failed.map((f: any) => ({ to: f.to, statusCode: f.statusCode, statusMessage: f.statusMessage })),
        data: responseData.groupInfo
    };
    return new Response(JSON.stringify(body), { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 });
}

serve(async (req) => {
    if (req.method === 'OPTIONS') {
        return new Response('ok', { headers: corsHeaders })
    }

    try {
        // 🔐 환경변수 누락 조기 검증
        if (!SOLAPI_API_KEY || !SOLAPI_SECRET_KEY) {
            console.error('[aligo-send] SOLAPI_API_KEY 또는 SOLAPI_SECRET_KEY 환경변수가 설정되지 않았습니다.');
            return new Response(
                JSON.stringify({ success: false, error: '서버 설정 오류: 메시지 발송 키가 등록되지 않았습니다. 관리자에게 문의하세요.' }),
                { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
            );
        }
        if (!PF_ID) {
            console.warn('[aligo-send] SOLAPI_PF_ID 환경변수가 없습니다. 카카오 알림톡이 실패할 수 있습니다.');
        }

        const payload = await req.json()
        let type = payload.type || 'sms'

        // 구버전 앱(관리자 키 없이 notifyAdmin을 sms로 보내던 클라이언트) 호환:
        // 수신자가 관리자 번호 하나뿐인 sms는 관리자 알림으로 취급한다.
        const onlyAdminPhone = Array.isArray(payload.phoneNumbers) && payload.phoneNumbers.length === 1
            && [ADMIN_NOTIFY_PHONE, LEGACY_ADMIN_PHONE].includes(String(payload.phoneNumbers[0]).replace(/\D/g, ''));
        if (type === 'sms' && onlyAdminPhone && !payload.adminKey) type = 'admin_notify';

        if (type === 'admin_notify') {
            const text = String(payload.message ?? '').slice(0, ADMIN_NOTIFY_MAX_LEN);
            if (!text) return denied('메시지 내용이 없습니다.');
            if (!(await takeAdminNotifySlot())) return denied('관리자 알림 발송 한도를 초과했습니다.');
            return await sendMany([{ to: ADMIN_NOTIFY_PHONE, from: SOLAPI_SENDER, text }], '관리자 알림');
        }

        if (type === 'signup_welcome') {
            // 수신자·본문을 서버가 DB에서 정한다: 최근 24시간 내 가입한 모델 본인에게 1회만 (welcome_sent_at 원자적 선점)
            const userId = String(payload.userId ?? '');
            if (!/^[0-9a-f-]{36}$/i.test(userId)) return denied('잘못된 요청입니다.');
            const since = new Date(Date.now() - 24 * 3600_000).toISOString();
            const r = await dbCall(
                `users?id=eq.${userId}&user_type=eq.model&welcome_sent_at=is.null&phone=not.is.null&created_at=gte.${since}&select=name,nickname,phone,created_at`,
                { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ welcome_sent_at: new Date().toISOString() }) },
            );
            const u = r.ok ? (await r.json())[0] : null;
            if (!u?.phone) return denied('발송 대상이 아닙니다.');
            return await sendMany([{
                to: u.phone.replace(/\D/g, ''),
                from: SOLAPI_SENDER,
                kakaoOptions: {
                    pfId: WELCOME_PF_ID,
                    templateId: WELCOME_TEMPLATE_ID,
                    variables: {
                        '#{이름}': u.name || u.nickname || '회원',
                        '#{가입일}': new Date(u.created_at).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' }),
                        '#{닉네임}': u.nickname || '-',
                    },
                },
            }], '가입 환영 알림톡');
        }

        if (!(await isAdminKey(payload.adminKey))) {
            return denied('권한이 없습니다.');
        }

        if (type === 'kakao') {
            const { receivers, templateCode, templateId: payloadTemplateId } = payload
            // templateId 우선, 없으면 templateCode(하위호환) fallback
            const defaultTemplateId = payloadTemplateId || templateCode;

            if (!receivers || receivers.length === 0 || !defaultTemplateId) {
                throw new Error('카카오 알림톡은 수신자 목록(receivers)과 템플릿 ID(templateId)가 필수입니다.')
            }

            // 🟢 알리고 형식을 쏠라피 형식으로 변환 (단건 메시지로 발송하게 될 경우의 처리)
            // 빈 전화번호 필터링
            const validReceivers = receivers.filter((u: any) => u?.phone);
            if (validReceivers.length === 0) {
                throw new Error('유효한 수신자 전화번호가 없습니다.');
            }

            const messages = validReceivers.map((user: any) => {
                const cleanPhone = user.phone.replace(/-/g, '')
                // receiver별 templateId/pfId가 있으면 우선 사용 (없으면 payload 전역값 사용)
                const msgTemplateId = user.templateId || defaultTemplateId;
                const msgPfId      = user.pfId || PF_ID;

                const solapiButtons: any[] = [];
                if (user.button && user.button.button && user.button.button.length > 0) {
                    user.button.button.forEach((btn: any) => {
                        solapiButtons.push({
                            buttonType: btn.linkType,     // WL 등
                            buttonName: btn.name,         // 버튼 이름
                            linkMo: btn.linkM || btn.linkMo, // 모바일 링크
                            linkPc: btn.linkP || btn.linkPc  // PC 링크
                        });
                    });
                }

                // 변수 이름에 #{ } 씌우기 (쏠라피 필수 형식)
                const formattedVariables: any = {}
                if (user.variables) {
                    for (const [key, value] of Object.entries(user.variables)) {
                        formattedVariables[`#{${key}}`] = String(value);
                    }
                }

                return {
                    to: cleanPhone,
                    from: SOLAPI_SENDER,
                    kakaoOptions: {
                        pfId: msgPfId,
                        templateId: msgTemplateId,
                        variables: Object.keys(formattedVariables).length > 0 ? formattedVariables : undefined,
                        buttons: solapiButtons.length > 0 ? solapiButtons : undefined
                    }
                }
            })

            return await sendMany(messages, '카카오 알림톡');

        } else if (type === 'friendtalk') {
            // 🟢 친구톡 - 카카오 친구톡은 2025.12.31 종료 → 브랜드 메시지 자유형(BMS_FREE, 텍스트)으로 발송
            // 본문은 반드시 최상위 text 필드에 넣어야 함 (kakaoOptions.content 아님)
            // 채널 친구가 아니거나 수신 불가 시 문자(LMS)로 대체 발송 (disableSms: false)
            const { receivers } = payload
            if (!receivers || receivers.length === 0) {
                throw new Error('친구톡은 수신자 목록(receivers)이 필수입니다.')
            }

            const validFTReceivers = receivers.filter((u: any) => u?.phone && u?.content);
            if (validFTReceivers.length === 0) {
                throw new Error('유효한 수신자(전화번호+내용)가 없습니다.');
            }

            if (!PF_ID) {
                throw new Error('서버 설정 오류: 카카오 채널 PF ID(SOLAPI_PF_ID)가 등록되지 않았습니다.');
            }

            const messages = validFTReceivers.map((user: any) => ({
                to: user.phone.replace(/-/g, ''),
                from: SOLAPI_SENDER,
                text: user.content,
                type: 'BMS_FREE',
                kakaoOptions: {
                    pfId: PF_ID,
                    disableSms: false,
                    bms: {
                        targeting: 'I',
                        chatBubbleType: 'TEXT'
                    }
                }
            }))

            return await sendMany(messages, '친구톡(브랜드 메시지)');

        } else {
            // 🟢 일반 SMS도 쏠라피로 통합하여 발송
            const { phoneNumbers, message } = payload
            if (!phoneNumbers || phoneNumbers.length === 0 || !message) {
                throw new Error('일반 문자는 전화번호 목록과 내용이 필수입니다.')
            }

            const messages = phoneNumbers.map((p: string) => ({
                to: p.replace(/-/g, ''),
                from: SOLAPI_SENDER,
                text: message
            }))

            return await sendMany(messages, '문자');
        }

    } catch (error: any) {
        console.error('[aligo-send] 발송 에러:', error);
        // ⚠️ 에러도 HTTP 200으로 반환해야 Supabase JS SDK가 data를 정상 파싱함
        // (status 400/500이면 SDK가 자동으로 error 객체로 변환 → data가 null이 됨)
        return new Response(
            JSON.stringify({ success: false, error: error.message }),
            { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
        )
    }
})
