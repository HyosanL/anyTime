import { snapshot, restore } from './scheduleReads.js';

const key = id => 'anytime:checked:tt:' + id;
const identity = table => JSON.stringify([table.year, table.term, table.id]);

// Only called after both server reads finish for the selected timetable.
// Same expiry and signed-in session as the schedule. No subjects or rooms.
export function recordCheck(user, table, now = Date.now()) {
  if (!table?.id || table.year == null || table.term == null) return null;
  const data = snapshot(user, [identity(table)], now);
  if (!data) return null;
  try { localStorage.setItem(key(table.id), JSON.stringify(data)); } catch { /* memory only */ }
  return now;
}

export function lastCheck(user, table, now = Date.now()) {
  if (!table?.id) return null;
  try {
    const data = JSON.parse(localStorage.getItem(key(table.id)));
    return restore(user, data, now)[0] === identity(table) ? data.saved : null;
  } catch { return null; }
}

export function formatCheck(time) {
  if (!time) return '최근 확인 시각 없음';
  const value = new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(time);
  return '최근 서버 확인 ' + value;
}

export function invalidateCheck(id) {
  try { localStorage.removeItem(key(id)); } catch { /* unavailable */ }
}
