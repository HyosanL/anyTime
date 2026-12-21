// 게시판 이미지 인라인 스트리밍 ← R2. 인증 사용자만(미들웨어). <img> 는 blob 으로 표시.
// 보안: 저장된 MIME 이 래스터 이미지 allowlist 가 아니면(구버전/악성 객체 포함)
//       octet-stream 으로 강등하고, nosniff + 잠금 CSP 로 브라우저가 능동콘텐츠로
//       해석하지 못하게 한다.
const OK_IMAGE = /^image\/(jpeg|png|webp|gif|heic|heif|avif|bmp)$/i;
// The middleware verifies the Firebase ID token. Use only this token, so the
// same Firestore rules as a post read apply even when an object key is known.
async function attached(post, key, token, send) {
  if (!/^Bearer \S+$/.test(token || '') || !/^[\p{L}\p{N}_()-][\p{L}\p{N}_.()-]{0,127}$/u.test(post || '')) return false;
  const path = 'https://firestore.googleapis.com/v1/projects/anytime-rokafa/databases/(default)/documents/boardPosts/';
  try {
    const result = await send(path + encodeURIComponent(post) + '?mask.fieldPaths=images', {
      headers: { Authorization: token }, redirect: 'error', signal: AbortSignal.timeout(5000),
    });
    if (!result.ok) return false;
    const list = (await result.json()).fields?.images?.arrayValue?.values;
    return Array.isArray(list) && list.some(item => {
      const original = item?.mapValue?.fields?.objectKey?.stringValue;
      return typeof original === 'string' && (key === original || key === original + '.thumb');
    });
  } catch { return false; }
}

export async function onRequestGet(context) {
  return serveImage(context, fetch);
}

export async function serveImage(context, send) {
  const { request, env } = context;
  const key = new URL(request.url).searchParams.get('key');
  if (!key || !key.startsWith('board/')) return Response.json({ status: 'BAD_REQUEST' }, { status: 400 });
  const post = new URL(request.url).searchParams.get('post');
  if (!await attached(post, key, context.data?.token, send)) {
    return Response.json({ status: 'FORBIDDEN' }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
  }
  const obj = await env.EXAM_FILES.get(key);
  if (!obj) return Response.json({ status: 'NOT_FOUND' }, { status: 404 });
  const stored = obj.httpMetadata?.contentType || '';
  const type = OK_IMAGE.test(stored) ? stored : 'application/octet-stream';
  const h = new Headers();
  h.set('Content-Type', type);
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('Content-Security-Policy', "default-src 'none'; sandbox");
  h.set('Cache-Control', 'private, no-store');
  if (/^[a-f0-9]{32}$/.test(obj.etag) && ['image/png', 'image/jpeg', 'image/webp'].includes(type)) {
    const tag = '"' + obj.etag + '"';
    h.set('ETag', tag);
    if (request.headers.get('If-None-Match') === tag) {
      await obj.body?.cancel();
      return new Response(null, { status: 304, headers: h });
    }
  }
  return new Response(obj.body, { headers: h });
}
