// 모든 /api/* 요청에 대해 Firebase ID 토큰(RS256)을 검증(로그인 사용자만 R2 접근).
// - Firebase ID 토큰은 Google 이 주기적으로 회전시키는 공개키(JWKS)로 서명되므로,
//   과거 Supabase HS256 처럼 정적 시크릿으로 로컬 검증할 수 없다. jose 의
//   createRemoteJWKSet 이 JWKS 를 가져와 캐싱(+ 키 회전 시 자동 재조회)하고, jwtVerify 가
//   서명(RS256) + 발급자(iss) + 대상(aud) + 만료(exp)/시계 오차를 한 번에 검사한다
//   (직접 구현하면 캐시 무효화·시계 오차 같은 부분에서 미묘하게 틀리기 쉬운 영역이라
//   손으로 짜지 않고 라이브러리를 쓴다).
// - /api/board-sweep 는 유저 토큰 대신 X-Sweep-Secret 으로 게이트(크론 전용, 그대로 유지).
// - /api/push-fanout 는 유저 토큰 대신 X-Push-Secret 으로 게이트(웹훅 전용, 그대로 유지).
// context.data.user 에 { id, email, admin } 을 싣는다. admin 은 Firebase 커스텀 클레임
// (`admin: true`)이 ID 토큰 payload 에 그대로 실려 오므로 별도 왕복 조회가 필요 없다.
// context.data.token 에는 원본 Authorization 헤더 값을 그대로 실어 다음 핸들러로 전달한다
// (다른 핸들러가 이 원문 베어러 토큰을 그대로 다시 쓸 수 있어야 하므로).

import { createRemoteJWKSet, jwtVerify } from 'jose';

const PROJECT_ID = 'anytime-rokafa';

// Firebase ID 토큰 전용 JWKS(공식 문서 상 "third-party JWT 라이브러리로 직접 검증할 때"
// 쓰라고 안내하는 바로 그 엔드포인트). 모듈 스코프에서 한 번만 생성해 격리(isolate)가
// 재사용되는 동안 키 캐시를 그대로 유지한다(요청마다 새로 만들면 캐싱 효과가 없어짐).
const JWKS = createRemoteJWKSet(
  new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'));

function unauth() {
  return new Response(JSON.stringify({ status: 'UNAUTH' }), {
    status: 401, headers: { 'Content-Type': 'application/json' },
  });
}

// 업로드 도배 차단. 계정·시각을 어디에도 저장하지 않으려고 메모리에서만 센다.
// shortcut: 서버 인스턴스마다 따로 세고 재시작하면 잊는다. 우회가 보이면 Cloudflare 속도 제한 규칙을 건다.
const UPLOADS_PER_HOUR = 60;
const uploads = new Map();
function tooMany(uid, now = Date.now()) {
  const seen = (uploads.get(uid) ?? []).filter((t) => now - t < 3600_000);
  if (seen.length >= UPLOADS_PER_HOUR) return true;
  uploads.set(uid, [...seen, now]);
  return false;
}

// 앱에 내장된 화면의 origin(iOS / Android). 토큰 검사는 그대로고 브라우저의 교차 출처 차단만 연다.
const APP_ORIGINS = new Set(['capacitor://localhost', 'https://localhost']);

export async function onRequest(context) {
  const origin = context.request.headers.get('Origin');
  if (!APP_ORIGINS.has(origin)) return gate(context);
  const res = context.request.method === 'OPTIONS'
    ? new Response(null, { status: 204 })
    : await gate(context);
  const out = new Response(res.body, res);
  out.headers.set('Access-Control-Allow-Origin', origin);
  out.headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type, If-None-Match');
  out.headers.set('Access-Control-Allow-Methods', 'GET, POST, DELETE');
  out.headers.set('Access-Control-Expose-Headers', 'ETag');
  out.headers.append('Vary', 'Origin');
  return out;
}

async function gate(context) {
  const { request, env, next, data } = context;
  if (request.method === 'OPTIONS') return next();

  // 크론 전용 고아 스윕: 유저 토큰 대신 공유 시크릿. 전용 SWEEP_SECRET(X-Sweep-Secret)
  // 또는 팬아웃 시크릿(X-Push-Secret)을 받는다 — 후자는 Firebase boardImageSweep 크론이
  // 새 Secret Manager 항목 없이 호출하려고 쓴다(스윕은 파괴적이지 않음: 48h 유예 지난
  // 고아 R2 객체만 삭제). 둘 다 미설정이면 fail-closed.
  const path = new URL(request.url).pathname;
  if (path === '/api/board-sweep') {
    const h = request.headers;
    if (env.SWEEP_SECRET && h.get('X-Sweep-Secret') === env.SWEEP_SECRET) return next();
    if (env.PUSH_SECRET && h.get('X-Push-Secret') === env.PUSH_SECRET) return next();
    return unauth();
  }

  // 웹푸시 팬아웃: 새 댓글·HOT 승격 웹훅 전용(공유 시크릿 게이트).
  if (path === '/api/push-fanout') {
    if (env.PUSH_SECRET && request.headers.get('X-Push-Secret') === env.PUSH_SECRET) return next();
    return unauth();
  }

  const auth = request.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return unauth();
  const token = auth.slice(7);

  let payload;
  try {
    ({ payload } = await jwtVerify(token, JWKS, {
      issuer: `https://securetoken.google.com/${PROJECT_ID}`,
      audience: PROJECT_ID,
    }));
  } catch {
    // 서명 불일치·만료·발급자/대상 불일치 등 사유를 가리지 않고 전부 401.
    return unauth();
  }

  if (path.endsWith('-upload') && tooMany(payload.sub)) {
    return new Response(JSON.stringify({ status: 'RATE_LIMITED' }), { status: 429, headers: { 'Content-Type': 'application/json' } });
  }

  data.user = { id: payload.sub, email: payload.email, admin: payload.admin === true };
  data.token = auth;
  return next();
}
