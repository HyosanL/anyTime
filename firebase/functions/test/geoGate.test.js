import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isGeoExpired } from '../src/lib/geoGate.js';

const DAY = 86400000;

test('no geoVerifiedAt (legacy) is never expired', () => {
  assert.equal(isGeoExpired(undefined, 90, 1e12), false);
  assert.equal(isGeoExpired(0, 90, 1e12), false);
});

test('within validity is active, at the boundary is expired (matches client ceil<=0)', () => {
  const t0 = 1_000 * DAY;
  assert.equal(isGeoExpired(t0, 90, t0 + 89 * DAY), false);
  assert.equal(isGeoExpired(t0, 90, t0 + 90 * DAY - 1), false);
  assert.equal(isGeoExpired(t0, 90, t0 + 90 * DAY), true);
  assert.equal(isGeoExpired(t0, 90, t0 + 200 * DAY), true);
});

test('respects a custom validity window', () => {
  const t0 = 1_000 * DAY;
  assert.equal(isGeoExpired(t0, 30, t0 + 31 * DAY), true);
  assert.equal(isGeoExpired(t0, 180, t0 + 31 * DAY), false);
});
