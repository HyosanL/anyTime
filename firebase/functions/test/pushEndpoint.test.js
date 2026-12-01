import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isPushEndpoint, seoulMinuteOfWeek } from '../src/lib/pushEndpoint.js';

test('known push services pass', () => {
  for (const u of [
    'https://fcm.googleapis.com/fcm/send/abc',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://web.push.apple.com/abc',
    'https://wns2-par02p.notify.windows.com/w/?token=abc',
  ]) assert.equal(isPushEndpoint(u), true, u);
});

test('arbitrary or look-alike hosts are rejected', () => {
  for (const u of [
    'https://evil.example.com/x',
    'https://fcm.googleapis.com.evil.com/x',
    'https://evil.com/fcm.googleapis.com/',
    'http://fcm.googleapis.com/x',
    '', null, 5,
  ]) assert.equal(isPushEndpoint(u), false, String(u));
});

test('seoulMinuteOfWeek: Monday 00:00 KST = 0, Sunday 23:59 KST = 10079', () => {
  assert.equal(seoulMinuteOfWeek(new Date('2026-12-06T15:00:00Z')), 0);     // Mon 00:00 KST
  assert.equal(seoulMinuteOfWeek(new Date('2026-12-13T14:59:00Z')), 10079); // Sun 23:59 KST
});
