import test from 'node:test';
import assert from 'node:assert/strict';
import { adminTargets } from '../src/lib/adminNotify.js';

test('saved subscriptions cannot bypass removal, disablement or a stale admin claim', async () => {
  const endpoint = 'https://fcm.googleapis.com/mock/';
  const docs = ['active', 'removed', 'disabled', 'stale', 'missing', 'unconfirmed', '', null].map(uid => ({
    get: key => ({ uid, endpoint: endpoint + uid })[key],
  }));
  const db = {
    collection: () => ({ doc: uid => uid }),
    getAll: async (...ids) => ids.map(id => ({ id, exists: id !== 'missing', get: () => id !== 'removed' })),
  };
  const identity = { getUsers: async group => ({ users: group.filter(x => x.uid !== 'stale').map(({ uid }) =>
    ({ uid, disabled: uid === 'disabled', customClaims: { admin: uid !== 'unconfirmed' } })) }) };
  const result = await adminTargets(db, identity, docs);
  assert.deepEqual(result.map(t => t.endpoint), [endpoint + 'active']);
  await assert.rejects(adminTargets(db, { getUsers: async () => { throw Error('offline'); } }, docs));
});
