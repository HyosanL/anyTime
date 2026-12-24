import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { readOnce, forgetReads, snapshot, restore } from '../src/lib/scheduleReads.js'

const account = (uid, login = 'first') => ({ uid, metadata: { lastSignInTime: login } })
const source = file => readFileSync(new URL('../src/lib/' + file, import.meta.url), 'utf8')
  .replace(/^import .*$/gm, '').replaceAll('export ', '')
const helpers = { readOnce, forgetReads, snapshot, restore }

test('home, next class and daily summary share three pending reads instead of nine', async () => {
  const auth = { currentUser: account('sample') }
  let reads = 0
  const context = {
    ...helpers, auth, db: {}, collection: (...args) => args.at(-1), query: x => x, orderBy: () => 0,
    kvSet: async () => {}, localStorage: { getItem: () => null, setItem: () => {} },
    getDocs: async path => {
      reads++
      return { docs: [{ id: path, data: () => ({ title: 'Demo', year: 2026 }) }] }
    },
  }
  const { listTimetables, listEntries } = runInNewContext(source('timetable.js') + '\n;({listTimetables,listEntries})', context)
  const custom = runInNewContext(source('customClass.js') + '\n;listCustomClasses', context)
  const open = () => Promise.all([listTimetables(), listEntries('one'), custom('sample', 'one')])
  const results = await Promise.all([open(), open(), open()])
  assert.equal(reads, 3)
  for (const [, entries, personal] of results) {
    assert.equal(entries[0].sectionId, 'entries')
    assert.equal(personal[0].title, 'Demo')
  }
  await open()
  assert.equal(reads, 6)
  assert.equal((await custom('other', 'one')).length, 0)
  assert.equal(reads, 6)
})

test('late response cannot populate the next login or remove its pending request', async () => {
  const auth = { currentUser: account('sample') }
  let finish
  const old = readOnce(auth, 'table', () => new Promise(resolve => { finish = resolve }))
  await Promise.resolve()
  auth.currentUser = account('sample', 'second')
  const current = readOnce(auth, 'table', async () => ['new'])
  finish(['old'])
  await assert.rejects(old)
  assert.deepEqual(await current, ['new'])
  const cancelled = readOnce(auth, 'table', async () => ['stale'])
  forgetReads()
  await assert.rejects(cancelled)
  auth.currentUser = null
  await assert.rejects(readOnce(auth, 'table', async () => []))
})

test('offline snapshots reject anonymous, previous, unscoped, expired or future saves', () => {
  const user = account('sample')
  const cached = snapshot(user, ['demo'], 10)
  assert.deepEqual(restore(user, cached, 11), ['demo'])
  for (const other of [null, account('other'), account('sample', 'second')]) {
    assert.deepEqual(restore(other, cached, 11), [])
  }
  assert.deepEqual(restore(user, ['legacy'], 11), [])
  assert.deepEqual(restore(user, cached, 9), [])
  assert.deepEqual(restore(user, cached, 86400010), [])
})

test('empty timetable check requests at most one entry and one custom class per table', async () => {
  const limits = []
  const api = runInNewContext(source('timetable.js') + '\n;findEmptyTimetables', {
    ...helpers, auth: { currentUser: account('sample') }, db: {},
    collection: (...args) => args.at(-2), limit: n => n,
    query: (table, count) => { limits.push(count); return table },
    getDocs: async table => ({ empty: table === 'empty' }),
  })
  assert.deepEqual([...await api(['empty', 'filled', 'filled'])], ['empty'])
  assert.deepEqual(limits, [1, 1, 1, 1])
})

test('one alert calculation for two formats, failure never becomes an empty schedule', async () => {
  const code = source('nextClass.js')
  let calls = 0
  const blocks = runInNewContext(code.match(/function alertBlocks[^]*?\n}/)[0] + '\nalertBlocks', {
    auth: { currentUser: account('alerts') }, readOnce,
    getCatalog: async () => ++calls === 1 ? {} : null,
    currentSemester: () => ({ year: 2026, term: 1 }),
    listTimetables: async () => [{ isPrimary: true, year: 2026, term: 1, id: 'demo' }],
    listEntries: async () => [], listCustomClasses: async () => [],
    computeBlocks: () => 'computed',
  })
  assert.deepEqual(await Promise.all([blocks(), blocks()]), ['computed', 'computed'])
  assert.equal(calls, 1)
  await assert.rejects(blocks())
})

test('legacy community pushes cannot expose posts or reasons on a lock screen', async () => {
  const script = readFileSync(new URL('../public/push-sw.js', import.meta.url), 'utf8')
  const shown = []
  const show = runInNewContext(script.slice(script.indexOf('async function showPush'), script.indexOf('\n}', script.indexOf('async function showPush')) + 2) + '\nshowPush', {
    self: { clients: { matchAll: async () => [] }, registration: { showNotification: (...args) => shown.push(args) } },
    inQuietHours: () => true, dndConfig: async () => ({}),
  })
  for (const kind of ['hot', 'comment', 'reply']) {
    await show({ kind, title: 'SECRET', body: 'SECRET', board: 'SECRET', path: '//example.invalid' })
  }
  assert.equal(shown.length, 3)
  assert.doesNotMatch(JSON.stringify(shown), /SECRET|example.invalid/)
})
