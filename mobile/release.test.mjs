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
