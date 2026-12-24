// /api/* 는 서버끼리 부르는 푸시 발송(push-fanout) 하나뿐이다. 공유 시크릿이 없으면 닫는다.
export async function onRequest(context) {
  const { request, env, next } = context;
  if (new URL(request.url).pathname === '/api/push-fanout'
    && env.PUSH_SECRET && request.headers.get('X-Push-Secret') === env.PUSH_SECRET) return next();
  return new Response(JSON.stringify({ status: 'UNAUTH' }), {
    status: 401, headers: { 'Content-Type': 'application/json' },
  });
}
