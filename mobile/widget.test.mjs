import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const swift = source('ios/App/Shared/Schedule.swift') + source('ios/App/Widget/TodayWidget.swift');
const android = source('android/app/src/main/java/app/rokafa/anytime/TimeWidget.java');

test('WidgetKit keeps the installed kind and exposes time-only Lock Screen families', () => {
  assert.match(swift,/StaticConfiguration\(kind: "AnyTimeSchedule"/);
  for (const family of ['systemSmall','systemLarge','accessoryCircular','accessoryRectangular','accessoryInline']) {
    assert.ok(swift.split('.supportedFamilies(')[1].includes('.'+family));
  }
  const accessory = swift.split('private var accessory: some View')[1].split('private var home: some View')[0];
  assert.doesNotMatch(accessory,/\.subject|\.room|\.detail/);
  assert.match(swift,/\.privacySensitive\(\)/);
  assert.match(swift,/exams \? \$0\.date == todayKey : \$0\.day == day/);
  assert.match(swift,/source\.filter.*startKey.*endKey/);
  assert.match(swift,/mode == "exams"/);
  assert.match(swift,/family == \.systemLarge && entry\.weekStart != nil \{ week \} else \{ home \}/);
  assert.match(swift,/lanes\(entry\.weekBlocks/);
  assert.match(swift,/entry\.weekBlocks = week/);
  assert.match(swift,/nextExam/);
  assert.match(swift,/content\.privacySensitive/);
  assert.match(swift,/first\.remaining/);
  assert.match(swift,/\[block.startMin, block.endMin\]/);
  assert.match(swift,/date < saved.expires/);
  assert.match(swift,/\$0.endMin > minute/);
  assert.match(swift,/Asia\/Seoul/);
  assert.doesNotMatch(swift,/URLSession|Timer\.scheduledTimer/);
});

test('Android live notification hides subjects on a locked screen and never polls', () => {
  const panel = android.split('private static void panel(')[1].split('private static WidgetSchedule read')[0];
  assert.match(android,/prefs.getString\(PANEL, ""\)/);
  assert.match(panel,/VISIBILITY_PRIVATE\)\.setPublicVersion\(hidden\)/);
  const hidden = panel.split('Notification hidden =')[1].split(';')[0];
  assert.doesNotMatch(hidden,/\btitle\b|\btext\b|\bbig\b|\.room|WidgetSchedule\.(name|where)/);
  assert.match(panel,/setChronometerCountDown\(true\)/);
  assert.match(panel,/setLocalOnly\(true\)/);
  assert.match(panel,/setTimeoutAfter/);
  assert.match(android,/WidgetSchedule schedule = read\(saved, now\)/);
  assert.match(android,/setImageViewBitmap\(R.id.widget_week,/);
  assert.match(android,/setContentDescription\(R.id.widget_week,/);
  assert.match(android,/alarms.set\(AlarmManager.RTC,/);
  // 위젯만 켠 기기는 깨우지 않는다.
  assert.match(android,/else if \(!panel\) alarms.set\(AlarmManager.RTC,/);
  assert.doesNotMatch(android,/setRepeating|startForegroundService/);
  assert.match(source('android/app/src/main/res/xml/today_widget_info.xml'),/updatePeriodMillis="0"/);
  assert.match(source('android/app/src/main/java/app/rokafa/anytime/MainActivity.java'),/registerOnSharedPreferenceChangeListener/);
});
