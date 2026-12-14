// 모카 어드민 MCP 서버 (AI 비서 Muse 등 커스텀 커넥터용). Streamable HTTP, 상태 없음, JSON 응답.
// 인증: AI 비서 전용 키 (Authorization: Bearer <키>, 헤더를 못 넣는 커넥터는 ?key=<키>).
//   키 검증·권한(scope)·끄기는 전부 DB(agent_keys, _agent_assert)가 한다 -> 여기서는 키를 전달만 함.
//   shortcut: ?key= 방식은 주소에 키가 남아 서버 로그에 찍힐 수 있음, 커넥터가 헤더를 지원하면 헤더로 바꿀 것.
// 1단계: 현황 보기(읽기 전용). 승인·공유 도구는 다음 단계에서 추가.

const PROTOCOL = '2025-06-18';

const TOOLS = [
    {
        name: 'get_moca_status',
        title: '모카 운영 현황',
        description:
            '모카 어드민 현황을 조회합니다: 가입자, 클래스 신청자, 등급 신청, 캐스팅 등록. ' +
            '대기 중(pending)인 클래스 신청·등급 신청은 기간과 상관없이 모두 포함됩니다. 전화번호는 뒷 4자리만 보입니다. 시간은 UTC입니다(한국시간 = +9시간).',
        inputSchema: {
            type: 'object',
            properties: { days: { type: 'integer', minimum: 1, maximum: 30, description: '오늘 포함 최근 며칠 (기본 1 = 오늘)' } },
        },
        annotations: { readOnlyHint: true },
    },
    {
        name: 'get_moca_announcements',
        title: '모카 공지 조회',
        description: '모카 앱 공지(김대표 메시지)를 최신순으로 조회합니다. app_link는 회원에게 공유할 수 있는 앱 공지 주소입니다.',
        inputSchema: {
            type: 'object',
            properties: { limit: { type: 'integer', minimum: 1, maximum: 50, description: '가져올 개수 (기본 10)' } },
        },
        annotations: { readOnlyHint: true },
    },
    {
        name: 'get_moca_classes',
        title: '모카 클래스 조회',
        description:
            '모카 클래스 목록을 조회합니다. 모집중(active) 먼저, 그다음 최근 수정순. status는 active(모집중)/completed(종료) 두 가지뿐입니다(숨김 상태 없음). ' +
            'apply_url은 회원에게 공유할 신청 링크, updated_at으로 새로 등록·수정된 클래스를 알 수 있습니다. 시간은 UTC입니다.',
        inputSchema: {
            type: 'object',
            properties: { limit: { type: 'integer', minimum: 1, maximum: 50, description: '가져올 개수 (기본 20)' } },
        },
        annotations: { readOnlyHint: true },
    },
    {
        name: 'get_moca_members',
        title: '모카 회원 조회',
        description:
            '모카 회원을 검색·조회합니다(읽기 전용, 최근 가입순). query로 닉네임/이름 일부 또는 전화번호 숫자 4자리 이상을 찾고, grade(GOLD/SILVER/VIP/IMODEL)·user_type(model/company)로 거를 수 있습니다. ' +
            'total은 조건에 맞는 전체 수, grade_counts는 등급별 수입니다. 탈퇴 회원은 빠지고 전화번호는 뒷 4자리만 보입니다. 시간은 UTC입니다.',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: '선택: 닉네임/이름 일부 또는 전화번호 숫자' },
                grade: { type: 'string', description: '선택: 등급 (GOLD, SILVER, VIP, IMODEL)' },
                user_type: { type: 'string', description: '선택: model 또는 company' },
                limit: { type: 'integer', minimum: 1, maximum: 100, description: '가져올 개수 (기본 20)' },
            },
        },
        annotations: { readOnlyHint: true },
    },
    {
        name: 'draft_moca_announcement',
        title: '모카 공지 초안 만들기',
        description:
            '모카 앱 공지 초안을 만듭니다. 이 단계에서는 등록되지 않습니다. 돌려받은 preview를 사용자에게 그대로 보여주고 ' +
            '"이대로 등록할까요?" 확인을 받은 뒤에만 confirm_moca_action을 호출하세요. 초안은 30분 뒤 만료됩니다. 푸시는 나가지 않습니다.',
        inputSchema: {
            type: 'object',
            properties: {
                title: { type: 'string', maxLength: 100, description: '공지 제목' },
                content: { type: 'string', maxLength: 5000, description: '공지 본문' },
                link_url: { type: 'string', description: '선택: 공지에 붙일 링크 (https://만)' },
            },
            required: ['title', 'content'],
        },
    },
    {
        name: 'confirm_moca_action',
        title: '초안 확정 (실제 등록)',
        description: '사용자가 미리보기를 보고 명시적으로 승인한 초안만 확정합니다. 사용자 확인 없이 호출하지 마세요. 확정하면 앱 공지에 바로 올라갑니다.',
        inputSchema: {
            type: 'object',
            properties: { action_id: { type: 'string', description: 'draft_moca_announcement가 돌려준 action_id' } },
            required: ['action_id'],
        },
        annotations: { destructiveHint: true },
    },
];

// REST 주소(/api/agent/<이름>) → [메서드, 도구 이름]
const REST = {
    status: ['GET', 'get_moca_status'],
    announcements: ['GET', 'get_moca_announcements'],
    classes: ['GET', 'get_moca_classes'],
    members: ['GET', 'get_moca_members'],
    'announcement-draft': ['POST', 'draft_moca_announcement'],
    confirm: ['POST', 'confirm_moca_action'],
};

