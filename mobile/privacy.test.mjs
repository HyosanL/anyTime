import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8').replaceAll('\r', '')
const android = 'mobile/android/src/release/java/'
const ios = 'ios/App/'

test('signup and recheck require an independent choice before obtaining coordinates', () => {
  assert.match(read('src/pages/Onboarding.jsx'), /if \(!accepted \|\| submitting\) return;[\s\S]*await getPosition\(\)/)
  assert.match(read('src/App.jsx'), /if \(!review \|\| !accepted \|\| busy\) return;[\s\S]*await verifyGeo\(\)/)
  assert.match(read(android + 'Access.kt'), /!accepted \|\| !SignupLocationPermission\(\)/)
  assert.match(read(android + 'Reverify.kt'), /if \(!accepted \|\| busy\) return@Button/)
  for (const path of ['src/components/LocationChoice.jsx', android + 'Reverify.kt']) {
    for (const term of ['위도·경도', '계정 삭제', '거부', '철회', '개인위치정보']) assert.ok(read(path).includes(term))
  }
})

test('app reports only use push on explicit choice and never include device metadata', async () => {
  const calls = []
  let reads = 0
  const sub = { endpoint: 'https://example.invalid/anonymous' }
  const store = new Map()
  const context = {
    crypto: globalThis.crypto,
    auth: { currentUser: { uid: 'first' } },
    localStorage: { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) },
    pushSupported: () => true,
    pushRegistration: () => context.navigator.serviceWorker.ready,
    navigator: { serviceWorker: { ready: { pushManager: { getSubscription() { reads++; return sub } } } } },
    callFn: async (_, data) => { calls.push(data); return { ok: true, data: { id: 'sample' } } },
  }
  const source = read('src/lib/feedback.js').replace(/^import .*$/gm, '').replaceAll('export ', '')
  const { submitAppReport, replyToThread } = runInNewContext(source + '\n;({submitAppReport,replyToThread})', context)
  await submitAppReport({ text: 'sample', path: 'ignore', ua: 'ignore', sw: 'ignore' })
  await replyToThread('app_report', { appReportId: 'sample' }, 'sample')
  assert.equal(reads, 0)
  assert.deepEqual(Object.keys(calls[0]), ['text', 'secret'])
  assert.match(calls[0].secret, /^[0-9a-f]{64}$/)
  assert.equal(calls[1].secret, calls[0].secret)
  context.auth.currentUser = { uid: 'second' } // 같은 기기의 다른 계정
  await replyToThread('app_report', { appReportId: 'sample' }, 'sample')
  assert.ok(!('secret' in calls.pop()))
  assert.ok(!('endpoint' in calls[1]))
  await submitAppReport({ text: 'sample', notifyReply: true })
  assert.equal(reads, 1)
  assert.equal(calls[2].endpoint, sub.endpoint)
  assert.equal(calls[2].notifyReply, true)
  const server = read('firebase/functions/src/appReport.js')
  assert.match(server, /notifyReply === true/)
  assert.doesNotMatch(server, /actorHash/)
  assert.match(read('firebase/functions/src/admin/moderationActions.js'), /const \{ ownerKey, \.\.\.x \} = d\.data\(\)/)
  assert.doesNotMatch(server, /body: t\b|\bua:|\bsw:|standalone:/)
  assert.match(read('firebase/functions/src/feedbackThreads.js'), /channel !== 'app_report' && isPushEndpoint\(endpoint\)/)
})

test('logout attempts local push and schedule removal even if the server fails', async () => {
  const removed = []
  const calls = []
  const context = {
    isNative: false,
    navigator: { serviceWorker: { getRegistration: async () => ({ pushManager: {
      getSubscription: async () => ({ endpoint: 'mock', unsubscribe: async () => removed.push('subscription') }),
    } }) } },
    localStorage: { removeItem: key => removed.push(key) },
    window: { caches: {} }, caches: { open: async () => ({ delete: key => removed.push(key) }) },
    callFn: async key => { calls.push(key); throw Error('offline') },
    setTimeout: () => {},
  }
  const source = read('src/lib/push.js').replace(/^import .*$/gm, '').replaceAll('export ', '').replaceAll('import.meta.env', '{}')
  await runInNewContext(source + '\n;detachPush()', context)
  for (const key of ['push:enabled', 'subscription', '/next-class-schedule', '/today-summary-schedule']) {
    assert.ok(removed.includes(key))
  }
  assert.deepEqual(calls, ['pushUnsubscribe', 'adminPushUnsubscribe'])
})

test('blank syllabus download and local JSON import do not bundle school records', () => {
  assert.match(read('src/components/SyllabusUpload.jsx'), /downloadCsv\('강의양식.csv', l.CSV_TEMPLATE\)/)
  for (const file of ['src/lib/syllabus.js', 'src/components/SyllabusUpload.jsx', 'src/pages/AdminStudy.jsx']) {
    assert.doesNotMatch(read(file), /buildAiBundle|AI_PROMPT|AI 대화창|AI 전달 세트/)
  }
})

test('Capacitor app and widget declare privacy reasons and disable tracking', () => {
  const project = read(ios + 'project.yml')
  for (const target of ['App', 'Widget']) {
    assert.ok(project.includes('path: ' + target + '\n'))
    const manifest = read(ios + target + '/PrivacyInfo.xcprivacy')
    assert.match(manifest, /NSPrivacyTracking<\/key>\s*<false\/>/)
    for (const reason of ['35F9.1', 'CA92.1', 'C617.1', '1C8F.1']) assert.ok(manifest.includes(reason))
  }
  assert.match(read(ios + 'App/Info.plist'), /NSLocationWhenInUseUsageDescription/)
})
