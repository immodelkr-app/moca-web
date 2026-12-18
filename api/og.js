// 공유 링크 미리보기(OG) 진입점: /s/class/:id, /s/casting/:id, /s/question → 이 함수 (vercel.json)
// Hobby 요금제 함수 12개 제한 때문에 클래스·캐스팅 OG를 한 함수로 합침. 본문은 밑줄 파일(라우트 아님)에 그대로 있음.
import classOg from './_class-og.js';
import castingOg from './_casting-og.js';
import questionOg from './_question-og.js';

export default function handler(req, res) {
    if (req.query.type === 'question') return questionOg(req, res);
    return (req.query.type === 'casting' ? castingOg : classOg)(req, res);
}
