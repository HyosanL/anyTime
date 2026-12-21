import test from 'node:test';
import assert from 'node:assert/strict';
import { readImage } from '../src/mobileImage.js';
import { sameAlert } from '../src/nextClass.js';
import { subscriptionMatches } from '../src/push.js';

test('conditional image requires a matching origin response and exact strong tag', async () => {
  const tag = 'a'.repeat(32);
  const read = (etag, previous = tag, status = 304) => readImage('board/' + 'b'.repeat(36), 'Bearer mock', 'https://example.pages.dev',
    async (_, options) => {
      assert.equal(options.headers['If-None-Match'], '"' + tag + '"');
      return new Response(status === 304 ? null : Buffer.from('ffd8ff', 'hex'),
        { status, headers: { etag: '"' + etag + '"', 'Content-Type': 'image/jpeg' } });
    }, previous, 'p');
  assert.deepEqual(await read(tag), { unchanged: true, etag: tag });
  const other = 'c'.repeat(32);
  await assert.rejects(read(other));
  await assert.rejects(read(tag, '*'));
  await assert.rejects(read(tag, tag, 403));
  assert.deepEqual(await read(other, tag, 200), { etag: other, image: '/9j/' });
});

test('avoid unchanged alert writes but retain revocation, key rotation and lead changes', () => {
  assert.ok(sameAlert({ lead: 5, fireMinutes: [0, 12] }, [12, 0, 12], 5));
  assert.ok(!sameAlert({ lead: 5, fireMinutes: [0] }, [0], 10));
  assert.ok(!sameAlert({ fireMinutes: [0] }, []));
  assert.ok(sameAlert(undefined, []));
  assert.ok(sameAlert({ fireMinutes: [0] }, [0]));
  const current = { endpoint: 'demo', auth: 'first', hotAlerts: true };
  assert.ok(subscriptionMatches(current, { endpoint: 'demo', auth: 'first' }));
  assert.ok(!subscriptionMatches(current, { ...current, hotAlerts: false }));
  assert.ok(!subscriptionMatches(current, { ...current, auth: 'changed' }));
});
