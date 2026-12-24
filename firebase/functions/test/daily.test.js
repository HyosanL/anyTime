import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jobsFor, runAll } from '../src/daily.js';

test('monthly cleanups join the daily run only on the 1st, Korea time', () => {
  assert.equal(jobsFor(new Date('2026-12-31T15:05:00Z')).length, 5);   // 1/1 00:05 KST
  assert.equal(jobsFor(new Date('2027-01-01T15:05:00Z')).length, 3);
});

test('one failing job does not stop the others', async () => {
  const ran = [];
  await assert.rejects(runAll([async function a() { ran.push('a'); throw Error('x'); }, async () => ran.push('b')]), /a$/);
  assert.deepEqual(ran, ['a', 'b']);
});
