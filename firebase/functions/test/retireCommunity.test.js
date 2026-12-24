import test from 'node:test';
import assert from 'node:assert/strict';
import { migrate, purge } from '../scripts/retire-community.mjs';

function fakeDb(data) {
  const deleted = [];
  const docsOf = (name) => Object.entries(data[name] ?? {}).map(([id, v]) => ({ id, ref: { name, id }, get: (k) => v[k] }));
  const query = (name) => ({ get: async () => ({ docs: docsOf(name), size: docsOf(name).length }), where: () => query('none') });
  return {
    deleted, collection: query, collectionGroup: query,
    doc: () => ({ update: async (v) => { data.config = v; } }),
    batch: () => ({ update: (ref, v) => Object.assign(data[ref.name][ref.id], v), commit: async () => {} }),
    recursiveDelete: async (ref) => deleted.push(ref.name + '/' + ref.id),
  };
}

test('purge refuses until professor names are copied; dry runs change nothing', async () => {
  const data = { professors: { P1: { name: '김교수' } }, sections: { a: { professorCode: 'P1' }, b: {} }, boardPosts: { x: {} } };
  const db = fakeDb(data);
  await assert.rejects(purge(db, true));
  assert.deepEqual(await migrate(db, false), { sections: 1 });
  assert.equal(data.sections.a.professorName, undefined);
  await migrate(db, true, (n) => n);
  assert.equal(data.sections.a.professorName, '김교수');
  assert.equal(data.config.boardOpen, false);
  assert.equal((await purge(db, false)).boardPosts, 1);
  assert.deepEqual(db.deleted, []);
  await purge(db, true);
  assert.deepEqual(db.deleted, ['boardPosts/x', 'professors/P1']);
});