const rpc = async (fn, args) => {
    const url = process.env.VITE_SUPABASE_URL, key = process.env.VITE_SUPABASE_ANON_KEY;
    const r = await fetch(`${url}/rest/v1/rpc/${fn}`, {
        method: 'POST',
        headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(args),
    });
    const body = await r.json().catch(() => null);
    if (!r.ok) {
        const e = new Error(body?.message || `rpc ${fn} 실패(${r.status})`);
        e.unauthorized = body?.code === '42501';
        e.badInput = body?.code === '22023' || body?.code === '22P02'; // 입력 검증 실패 / 잘못된 uuid
        throw e;
    }
    return body;
};

async function callTool(name, args, key) {
    if (name === 'get_moca_status') {
        const days = Math.min(Math.max(parseInt(args?.days, 10) || 1, 1), 30);
        return rpc('agent_status', { p_key: key, p_days: days });
    }
    if (name === 'get_moca_classes') {
        const limit = Math.min(Math.max(parseInt(args?.limit, 10) || 20, 1), 50);
        return rpc('agent_classes', { p_key: key, p_limit: limit });
    }
    if (name === 'get_moca_members') {
        const limit = Math.min(Math.max(parseInt(args?.limit, 10) || 20, 1), 100);
        return rpc('agent_members', {
            p_key: key, p_query: args?.query ?? null, p_grade: args?.grade ?? null, p_user_type: args?.user_type ?? null, p_limit: limit,
        });
    }
    if (name === 'get_moca_announcements') {
        const limit = Math.min(Math.max(parseInt(args?.limit, 10) || 10, 1), 50);
        return rpc('agent_announcements', { p_key: key, p_limit: limit });
    }
    if (name === 'draft_moca_announcement') {
        return rpc('agent_announcement_draft', {
            p_key: key, p_title: args?.title ?? '', p_content: args?.content ?? '', p_link_url: args?.link_url ?? null,
        });
    }
    if (name === 'confirm_moca_action') {
        return rpc('agent_confirm_action', { p_key: key, p_action_id: String(args?.action_id ?? '') });
    }
    throw Object.assign(new Error(`알 수 없는 도구: ${name}`), { badTool: true });
}

const ok = (id, result) => ({ jsonrpc: '2.0', id, result });
const fail = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });

async function handleOne(msg, key) {
    const { id, method, params } = msg || {};
    if (id === undefined || id === null) return null; // 알림(notifications/*)은 응답 없음
    switch (method) {
        case 'initialize':
            return ok(id, {
                protocolVersion: params?.protocolVersion || PROTOCOL,
                capabilities: { tools: {} },
                serverInfo: { name: 'moca-admin', version: '1.1.0' },
                instructions: '모카(모델 커뮤니티 앱) 운영 도구입니다. 등록 같은 쓰기 작업은 초안을 만든 뒤 사용자의 명시적 승인을 받고서만 confirm_moca_action으로 확정하세요.',
            });
        case 'ping':
            return ok(id, {});
        case 'tools/list':
            return ok(id, { tools: TOOLS });
        case 'tools/call':
            try {
                const data = await callTool(params?.name, params?.arguments, key);
                return ok(id, { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data });
            } catch (e) {
                if (e.badTool) return fail(id, -32602, e.message);
                const text = e.unauthorized ? '키가 없거나 꺼졌거나 이 기능 권한이 없습니다.' : `실패: ${e.message}`;
                return ok(id, { content: [{ type: 'text', text }], isError: true });
            }
        default:
            return fail(id, -32601, `지원하지 않는 메서드: ${method}`);
    }
}

export default async function handler(req, res) {
    const key = (req.headers.authorization || '').replace(/^Bearer\s+/i, '') || req.query?.key || '';

    // REST 방식(MCP를 못 쓰는 비서용, 피클 등): /api/agent/<이름> → vercel.json이 여기로 ?rest=<이름> 으로 보냄
    if (req.query?.rest) {
        const [method, tool] = REST[req.query.rest] || [];
        if (!tool) return res.status(404).json({ error: '없는 주소입니다.' });
        if (req.method !== method) return res.status(405).setHeader('Allow', method).json({ error: `${method} only` });
        if (key.length < 32) return res.status(401).json({ error: 'AI 비서 전용 키가 필요합니다.' });
        try {
            return res.status(200).json(await callTool(tool, method === 'GET' ? req.query : req.body, key));
        } catch (e) {
            if (e.unauthorized) return res.status(403).json({ error: '키가 없거나 꺼졌거나 이 기능 권한이 없습니다.' });
            return res.status(e.badInput ? 400 : 502).json({ error: e.message });
        }
    }

    if (req.method !== 'POST') return res.status(405).setHeader('Allow', 'POST').json({ error: 'POST only' });
    if (key.length < 32) return res.status(401).json(fail(null, -32001, 'AI 비서 전용 키가 필요합니다.'));

    const body = req.body;
    const batch = Array.isArray(body);
    const replies = (await Promise.all((batch ? body : [body]).map((m) => handleOne(m, key)))).filter(Boolean);
    if (!replies.length) return res.status(202).end();
    return res.status(200).json(batch ? replies : replies[0]);
}
