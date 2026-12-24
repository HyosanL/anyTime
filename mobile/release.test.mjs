import test from 'node:test'
import assert from 'node:assert/strict'
import { validateRelease } from './release.mjs'

for (const platform of ['android']) {
  const settings = { CONFIGURATION: 'Release', ANYTIME_MEMBER_PROJECT: 'synthetic-local',
    ANYTIME_EXPECTED_PROJECT: 'synthetic-local', ANYTIME_MEMBER_CLIENT: 'test-only-'.repeat(4) }
  test(platform + ' normal builds fail closed without matching settings', () => {
    assert.match(validateRelease(platform, settings), /passed/)
    for (const patch of [{ ANYTIME_MEMBER_CLIENT: '' }, { ANYTIME_MEMBER_CLIENT: '$(UNSET)' },
      { ANYTIME_MEMBER_PROJECT: 'https://invalid' }, { ANYTIME_EXPECTED_PROJECT: '' },
      { ANYTIME_EXPECTED_PROJECT: 'wrong-project' }, { ANYTIME_INSPECT_ONLY: 'YES' },
      { ANYTIME_MEMBER_PROJECT: 'demo-local', ANYTIME_EXPECTED_PROJECT: 'demo-local' }]) {
      assert.throws(() => validateRelease(platform, { ...settings, ...patch }))
    }
  })
  test(platform + ' inspection mode is empty and unsigned', () => {
    const inspect = { ANYTIME_INSPECT_ONLY: 'YES', CONFIGURATION: 'Release', ACTION: 'build',
      CODE_SIGNING_ALLOWED: 'NO', ANYTIME_UNSIGNED: 'YES' }
    assert.match(validateRelease(platform, inspect), /inspection only/)
    assert.throws(() => validateRelease(platform, { ...inspect, CODE_SIGNING_ALLOWED: 'YES', ANYTIME_UNSIGNED: 'NO' }))
  })
}

test('Android version and root Capacitor app and widget share the intended release identifiers', async () => {
  const { readFileSync } = await import('node:fs')
  const read = file => readFileSync(new URL(file, import.meta.url), 'utf8')
  const android = read('../android/app/build.gradle')
  assert.match(android, /applicationId "app\.rokafa\.anytime"/)
  assert.match(android, /versionCode 26\b/)
  assert.match(read('android/play/check-capacitor.ps1'), /versionCode='26'/)
  const project = read('../ios/App/project.yml')
  assert.match(project, /PRODUCT_BUNDLE_IDENTIFIER: app\.rokafa\.anytime\s/)
  assert.match(project, /PRODUCT_BUNDLE_IDENTIFIER: app\.rokafa\.anytime\.schedule\s/)
  const builds = [...project.matchAll(/CURRENT_PROJECT_VERSION:\s*(\d+)/g)].map(m => Number(m[1]))
  assert.ok(builds.length && builds.every(n => n === 26))
  assert.match(project, /MARKETING_VERSION: 1\.0\.0\b/)
  assert.match(android, /versionName "1\.0\.0"/)
  assert.throws(() => validateRelease('ios', {}), /Android only/)
})

test('only the current internal member build accepts the reviewed file origin', () => {
  const member = { CONFIGURATION: 'Release', ANYTIME_MEMBER_MODE: 'existing-v1',
    ANYTIME_EXPECTED_PROJECT: 'anytime-rokafa', ANYTIME_MEMBER_PROJECT: 'anytime-rokafa',
    ANYTIME_MEMBER_CLIENT: 'mock-only-'.repeat(4), ANYTIME_MEMBER_FILE_ORIGIN: 'https://anytime.rokafa.app' }
  for (const os of ['android']) {
    assert.match(validateRelease(os, member), /passed/)
    for (const origin of ['', 'http://anytime.rokafa.app', member.ANYTIME_MEMBER_FILE_ORIGIN + '.invalid', member.ANYTIME_MEMBER_FILE_ORIGIN + '/other']) {
      assert.throws(() => validateRelease(os, { ...member, ANYTIME_MEMBER_FILE_ORIGIN: origin }))
    }
    assert.throws(() => validateRelease(os, { ...member, ANYTIME_MEMBER_MODE: 'native-v1' }))
    assert.throws(() => validateRelease(os, { ...member, ANYTIME_EXPECTED_PROJECT: 'wrong-project' }))
  }
})
