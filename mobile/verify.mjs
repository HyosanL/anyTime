// Run the web block normalizer with synthetic inputs only. Never initialize Firebase.
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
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
console.log('Web block parity and preview isolation checks passed')
