// Run the web block normalizer with synthetic inputs only. Never initialize Firebase.
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
// Both supported app targets must launch through SwiftUI. The archived Store
// app has a separate UIKit entry point that must never be linked here.
for (const [spec, entry] of [['project.yml', 'Sources/SchoolApp.swift'], ['internal.yml', 'Internal/PreviewApp.swift']]) {
  const project = read('ios/' + spec)
  assert.match(project, /INFOPLIST_KEY_UIApplicationSceneManifest_Generation: YES/)
  assert.doesNotMatch(project, /\bStore\b|UIApplicationMain/)
  assert.match(read('ios/' + entry), /@main\s+struct \w+: App [\s\S]*WindowGroup\s*\{/)
}
const { readdirSync: swiftFiles } = await import('node:fs')
for (const dir of ['Sources', 'Solo', 'Internal']) {
  for (const name of swiftFiles(new URL('ios/' + dir + '/', import.meta.url), { recursive: true })) {
    if (!name.endsWith('.swift')) continue
    const source = read('ios/' + dir + '/' + name.replaceAll('\\', '/'))
    assert.doesNotMatch(source, /UIApplicationMain|@main\s+(?:final\s+)?class/)
    if (!['SchoolApp.swift', 'PreviewApp.swift'].includes(name)) assert.doesNotMatch(source, /@main/)
  }
}
assert.match(read('android/build.gradle'), /release\.java\.srcDir\(solo \? '\.\.\/solo\/android' : '\.\.\/solo\/off'\)/)
assert.doesNotMatch(read('ios/project.yml'), /ANYTIME_SOLO/)
for (const file of ['solo/android/Solo.kt', 'ios/Solo/Solo.swift']) {
  const source = read(file)
  assert.equal(source.match(/https:\/\/[^"]+/g)?.join(), 'https://aceteam.rokafa.app/api/solo-diagnostics')
  for (const field of ['X-Ace-Consent', 'solo-v1', 'application/json', 'POST']) assert.ok(source.includes(field))
  assert.doesNotMatch(source, /Authorization|Bearer|password|username|\.token|latitude|longitude/)
  if (file.endsWith('.swift')) {
    assert.match(source, /^#if ANYTIME_SOLO && !DEBUG/)
    assert.match(source, /httpCookieStorage = nil/)
    assert.match(source, /urlCredentialStorage = nil/)
    assert.match(source, /delegate: NoRedirect\(\)/)
  } else {
    assert.match(source, /instanceFollowRedirects = false/)
    assert.match(source, /CookieHandler.getDefault\(\) != null/)
  }
}
const androidCue = read('android/src/release/java/Haptics.kt')
assert.match(androidCue, /performHapticFeedback\(effect\)/)
assert.doesNotMatch(androidCue, /IGNORE_GLOBAL_SETTING|IGNORE_VIEW_SETTING|Vibrator/)
assert.match(read('ios/Sources/Haptics.swift'), /UIApplication.shared.applicationState == .active/)
assert.match(read('ios/Sources/ChangePush.swift'), /UIApplication.openNotificationSettingsURLString/)
assert.match(read('android/src/release/java/ChangePush.kt'), /ACTION_APP_NOTIFICATION_SETTINGS/)
assert.match(read('ios/Sources/LaunchProbe.swift'), /^#if targetEnvironment\(simulator\) && !DEBUG/)
assert.match(read('ios/Sources/SchoolApp.swift'), /\.modifier\(LaunchProbe\(\)\)/)
const web = read('../src/lib/nextClass.js')
const normalizer = web.slice(web.indexOf('export function computeBlocks'), web.indexOf('// 블록 목록'))
const gap = Number(web.match(/const MERGE_GAP_MIN = (\d+)/)[1])
const compute = runInNewContext(normalizer.replace('export ', '') + '\ncomputeBlocks', {
  MERGE_GAP_MIN: gap,
  buildMyTimetable: catalog => catalog,
  parseHM: value => Number(value.slice(0, 2)) * 60 + Number(value.slice(3)),
})
const rows = JSON.parse(read('fixtures/today.json'))
const catalog = {
  periods: [
    { no: 1, startTime: '09:00', endTime: '09:50' },
    { no: 2, startTime: '11:00', endTime: '11:50' },
  ],
  mine: [
    { courseName: rows[2].subject, times: [{ dayOfWeek: 1, startPeriod: 1, endPeriod: 1, room: rows[2].room }] },
    { courseName: rows[0].subject, times: [{ dayOfWeek: 1, startPeriod: 2, endPeriod: 2, room: rows[0].room }] },
  ],
}
const custom = [rows[1], rows[3]].map(({ subject, ...rest }) => ({ title: subject, ...rest }))
const actual = JSON.parse(JSON.stringify(compute(catalog, [], custom, {})))
assert.deepEqual(actual, [rows[2], rows[0], rows[3], rows[1]])
assert.equal(actual[1].startMin - actual[0].endMin, 70)
assert.equal(actual[2].startMin, actual[1].endMin)
for (const file of ['ios/Sources/Preview.swift', 'ios/Sources/Today.swift',
  'android/src/debug/java/TodayActivity.kt', 'android/src/main/java/Today.kt']) {
  assert.doesNotMatch(read(file), /CoreLocation|CLLocation|android\.location|requestPermissions|Firebase|https?:|WebView/i)
}
assert.match(read('ios/Sources/Preview.swift'), /^#if DEBUG[\s\S]*#endif\s*$/)
assert.match(read('ios/project.yml'), /Release:\s+EXCLUDED_SOURCE_FILE_NAMES: today\.json/)
assert.match(read('android/build.gradle'), /debug\.assets\.srcDir '\.\.\/fixtures'/)

for (const root of ['android/src', 'ios/Sources', 'ios/Widget']) {
  const { readdirSync } = await import('node:fs')
  const files = readdirSync(new URL(root + '/', import.meta.url), { recursive: true })
  for (const file of files.filter(path => /\.(kt|swift|xml)$/.test(path))) {
    const contents = read(root + '/' + file.replaceAll('\\', '/'))
    assert.doesNotMatch(contents, /rokafa\.app|WebView|androidbrowserhelper|serviceWorker|localStorage/i, file)
    if (!/Reverify\.(swift|kt)$|AndroidManifest\.xml$/.test(file)) {
      assert.doesNotMatch(contents, /CLLocationManager|LocationManager|requestWhenInUseAuthorization|ACCESS_FINE_LOCATION/, file)
    }
  }
}
assert.doesNotMatch(read('android/src/debug/AndroidManifest.xml') + read('android/src/main/AndroidManifest.xml'),
  /INTERNET|ACCESS_\w+_LOCATION|POST_NOTIFICATIONS/)
const manifest = read('android/src/release/AndroidManifest.xml')
assert.match(manifest, /android\.permission\.POST_NOTIFICATIONS/)
assert.match(manifest, /android:name="\.ChangeService" android:exported="false"/)
assert.match(manifest, /firebase_messaging_auto_init_enabled" android:value="false"/)
assert.match(read('ios/Member.plist'), /FirebaseMessagingAutoInitEnabled<\/key><false\/>/)
assert.match(read('ios/Member.entitlements'), /aps-environment/)
assert.match(read('ios/Sources/Member.swift'), /TabView\(selection:/)
assert.match(read('android/src/release/java/MemberActivity.kt'), /NavigationBarItem\(selected = tab == index/)
assert.match(manifest, /android:name="\.TimeWidget" android:exported="false"/)
assert.match(read('android/src/release/res/xml/today_provider.xml'), /@layout\/today_widget/)
assert.match(read('android/src/release/java/Quick.kt'), /copy\.encode\(true\)/)
assert.match(read('ios/project.yml'), /target: ScheduleWidget\s+embed: true/)
assert.match(read('ios/Shared.entitlements'), /group\.app\.rokafa\.anytime/)
assert.match(read('ios/Sources/Quick.swift'), /\.completeFileProtection/)
assert.doesNotMatch(read('ios/Widget/ScheduleWidget.swift'), /\.subject|\.room|URLSession|MemberAPI|\.token/)
assert.doesNotMatch(read('android/src/release/java/Quick.kt').split('class TimeWidget')[1], /\.subject|\.room|MemberApi|\.token/)
assert.match(manifest, /<receiver\s+android:name="\.ReminderReceiver"\s+android:exported="false"/)
assert.doesNotMatch(manifest, /SCHEDULE_EXACT_ALARM|USE_EXACT_ALARM|ACCESS_BACKGROUND_LOCATION/)
for (const path of ['ios/Sources/Access.swift', 'ios/Sources/Reminder.swift', 'ios/Sources/Library.swift', 'ios/Sources/Courses.swift', 'ios/Sources/Attachment.swift']) {
  assert.match(read(path), /^#if !DEBUG[\s\S]*#endif\s*$/)
}
assert.doesNotMatch(read('android/build.gradle'), /browserhelper/)
assert.match(read('android/build.gradle'), /preReleaseBuild.*dependsOn releaseCheck/)
assert.match(read('ios/project.yml'), /release\.mjs" ios/)
const exports = read('../firebase/functions/index.js')
for (const fn of ['mobileLibrary', 'mobileToday', 'signup', 'recoverMobileAccount', 'issueMobileRecovery',
  'deleteMobileAccount', 'setMobileSharing', 'geoVerify', 'editMobileClass', 'createPost', 'createComment',
  'boardReact', 'deletePost', 'deleteComment', 'createReview', 'deleteReview', 'reportReview']) assert.ok(exports.includes(fn), 'Missing function ' + fn)
for (const path of ['ios/Sources/Member.swift', 'android/src/main/java/MemberApi.kt']) {
  const source = read(path)
  assert.match(source, /identitytoolkit\.googleapis\.com\/v1\/accounts:signInWithPassword/)
  assert.match(source, /cloudfunctions\.net\/mobileToday/)
  assert.match(source, /cloudfunctions\.net\/geoVerify/)
  for (const name of ['editMobileClass', 'setMobileSharing', 'deleteMobileAccount']) {
    assert.ok(source.includes('cloudfunctions.net/' + name), path + ' missing ' + name)
  }
  for (const name of ['setNativePush', 'mobileLibrary', 'createPost', 'createComment', 'boardReact', 'deletePost', 'deleteComment', 'createReview', 'deleteReview', 'reportReview', 'signup', 'issueMobileRecovery', 'recoverMobileAccount']) {
    assert.ok(source.includes('"' + name + '"'), path + ' missing ' + name)
  }
  assert.doesNotMatch(source, /refreshToken|console\.log|println\(|print\(/)
}
console.log('Web block parity, native endpoints, preview and location isolation passed')
