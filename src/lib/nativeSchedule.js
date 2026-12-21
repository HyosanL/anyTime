// 주간 분값(월 00:00 = 0) → Capacitor 매주 반복 알림. 플러그인 의존이 없어 node 로 검사한다.
export function weeklyNotifications(baseId, items) {
  return items.map(({ mow, title, body }, i) => ({
    id: baseId + i,
    title,
    body,
    extra: { path: '/' },
    schedule: {
      // Capacitor 요일은 1=일요일
      on: { weekday: ((Math.floor(mow / 1440) + 1) % 7) + 1, hour: Math.floor((mow % 1440) / 60), minute: mow % 60 },
      allowWhileIdle: true,
    },
  }));
}
