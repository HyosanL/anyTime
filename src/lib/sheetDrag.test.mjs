// node --test src/lib/sheetDrag.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldDismiss, springAt } from './sheetDrag.js';

test('조금 끌고 멈춰 놓으면 되돌아간다', () => assert.equal(shouldDismiss(60, 0, 500), false));
test('절반 넘게 끌면 닫는다', () => assert.equal(shouldDismiss(260, 0, 500), true));
test('짧아도 아래로 튕기면 닫는다', () => assert.equal(shouldDismiss(40, 2500, 500), true));
test('많이 끌었어도 위로 튕기면 되돌아간다', () => assert.equal(shouldDismiss(300, -1500, 500), false));
test('위로 끈 상태는 닫지 않는다', () => assert.equal(shouldDismiss(-30, 3000, 500), false));
test('스프링은 시작값에서 출발해 0 에 멎는다', () => {
  assert.equal(springAt(120, 800, 0), 120);
  assert.ok(Math.abs(springAt(120, 800, 0.8)) < 0.5);
});
