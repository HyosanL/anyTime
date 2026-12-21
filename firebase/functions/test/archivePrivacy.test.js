import test from 'node:test';
import assert from 'node:assert/strict';
import { archiveAvailable } from '../src/lib/archive.js';
import { checkPurged } from '../src/auth.js';

test('expired and undated snapshots are not visible or restorable while awaiting TTL', () => {
  const now = 1700000000000;
  for (const ms of [now - 1, now, NaN, Infinity]) {
    assert.equal(archiveAvailable({ toMillis: () => ms }, now), false);
  }
  assert.equal(archiveAvailable(undefined, now), false);
  assert.equal(archiveAvailable('invalid', now), false);
  assert.equal(archiveAvailable({ toMillis: () => now + 1 }, now), true);
});

test('old web clients get a neutral answer without looking up any account', async () => {
  for (const data of [{ username: 'sample' }, {}, null]) {
    assert.deepEqual(await checkPurged.run({ data }), { purged: false });
  }
});
