import { HttpsError } from 'firebase-functions/v2/https';

const limit = 2 * 1024 * 1024;
const unavailable = () => new HttpsError('unavailable', '첨부 이미지를 표시할 수 없습니다.');

// Origin is operator configuration only. Never resolve a URL, path or host supplied by a client.
export const validTag = value => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);

export async function readImage(key, authorization, origin, send = fetch, previous, post) {
  if (previous !== undefined && !validTag(previous)) throw unavailable();
  if (!/^https:\/\/[a-z0-9][a-z0-9-]{0,61}[a-z0-9]\.pages\.dev$/.test(origin) ||
      !/^board\/[0-9a-f-]{36}[.a-z0-9]{0,40}$/.test(key) || !/^Bearer \S+$/i.test(authorization)) throw unavailable();
  const url = new URL('/api/board-image', origin);
  url.searchParams.set('key', key);
  url.searchParams.set('post', post);
  try {
    const headers = { Authorization: authorization };
    if (previous) headers['If-None-Match'] = '"' + previous + '"';
    const response = await send(url, { headers,
      redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(9000) });
    const tag = /^"([a-f0-9]{32})"$/.exec(response.headers.get('etag'))?.[1];
    if (response.status === 304 && previous && tag === previous) return { unchanged: true, etag: tag };
    const mime = response.headers.get('content-type');
    if (response.status !== 200 || !['image/png', 'image/jpeg', 'image/webp'].includes(mime) ||
        Number(response.headers.get('content-length')) > limit) {
      await response.body?.cancel();
      throw unavailable();
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > limit) throw unavailable();
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks);
    const signature = mime === 'image/jpeg' ? bytes.subarray(0, 3).toString('hex') === 'ffd8ff'
      : mime === 'image/png' ? bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
      : bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP';
    if (!signature) throw unavailable();
    return { image: bytes.toString('base64'), ...(tag ? { etag: tag } : {}) };
  } catch { throw unavailable(); }
}
