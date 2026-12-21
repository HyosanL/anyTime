import { getMessaging } from 'firebase-admin/messaging';

// public/push-sw.js 의 제목 규칙과 같게: 게시글 원문은 잠금 화면에 싣지 않는다.
const SERVER_TEXT = ['correction', 'auto_correction', 'report_deleted', 'app_report', 'app_report_reply', 'feedback_reply', 'feedback_question', 'test'];
export function fcmMessage(msg, endpoint) {
  const own = SERVER_TEXT.includes(msg.kind);
  const title = own ? (msg.title || '🔔 애타 알림')
    : msg.kind === 'hot' ? '🔥 인기글이 나왔어요' : msg.kind === 'reply' ? '새 답글이 있습니다' : '새 댓글이 있습니다';
  const path = msg.path || (msg.post_id ? `/board/post/${msg.post_id}` : '/');
  const tag = `${msg.kind || 'push'}-${msg.post_id || ''}`;
  const sound = msg.quiet ? {} : { sound: 'default' };
  return {
    token: endpoint.slice(4),
    notification: { title, body: own ? (msg.body || '') : '앱에서 확인해 주세요.' },
    data: { path },
    android: { priority: 'high', notification: { tag } },
    apns: { headers: { 'apns-collapse-id': tag.slice(0, 64) }, payload: { aps: sound } },
  };
}

async function dropToken(endpoint) {
  const [{ db }, { subscriptionId }] = await Promise.all([import('./context.js'), import('./pushEndpoint.js')]);
  await db.collection('pushSubscriptions').doc(subscriptionId(endpoint)).delete();
  const admins = await db.collection('adminPushSubscriptions').where('endpoint', '==', endpoint).get();
  await Promise.all(admins.docs.map(d => d.ref.delete()));
}

async function sendFcm(payload, targets, results, messaging, drop) {
  for (let i = 0; i < targets.length; i += 500) {
    const batch = targets.slice(i, i + 500);
    try {
      const { responses } = await messaging().sendEach(batch.map(t => fcmMessage(payload, t.endpoint)));
      await Promise.all(responses.map(async (r, n) => {
        const { endpoint } = batch[n];
        const gone = r.error?.code === 'messaging/registration-token-not-registered';
        results.set(endpoint, { endpoint, status: r.success ? 201 : gone ? 410 : 0 });
        if (gone) await drop(endpoint);
      }));
    } catch {
      console.error('[pushFanout] fcm batch failed');
    }
  }
}

// The Pages sender accepts at most 30 recipients per request. Bound both
// concurrent network work and the time spent waiting for one slow batch.
const MAX_BATCH = 30;
const PARALLEL = 3;

export async function pushFanout(fanoutUrl, fanoutSecret, payload, targets, { sync = false, send = fetch, messaging = getMessaging, drop = dropToken } = {}) {
  // Deduplicate only within this event. A later event may target the same device.
  const latest = new Map();
  for (const target of targets) {
    if (typeof target?.endpoint === 'string' && target.endpoint && target.auth && target.p256dh) {
      latest.set(target.endpoint, target);
    }
  }
  const native = [...latest.values()].filter(t => t.endpoint.startsWith('fcm:'));
  const unique = [...latest.values()].filter(t => !t.endpoint.startsWith('fcm:'));
  const results = new Map();
  if (native.length) await sendFcm(payload, native, results, messaging, drop);
  let cursor = 0;
  async function worker() {
    while (cursor < unique.length) {
      const batch = unique.slice(cursor, cursor + MAX_BATCH);
      cursor += MAX_BATCH;
      try {
        const response = await send(fanoutUrl, {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(sync ? 20000 : 8000),
          headers: { 'Content-Type': 'application/json', 'X-Push-Secret': fanoutSecret },
          body: JSON.stringify({ ...payload, targets: batch, ...(sync ? { sync: true } : {}) }),
        });
        if (!response.ok) console.error('[pushFanout] rejected', response.status);
        if (sync && response.ok) {
          const data = await response.json();
          if (!Array.isArray(data?.results)) continue;
          const allowed = new Set(batch.map(t => t.endpoint));
          for (const item of data.results) {
            if (allowed.has(item?.endpoint) && Number.isInteger(item.status)) results.set(item.endpoint, item);
          }
        } else {
          await response.body?.cancel();
        }
      } catch {
        // Do not retry a potentially accepted notification or log endpoint details.
        console.error('[pushFanout] batch failed');
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(PARALLEL, Math.ceil(unique.length / MAX_BATCH)) }, worker));
  if (sync) return targets.map(t => results.get(t?.endpoint) ?? { endpoint: t?.endpoint, status: 0 });
}
