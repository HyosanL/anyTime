import assert from 'node:assert/strict';
import { test } from 'node:test';
import { weeklyNotifications, pausedNotifications } from './nativeSchedule.js';

test('주간 분값을 요일·시각으로 바꾼다', () => {
  const on = (mow) => weeklyNotifications(1000, [{ mow }])[0].schedule.on;
  assert.deepEqual(on(8 * 60 + 50), { weekday: 2, hour: 8, minute: 50, second: 0 });            // 월
  assert.deepEqual(on(6 * 1440 + 23 * 60 + 59), { weekday: 1, hour: 23, minute: 59, second: 0 }); // 일
});

test('방해금지 기간은 건너뛰고 날짜로 예약한다', () => {
  // 2026-12-24(목) 08:00. 매주 목 09:00 수업.
  const items = [{ mow: 3 * 1440 + 540, title: 't', body: 'b' }];
  const list = pausedNotifications(1000, items, { from: '2026-12-25', to: '2027-02-28' }, new Date(2026, 11, 24, 8), 3);
  assert.deepEqual(list.map((n) => [n.id, n.schedule.at.toString()]), [
    [1000, new Date(2026, 11, 24, 9).toString()],
    [1001, new Date(2027, 2, 4, 9).toString()],
    [1002, new Date(2027, 2, 11, 9).toString()],
  ]);
});
