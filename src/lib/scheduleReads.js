// Combine concurrent reads only. The server remains authoritative for every later request.
const pending = new Map();
const lifetime = 86400000;

export function forgetReads() { pending.clear(); }

// Fire only after a successful write. Coalesce wizard batches and ignore a
// previous session's response, even if it arrives after the next login.
let changedTimer;
export function scheduleChanged(auth, user) {
  if (!user || auth.currentUser !== user) return;
  const login = user.metadata?.lastSignInTime;
  forgetReads();
  clearTimeout(changedTimer);
  changedTimer = setTimeout(() => {
    if (auth.currentUser === user && user.metadata?.lastSignInTime === login) {
      document.dispatchEvent(new Event('anytime:schedule-changed'));
    }
  }, 350);
}

export function readOnce(auth, key, load) {
  const user = auth.currentUser;
  if (!user) return Promise.reject(new Error('로그인이 필요합니다.'));
  const existing = pending.get(key);
  const login = user.metadata?.lastSignInTime;
  if (existing?.user === user && existing.login === login) return existing.promise;
  const request = { user, login };
  const valid = () => auth.currentUser === user && user.metadata?.lastSignInTime === login && pending.get(key) === request;
  request.promise = Promise.resolve().then(async () => {
    if (!valid()) throw new Error('세션이 변경되었습니다.');
    const rows = await load(valid);
    if (!valid()) throw new Error('세션이 변경되었습니다.');
    return rows;
  }).finally(() => {
    if (pending.get(key) === request) pending.delete(key);
  });
  pending.set(key, request);
  return request.promise;
}

// Do not accept older snapshots without ownership or after a new login.
export function snapshot(user, rows, now = Date.now()) {
  if (!user?.uid || !user.metadata?.lastSignInTime) return null;
  return { owner: user.uid, session: user.metadata.lastSignInTime, saved: now, rows };
}

export function restore(user, data, now = Date.now()) {
  if (!user?.uid || !user.metadata?.lastSignInTime || data?.owner !== user.uid ||
      data.session !== user.metadata.lastSignInTime || !Number.isFinite(data.saved) ||
      now < data.saved || now - data.saved >= lifetime || !Array.isArray(data.rows)) return [];
  return data.rows;
}
