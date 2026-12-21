import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onRequest } from '../../functions/api/_middleware.js';

const call = (method, origin) => onRequest({
  request: new Request('https://x.test/api/board-image', { method, headers: { Origin: origin } }),
  env: {}, data: {}, next: () => new Response(null),
});

test('앱 origin 만 CORS 를 열고 토큰 검사는 유지한다', async () => {
  assert.equal((await call('OPTIONS', 'capacitor://localhost')).status, 204);
  const res = await call('GET', 'https://localhost');
  assert.equal(res.status, 401);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), 'https://localhost');
  assert.equal((await call('GET', 'https://evil.test')).headers.get('Access-Control-Allow-Origin'), null);
});
