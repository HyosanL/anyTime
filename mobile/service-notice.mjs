// For the existing trusted operator environment only. Importing this module
// does not initialize a client, read credentials, contact FCM or deploy a trigger.
export async function serviceNotice(messaging, operation = 'validate') {
  if (messaging?.app?.options?.projectId !== 'anytime-rokafa' ||
      !['validate', 'publish-public-notice'].includes(operation)) throw Error('Invalid notice scope')
  const until = Date.now() + 120_000
  const message = {
    topic: 'anytime_service_v1',
    data: { kind: 'serviceNotice', until: String(until) },
    android: { ttl: 120_000, collapseKey: 'anytime-service' },
    apns: {
      headers: {
        'apns-push-type': 'background',
        'apns-priority': '5',
        'apns-expiration': String(Math.floor(until / 1000)),
        'apns-collapse-id': 'anytime-service'
      },
      payload: { aps: { contentAvailable: true } }
    }
  }
  return messaging.send(message, operation === 'validate')
}
