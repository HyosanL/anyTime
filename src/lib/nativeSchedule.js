// 주간 분값(월 00:00 = 0) → Capacitor 매주 반복 알림. 플러그인 의존이 없어 node 로 검사한다.
export function weeklyNotifications(baseId, items) {
  return items.map(({ mow, title, body }, i) => ({
    id: baseId + i,
    title,
    body,
    extra: { path: '/' },
    schedule: {
      // Capacitor 요일은 1=일요일
      // Android의 기본 초 값은 예약 시각의 초를 따라간다. 분 시작으로 고정한다.
      on: { weekday: ((Math.floor(mow / 1440) + 1) % 7) + 1, hour: Math.floor((mow % 1440) / 60), minute: mow % 60, second: 0 },
      allowWhileIdle: true,
    },
  }));
}

// 방해금지 기간 { from, to } (YYYY-MM-DD, 양끝 포함). 지난 기간은 없는 것으로 본다.
const PAUSE_KEY = 'push:pause';
export const dayOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export function getPause(now = new Date()) {
  try {
    const p = JSON.parse(localStorage.getItem(PAUSE_KEY));
    return p?.from && p.from <= p.to && p.to >= dayOf(now) ? p : null;
  } catch { return null; }
}
export function setPause(p) {
  try { p ? localStorage.setItem(PAUSE_KEY, JSON.stringify(p)) : localStorage.removeItem(PAUSE_KEY); } catch { /* 무시 */ }
}

// 기간이 있으면 매주 반복 대신 날짜를 짚어 예약한다(기간 안은 건너뜀). 앱을 열 때마다 다시 채우고,
// 기간이 지나면 매주 반복으로 돌아간다.
// shortcut: iOS 예약 한도(64개)만큼만 잡는다. 기간이 끝난 뒤 1~2주 넘게 앱을 안 열면 끊긴다.
export function pausedNotifications(baseId, items, pause, now, max) {
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (now.getDay() + 6) % 7);
  const sorted = [...items].sort((a, b) => a.mow - b.mow);
  const out = [];
  for (let week = 0; sorted.length && week < 60 && out.length < max; week++) {
    for (const { mow, title, body } of sorted) {
      const at = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + week * 7 + Math.floor(mow / 1440), 0, mow % 1440);
      const day = dayOf(at);
      if (out.length >= max || at <= now || (day >= pause.from && day <= pause.to)) continue;
      out.push({ id: baseId + out.length, title, body, extra: { path: '/' }, schedule: { at, allowWhileIdle: true } });
    }
  }
  return out;
}
