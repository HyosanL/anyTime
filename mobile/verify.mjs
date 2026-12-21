// Run the web block normalizer with synthetic inputs only. Never initialize Firebase.
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
// Read the Capacitor sources without running config, loading Firebase or touching generated resources.
const ios = file => read('../ios/App/' + file)
const project = ios('project.yml')
const config = read('../capacitor.config.js')
assert.match(config, /webDir:\s*['"]dist['"]/)
assert.match(config, /appId:\s*['"]app\.rokafa\.anytime['"]/)
assert.doesNotMatch(config, /\bserver\s*:\s*\{[^}]*\burl\s*:/)
assert.match(project, /path: App\/public\s+type: folder/)
assert.match(project, /package: CapApp-SPM/)
assert.match(project, /target: TodayWidget\s+embed: true/)
assert.doesNotMatch(project, /mobile\/ios|ANYTIME_SOLO/)
assert.match(ios('App/App.swift'), /@main\s+struct \w+: App[\s\S]*WindowGroup\s*\{\s*CapacitorView\(\)/)
assert.match(ios('App/CapacitorView.swift'), /CAPBridgeViewController\s*\{\s*BridgeController\(\)/)
assert.match(ios('App/WidgetBridge.swift'), /registerPluginInstance\(WidgetBridgePlugin\(\)\)/)
assert.match(ios('Widget/TodayWidget.swift'), /@main\s+struct TodayWidget: Widget/)
assert.doesNotMatch(ios('Widget/TodayWidget.swift'), /URLSession|\.token\b/)
assert.match(ios('App/Info.plist'), /UIApplicationSceneManifest/)
assert.match(ios('App/Info.plist'), /FirebaseMessagingAutoInitEnabled<\/key>\s*<false\/>/)
assert.match(ios('App/App.entitlements'), /aps-environment/)
for (const file of ['App/App.entitlements', 'Widget/Widget.entitlements'])
  assert.match(ios(file), /group\.app\.rokafa\.anytime/)
assert.match(read('../src/lib/native.js'), /WidgetBridge\.save\(/)
assert.match(read('android/build.gradle'), /release\.java\.srcDir\(solo \? '\.\.\/solo\/android' : '\.\.\/solo\/off'\)/)
{
  const source = read('solo/android/Solo.kt')
  assert.equal(source.match(/https:\/\/[^"]+/g)?.join(), 'https://aceteam.rokafa.app/api/solo-diagnostics')
  for (const field of ['X-Ace-Consent', 'solo-v1', 'application/json', 'POST']) assert.ok(source.includes(field))
  assert.doesNotMatch(source, /Authorization|Bearer|password|username|\.token|latitude|longitude/)
  assert.match(source, /instanceFollowRedirects = false/)
  assert.match(source, /CookieHandler.getDefault\(\) != null/)
}
const androidCue = read('android/src/release/java/Haptics.kt')
assert.match(androidCue, /performHapticFeedback\(effect\)/)
assert.doesNotMatch(androidCue, /IGNORE_GLOBAL_SETTING|IGNORE_VIEW_SETTING|Vibrator/)
assert.match(read('android/src/release/java/ChangePush.kt'), /ACTION_APP_NOTIFICATION_SETTINGS/)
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
for (const file of ['android/src/debug/java/TodayActivity.kt', 'android/src/main/java/Today.kt']) {
  assert.doesNotMatch(read(file), /CoreLocation|CLLocation|android\.location|requestPermissions|Firebase|https?:|WebView/i)
}
assert.match(read('android/build.gradle'), /debug\.assets\.srcDir '\.\.\/fixtures'/)

{
  const root = 'android/src'
  const { readdirSync } = await import('node:fs')
  const files = readdirSync(new URL(root + '/', import.meta.url), { recursive: true })
  for (const file of files.filter(path => /\.(kt|xml)$/.test(path))) {
    const contents = read(root + '/' + file.replaceAll('\\', '/'))
    assert.doesNotMatch(contents, /rokafa\.app|WebView|androidbrowserhelper|serviceWorker|localStorage/i, file)
    if (!/Reverify\.kt$|AndroidManifest\.xml$/.test(file)) {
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
assert.match(read('android/src/release/java/MemberActivity.kt'), /NavigationBarItem\(selected = tab == index/)
assert.match(manifest, /android:name="\.TimeWidget" android:exported="false"/)
assert.match(read('android/src/release/res/xml/today_provider.xml'), /@layout\/today_widget/)
assert.match(read('android/src/release/java/Quick.kt'), /copy\.encode\(true\)/)
assert.doesNotMatch(read('android/src/release/java/Quick.kt').split('class TimeWidget')[1], /\.subject|\.room|MemberApi|\.token/)
assert.match(manifest, /<receiver\s+android:name="\.ReminderReceiver"\s+android:exported="false"/)
assert.doesNotMatch(manifest, /SCHEDULE_EXACT_ALARM|USE_EXACT_ALARM|ACCESS_BACKGROUND_LOCATION/)
assert.doesNotMatch(read('android/build.gradle'), /browserhelper/)
assert.match(read('android/build.gradle'), /preReleaseBuild.*dependsOn releaseCheck/)
const exports = read('../firebase/functions/index.js')
for (const fn of ['mobileLibrary', 'mobileToday', 'signup', 'recoverMobileAccount', 'issueMobileRecovery',
  'deleteMobileAccount', 'setMobileSharing', 'geoVerify', 'editMobileClass', 'createPost', 'createComment',
  'boardReact', 'deletePost', 'deleteComment', 'createReview', 'deleteReview', 'reportReview']) assert.ok(exports.includes(fn), 'Missing function ' + fn)
{
  const path = 'android/src/main/java/MemberApi.kt'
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
console.log('Capacitor app and widget, web block parity, Android endpoints, preview and location isolation passed')
