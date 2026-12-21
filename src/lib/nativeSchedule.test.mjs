import assert from 'node:assert/strict';
import { test } from 'node:test';
import { weeklyNotifications } from './nativeSchedule.js';

test('주간 분값을 요일·시각으로 바꾼다', () => {
  const on = (mow) => weeklyNotifications(1000, [{ mow }])[0].schedule.on;
  assert.deepEqual(on(8 * 60 + 50), { weekday: 2, hour: 8, minute: 50 });            // 월
  assert.deepEqual(on(6 * 1440 + 23 * 60 + 59), { weekday: 1, hour: 23, minute: 59 }); // 일
});
