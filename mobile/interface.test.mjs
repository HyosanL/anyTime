import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = file => readFileSync(new URL(file, import.meta.url), 'utf8')
const ios = source('ios/Sources/Member.swift')
const android = source('android/src/release/java/MemberActivity.kt')
const tabBar = source('../src/components/TabBar.jsx')
const tabs = [...tabBar.matchAll(/label: '([^']+)', icon: '([^']+)'/g)]
const original = source('../src/pages/Login.jsx')

test('the five member destinations keep the web order and Android line artwork', () => {
  assert.equal(tabs.length, 5)
  const iosTabs = ios.slice(ios.indexOf('TabView(selection:'), ios.indexOf('.onChange(of: tab)'))
  const androidTabs = android.slice(android.indexOf('val items = if (api.existing)'))
  for (const sourceText of [iosTabs, androidTabs]) {
    let previous = -1
    for (const [, title] of tabs) {
      const position = sourceText.indexOf('"' + title + '"', previous + 1)
      assert.ok(position > previous, title)
      previous = position
    }
  }
  for (const [, , icon] of tabs) {
    const path = source('../src/components/Icon.jsx').match(new RegExp(icon + ": '([^']+)'"))[1]
    assert.ok(source('android/src/release/res/drawable/nav_' + icon + '.xml').includes(path))
  }
  assert.match(android, /NavigationBarItem/)
  assert.match(ios, /navigationTitle\("시간표"\)/)
})

test('member sign-in retains the brand, field labels and account entry points', () => {
  for (const text of ['다시 만나서 반가워요. 로그인하세요.', '아이디', '비밀번호', '로그인', '가입하기', '애타는 어떤 앱인가요?']) {
    for (const page of [original, ios, android]) assert.ok(page.includes(text), text)
  }
  assert.match(ios, /scrollDismissesKeyboard/)
  assert.match(android, /safeDrawingPadding\(\).imePadding\(\)/)
})

test('both native grids include the web palette names and all ten swatches in order', () => {
  const rows = source('../src/lib/palettes.js').split('\n').filter(line => line.includes("key: '") && line.includes('colors: ['))
  assert.equal(rows.length, 34)
  for (const file of ['android/src/main/java/WeeklyGrid.kt', 'ios/Sources/WeeklyGrid.swift']) {
    const grid = source(file)
    for (const row of rows) {
      const name = row.match(/label:\s*'([^']+)'/)[1]
      const line = grid.split('\n').find(s => s.includes('GridStyle(') && s.includes('"' + name + '"'))
      assert.ok(line, name)
      const rgb = [...line.matchAll(/0x(?:FF)?([a-f0-9]{6})/g)].map(match => match[1])
      assert.deepEqual(rgb, [...row.matchAll(/#([a-f0-9]{6})/g)].map(match => match[1]))
    }
  }
})

test('directory reads require current membership and stay out of the login screen', () => {
  for (const file of ['android/src/main/java/MemberApi.kt', 'ios/Sources/Member.swift']) {
    const code = source(file)
    assert.match(code.slice(code.indexOf('fun campusReads') >= 0 ? code.indexOf('fun campusReads') : code.indexOf('func campusCatalog')).split('existingImage')[0], /authorize\(\)/)
  }
  assert.match(ios, /private func logout\(\) \{\s*CampusDirectory.clear\(\)/)
  assert.match(android, /member != null && api.existing && tab in listOf\(1, 4, 5\)/)
})

test('weekly tools and study links follow the original home page', () => {
  const home = source('../src/pages/Home.jsx')
  const tools = ['이미지 저장', '친구', '색상', '직접 추가']
  for (const page of [home, source('android/src/main/java/WeeklyGrid.kt'), source('ios/Sources/WeeklyGrid.swift')]) {
    let offset = -1
    for (const label of tools) {
      const next = page.indexOf(label, offset + 1)
      assert.ok(next > offset, label)
      offset = next
    }
  }
  for (const page of [home, ios, android]) {
    for (const label of ['내 이수과정', '학점·과락 계산']) assert.ok(page.includes(label))
  }
  for (const page of [ios, android]) assert.doesNotMatch(page, /WebView/)
})
