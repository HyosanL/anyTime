import test from 'node:test'
import assert from 'node:assert/strict'
import { validateRelease } from './release.mjs'

for (const platform of ['android', 'ios']) {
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
    if (platform === 'ios') assert.throws(() => validateRelease(platform, { ...inspect, ACTION: 'install' }))
  })
}

test('Android 4 and iOS 5 match their release settings and iOS widget and exports locally for internal testing only', async () => {
  const { readFileSync } = await import('node:fs')
  const read = file => readFileSync(new URL(file, import.meta.url), 'utf8')
  assert.match(read('android/build.gradle'), /versionCode 4\b/)
  assert.equal(read('ios/project.yml').match(/CURRENT_PROJECT_VERSION: 5\b/g)?.length, 2)
  const plist = read('ios/TestFlightInternal.plist')
  assert.match(plist, /destination<\/key><string>export<\/string>/)
  assert.match(plist, /testFlightInternalTestingOnly<\/key><true\/>/)
  assert.match(plist, /manageAppVersionAndBuildNumber<\/key><false\/>/)
  assert.doesNotMatch(plist, /<string>upload<\/string>/)
})

test('only the current internal member build accepts the reviewed file origin', () => {
  const member = { CONFIGURATION: 'Release', ANYTIME_MEMBER_MODE: 'existing-v1',
    ANYTIME_EXPECTED_PROJECT: 'anytime-rokafa', ANYTIME_MEMBER_PROJECT: 'anytime-rokafa',
    ANYTIME_MEMBER_CLIENT: 'mock-only-'.repeat(4), ANYTIME_MEMBER_FILE_ORIGIN: 'https://anytime.rokafa.app' }
  for (const os of ['ios', 'android']) {
    assert.match(validateRelease(os, member), /passed/)
    for (const origin of ['', 'http://anytime.rokafa.app', member.ANYTIME_MEMBER_FILE_ORIGIN + '.invalid', member.ANYTIME_MEMBER_FILE_ORIGIN + '/other']) {
      assert.throws(() => validateRelease(os, { ...member, ANYTIME_MEMBER_FILE_ORIGIN: origin }))
    }
    assert.throws(() => validateRelease(os, { ...member, ANYTIME_MEMBER_MODE: 'native-v1' }))
    assert.throws(() => validateRelease(os, { ...member, ANYTIME_EXPECTED_PROJECT: 'wrong-project' }))
  }
})
