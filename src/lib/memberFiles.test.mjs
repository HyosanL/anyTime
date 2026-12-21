import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memberFile } from './memberFiles.js';

const headers = { Authorization: 'Bearer synthetic' };
test('native upload preserves binary form data and the member header', async () => {
  const body = new FormData();
  body.append('courseCode', 'test');
  const bytes = new Uint8Array(50001).fill(254);
  body.append('file', new Blob([bytes]), '연습.pdf');
  const res = await memberFile('/api/exam-upload', { method: 'POST', headers, body }, async cmd => {
    assert.equal(cmd.headers.Authorization, headers.Authorization);
    assert.equal(cmd.disableRedirects, true);
    assert.equal(cmd.dataType, 'file');
    const fields = await new Response(Buffer.from(cmd.data, 'base64'), {headers:cmd.headers}).formData();
    assert.equal(fields.get('courseCode'), 'test');
    assert.deepEqual(new Uint8Array(await fields.get('file').arrayBuffer()), bytes);
    return { status: 200, data: { key:'mock' } };
  });
  assert.equal((await res.json()).key, 'mock');
});
test('protected thumbnails preserve status, MIME and bytes', async () => {
  const read = result => memberFile('/api/board-image?post=test', { headers }, async () => result);
  assert.equal((await read({status:404})).status, 404);
  const response = await read({status:200, data:'AQI=', headers:{'content-type':'image/png'}});
  assert.equal((await response.blob()).type, 'image/png');
  assert.equal((await read({status:401})).ok, false);
});
test('file transport fails closed before sending to invalid destinations', async () => {
  for (const bad of ['https://example.invalid', '/api/other', '/api/exam-upload', '/api/board-image/../other']) {
    await assert.rejects(memberFile(bad, { headers }, assert.fail), /회원/);
  }
  await assert.rejects(memberFile('/api/board-image', {}, assert.fail), /회원/);
});
