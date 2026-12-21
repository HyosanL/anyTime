import test from 'node:test'
import assert from 'node:assert/strict'
import { serviceNotice } from './service-notice.mjs'

test('operator validation uses FCM dry run with a short-lived, data-only public notice', async () => {
  const calls = []
  const messaging = { app: { options: { projectId: 'anytime-rokafa' } }, send: (...args) => calls.push(args) }
  const start = Date.now()
  await serviceNotice(messaging)
  await serviceNotice(messaging, 'publish-public-notice')
  assert.deepEqual(calls.map(([, validate]) => validate), [true, false])
  for (const [message] of calls) {
    assert.equal(message.topic, 'anytime_service_v1')
    assert.deepEqual(Object.keys(message).sort(), ['android', 'apns', 'data', 'topic'])
    assert.deepEqual(Object.keys(message.data).sort(), ['kind', 'until'])
    assert.equal(message.data.kind, 'serviceNotice')
    const until = Number(message.data.until)
    assert.ok(until >= start + 120000 && until <= Date.now() + 120000)
    assert.equal(message.android.ttl, 120000)
    assert.equal(message.apns.headers['apns-expiration'], String(Math.floor(until / 1000)))
    assert.deepEqual(message.apns.payload, { aps: { contentAvailable: true } })
  }
})

test('rejects wrong project and arbitrary content before requesting messaging', async () => {
  await assert.rejects(serviceNotice({ app: { options: { projectId: 'other' } } }), /scope/)
  await assert.rejects(serviceNotice({ app: { options: { projectId: 'anytime-rokafa' } } }, { title: 'text' }), /scope/)
})
