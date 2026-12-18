// 방송질문 공유 링크 (/s/question → og.js → 이 함수). 카톡 미리보기용 메타태그를 주고 실제 사용자는 이동시킨다.
//  - 안드로이드: 모카 앱의 질문 화면을 연다 (앱이 없으면 구글 플레이로)
//  - 아이폰·PC: 웹 질문 화면
const SITE_URL = 'https://immoca.kr';
const APP_PACKAGE = 'com.immodel.mocapp';
const TARGET = `${SITE_URL}/home/live-question`;
const PLAY_STORE_URL = `https://play.google.com/store/apps/details?id=${APP_PACKAGE}`;
const INTENT_URL = `intent://home/live-question#Intent;scheme=immodel;package=${APP_PACKAGE};S.browser_fallback_url=${encodeURIComponent(PLAY_STORE_URL)};end`;
const TITLE = '📺 모델활동 궁금해요 | 아임모델 모카';
const DESCRIPTION = '김대표에게 직접 물어보세요. 채택된 질문은 유튜브 아임모델 김대표TV와 모카라이브에서 소개될 수 있어요.';

const HTML = `<!doctype html>
<html lang="ko"><head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${TITLE}</title>
<meta name="description" content="${DESCRIPTION}" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="아임모델 모카" />
<meta property="og:title" content="${TITLE}" />
<meta property="og:description" content="${DESCRIPTION}" />
<meta property="og:image" content="${SITE_URL}/moca_app_icon_512x512.png" />
<meta property="og:url" content="${SITE_URL}/s/question" />
<meta name="twitter:card" content="summary" />
</head><body style="font-family:-apple-system,'Apple SD Gothic Neo',sans-serif;text-align:center;padding:56px 20px;color:#1F1235">
<p style="font-size:18px;font-weight:800;margin:0 0 8px">📺 모델활동 궁금해요</p>
<p style="font-size:14px;color:#6B7280;margin:0 0 24px">모카 앱을 여는 중이에요. 열리지 않으면 아래 버튼을 눌러주세요.</p>
<p style="margin:0 0 20px"><a id="open" href="${TARGET}" style="display:inline-block;padding:16px 32px;border-radius:16px;background:#7C3AED;color:#fff;font-weight:800;text-decoration:none">질문하러 가기</a></p>
<p style="font-size:14px;margin:0"><a href="${TARGET}" style="color:#7C3AED;font-weight:700">웹으로 보기</a></p>
<script>
(function () {
  if (!/android/i.test(navigator.userAgent || '')) { location.replace(${JSON.stringify(TARGET)}); return; }
  document.getElementById('open').href = ${JSON.stringify(INTENT_URL)};
  location.href = ${JSON.stringify(INTENT_URL)};
})();
</script>
</body></html>`;

export default function handler(req, res) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.status(200).send(HTML);
}
