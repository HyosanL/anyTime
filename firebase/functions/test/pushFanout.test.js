import test from 'node:test';
import assert from 'node:assert/strict';
import { pushFanout } from '../src/lib/pushFanout.js';

const target = i => ({ endpoint: 'https://device.invalid/' + i, auth: 'mock', p256dh: 'stub' });

test('one recipient per event and at most three batches of 30 in flight', async () => {
  const recipients = Array.from({ length: 155 }, (_, i) => target(i));
  const seen = [];
  let inflight = 0;
  let peak = 0;
  const send = async (_, options) => {
    const { targets } = JSON.parse(options.body);
    assert.ok(targets.length <= 30);
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    peak = Math.max(peak, ++inflight);
    seen.push(...targets);
    await new Promise(resolve => setImmediate(resolve));
    inflight--;
    return new Response(null, { status: 202 });
  };
  await pushFanout('https://sender.invalid', 'test', {}, [...recipients, target(0), {}], { send });
  assert.equal(peak, 3);
  assert.deepEqual(seen, recipients);
});

test('synchronous test results preserve requested order and map missing statuses to zero', async () => {
  const targets = [target(1), target(2), target(3), target(1)];
  const send = async () => Response.json({ results: [
    { endpoint: target(3).endpoint, status: 410 },
    { endpoint: target(1).endpoint, status: 201, detail: 'ok' },
  ] });
  const results = await pushFanout('https://sender.invalid', 'test', {}, targets, { sync: true, send });
  assert.deepEqual(results.map(r => r.status), [201, 0, 410, 201]);
  assert.equal(results[0].detail, 'ok');
});

test('timeout never resends or prevents another batch, logs exclude endpoint', async t => {
  const log = t.mock.method(console, 'error', () => {});
  let requests = 0;
  const send = async () => {
    if (++requests === 1) throw Error(target(0).endpoint);
    return Response.json({ results: [{ endpoint: target(30).endpoint, status: 201 }] });
  };
  const results = await pushFanout('https://sender.invalid', 'test', {},
    Array.from({ length: 31 }, (_, i) => target(i)), { sync: true, send });
  assert.equal(requests, 2);
  assert.equal(results[0].status, 0);
  assert.equal(results[30].status, 201);
  assert.deepEqual(log.mock.calls[0].arguments, ['[pushFanout] batch failed']);
});
