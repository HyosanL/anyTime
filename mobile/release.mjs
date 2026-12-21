// Offline configuration check only. Do not print endpoint settings or client keys.
import { pathToFileURL } from 'node:url'

export function validateRelease(platform, env) {
  const project = env.ANYTIME_MEMBER_PROJECT || ''
  const client = env.ANYTIME_MEMBER_CLIENT || ''
  const expected = env.ANYTIME_EXPECTED_PROJECT || ''
  const apple = platform === 'ios'
  if (!apple && platform !== 'android') throw Error('Specify android or ios')
  if (apple && env.CONFIGURATION !== 'Release') throw Error('Expected Release configuration')
  const mode = env.ANYTIME_MEMBER_MODE || 'native-v1'
  const origin = env.ANYTIME_MEMBER_FILE_ORIGIN || ''
  if (!['native-v1', 'existing-v1'].includes(mode)) throw Error('Unknown member mode')
  if (mode === 'existing-v1' && (origin !== 'https://anytime.rokafa.app' || project !== 'anytime-rokafa'))
    throw Error('Expected the reviewed internal attachment origin and project')
  if (mode !== 'existing-v1' && origin) throw Error('Temporary origin is internal only')
  if (env.ANYTIME_INSPECT_ONLY === 'YES') {
    if (project || client || expected) throw Error('Remove member configuration before offline inspection')
    if (apple ? env.CODE_SIGNING_ALLOWED !== 'NO' || env.ACTION !== 'build'
              : env.ANYTIME_UNSIGNED !== 'YES') throw Error('Inspection requires an unsigned build')
    return 'Unsigned offline inspection only'
  }
  if (env.ANYTIME_INSPECT_ONLY && env.ANYTIME_INSPECT_ONLY !== 'NO') throw Error('Unknown inspection setting')
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project) || /^(demo-|example-|placeholder)/.test(project))
    throw Error('Missing or invalid member project')
  if (expected !== project) throw Error('Member project does not match the independently approved project')
  if (!/^[A-Za-z0-9_-]{30,128}$/.test(client) || /^(placeholder|example|dummy)/i.test(client))
    throw Error('Missing or invalid public client setting')
  return 'Release settings passed offline checks. Live service verification is separate.'
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(validateRelease(process.argv[2], process.env)) }
  catch (error) { console.error(error.message); process.exitCode = 1 }
}
