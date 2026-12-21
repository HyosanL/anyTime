import { pushFanout } from './pushFanout.js';
import { auth } from './context.js';
import { isPushEndpoint } from './pushEndpoint.js';

// A saved subscription never grants admin access. Check both sources because
// custom claims can lag behind role changes and profiles can outlive Auth.
export async function adminTargets(db, identity, docs) {
  const ids = [...new Set(docs.map(d => d.get('uid')).filter(uid =>
    typeof uid === 'string' && uid.length > 0 && uid.length <= 128 && !uid.includes('/')))];
  const allowed = new Set();
  for (let i = 0; i < ids.length; i += 100) {
    const group = ids.slice(i, i + 100);
    const [profiles, accounts] = await Promise.all([
      db.getAll(...group.map(uid => db.collection('users').doc(uid))),
      identity.getUsers(group.map(uid => ({ uid }))),
    ]);
    const current = new Set(profiles.filter(d => d.exists && d.get('isAdmin') === true).map(d => d.id));
    for (const user of accounts.users) {
      if (current.has(user.uid) && !user.disabled && user.customClaims?.admin === true) allowed.add(user.uid);
    }
  }
  return docs.filter(d => allowed.has(d.get('uid')) && isPushEndpoint(d.get('endpoint')))
    .map(d => ({ endpoint: d.get('endpoint'), p256dh: d.get('p256dh'), auth: d.get('auth') }));
}

export async function adminPush(db, { fanoutUrl, fanoutSecret }, { kind, title }) {
  try {
    const snap = await db.collection('adminPushSubscriptions').get();
    if (snap.empty) return;
    const targets = await adminTargets(db, auth, snap.docs);
    if (targets.length) await pushFanout(fanoutUrl, fanoutSecret, {
      kind, title, body: '운영 화면에서 확인해 주세요.', path: '/admin/moderation',
    }, targets);
  } catch {
    // A lookup failure must neither expose a report nor fail an accepted submission.
    console.warn('Admin notification unavailable');
  }
}
