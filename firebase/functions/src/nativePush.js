import { onCall } from 'firebase-functions/v2/https';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { auth, db, requireAuth, invalid } from './lib/context.js';
import { callable } from './lib/opts.js';
import { requireActive, isGeoExpired } from './lib/geoGate.js';
import { assertUnderLimit } from './lib/rateLimit.js';
import { verifySession } from './mobileToday.js';

export function registration(data, claims, now) {
  if (typeof data?.session !== 'string' || !/^[a-f0-9]{32}$/.test(data.session) ||
      Object.keys(data).some(k => !['session', 'device'].includes(k))) invalid('알림 설정을 확인해 주세요.');
  if (!('device' in data)) return null;
  if (typeof data.device !== 'string' || !/^[A-Za-z0-9:_-]{30,4096}$/.test(data.device) ||
      !Number.isInteger(claims.exp) || !Number.isInteger(claims.auth_time)) invalid('기기 인증이 필요합니다.');
  return { session: data.session, device: data.device, expires: Math.min(now + 3600000, claims.exp * 1000),
    authenticated: claims.auth_time * 1000, created: now };
}

const destination = uid => db.doc('users/' + uid + '/_private/nativePush');

export const setNativePush = onCall(callable(), async request => {
  const uid = requireAuth(request);
  const claims = await verifySession(request, uid, auth);
  const row = registration(request.data, claims, Date.now());
  if (row) await requireActive(request);
  await assertUnderLimit(uid, 'setNativePush');
  const ref = destination(uid);
  await db.runTransaction(async tx => {
    const profile = await tx.get(db.doc('users/' + uid));
    const current = await tx.get(ref);
    if (row) {
      if (!profile.exists) invalid('회원 확인이 필요합니다.');
      tx.set(ref, row);
    } else if (current.get('session') === request.data.session) tx.delete(ref);
  });
  return { ok: true };
});

export function eligible(row, user, now, eventTime) {
  return !!row && !!user && !user.disabled && row.authenticated >= Date.parse(user.tokensValidAfterTime) &&
    row.expires > now && eventTime >= row.created && now - eventTime < 120000 &&
    (!row.lastSent || now - row.lastSent >= 30000);
}

export function changeMessage(row, now) {
  const ttl = Math.min(120000, row.expires - now);
  return {
    token: row.device, data: { kind: 'scheduleChanged', session: row.session, until: String(now + ttl) },
    android: { collapseKey: 'schedule', ttl, priority: 'normal' },
    apns: { headers: { 'apns-collapse-id': 'schedule', 'apns-priority': '5',
      'apns-push-type': 'background', 'apns-expiration': String(Math.floor((now + ttl) / 1000)) },
      payload: { aps: { contentAvailable: true } } },
  };
}

export async function claimChange(tx, store, ref, uid, table, user, now, eventTime) {
  const row = (await tx.get(ref)).data();
  if (!eligible(row, user, now, eventTime)) return null;
  const profile = await tx.get(store.doc('users/' + uid));
  const current = await tx.get(store.doc('users/' + uid + '/timetables/' + table));
  const config = await tx.get(store.doc('config/app'));
  if (!profile.exists || current.get('isPrimary') !== true ||
      isGeoExpired(profile.get('geoVerifiedAt')?.toMillis(), Number(config.get('geoValidDays')) || 90, now)) return null;
  const terms = await tx.get(store.collection('semesters').where('isCurrent', '==', true).limit(2));
  if (terms.size !== 1 || ['year', 'term'].some(k => current.get(k) !== terms.docs[0].get(k))) return null;
  tx.update(ref, { lastSent: now });
  return changeMessage(row, now);
}

async function notify(event) {
  const { uid, table } = event.params;
  const ref = destination(uid);
  const prior = await ref.get();
  if (!prior.exists) return;
  if (prior.get('expires') <= Date.now()) {
    await ref.delete({ lastUpdateTime: prior.updateTime }).catch(() => {});
    return;
  }
  const user = await auth.getUser(uid).catch(() => null);
  if (!user) return;
  const message = await db.runTransaction(tx => claimChange(tx, db, ref, uid, table, user, Date.now(), Date.parse(event.time)));
  if (!message) return;
  try { await getMessaging().send(message); }
  catch (error) {
    if (error.code === 'messaging/registration-token-not-registered') {
      await db.runTransaction(async tx => {
        if ((await tx.get(ref)).get('session') === message.data.session) tx.delete(ref);
      });
    }
    console.warn('Schedule notification unavailable');
  }
}

export const nativeEntryChanged = onDocumentWritten('users/{uid}/timetables/{table}/entries/{entry}', notify);
export const nativeCustomChanged = onDocumentWritten('users/{uid}/timetables/{table}/customClasses/{entry}', notify);
