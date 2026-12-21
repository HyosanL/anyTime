import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as functions from '../index.js';

const routes = ['signup', 'geoVerify', 'mobileToday', 'mobileLibrary', 'editMobileClass', 'setMobileSharing',
  'issueMobileRecovery', 'recoverMobileAccount', 'deleteMobileAccount', 'createPost', 'createComment',
  'deletePost', 'deleteComment', 'boardReact', 'createReview', 'deleteReview', 'reportReview'];

test('native callable entry points load through the deployment index in the app region', () => {
  for (const name of routes) {
    const endpoint = functions[name]?.__endpoint;
    assert.ok(endpoint?.callableTrigger, name);
    assert.deepEqual(endpoint.region, ['asia-northeast3'], name);
  }
});

test('protected native calls reject a missing session before reading any member or content', async () => {
  for (const name of routes.filter(route => !['signup', 'recoverMobileAccount'].includes(route))) {
    await assert.rejects(functions[name].run({ data: {} }), { code: 'unauthenticated' }, name);
  }
  await assert.rejects(functions.signup.run({ data: {} }), { code: 'invalid-argument' });
});
