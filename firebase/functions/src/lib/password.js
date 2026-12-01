import bcrypt from 'bcryptjs';
import { HttpsError } from 'firebase-functions/v2/https';
import { assertUnderLimit } from './rateLimit.js';

// Optional per-post delete password, same semantics as the old schema:
// null/undefined hash = "anyone can delete"; otherwise bcrypt-verify unless
// the caller is an admin (checked separately by the function using this).
export async function hashPassword(plain) {
  if (!plain) return null;
  return bcrypt.hash(plain, 10);
}

export async function verifyPassword(plain, hash) {
  if (!hash) return true; // no password set on this post
  if (!plain) return false;
  return bcrypt.compare(plain, hash);
}

// 삭제 권한 확인. 비밀번호가 걸린 글은 시도 횟수를 제한한다 — 글 ID 는 목록으로 알 수 있어서,
// 제한이 없으면 짧은 비밀번호를 무차별 대입으로 맞춰 남의 글을 지울 수 있다.
export async function assertCanDelete(uid, isAdmin, hash, plain) {
  if (!hash || isAdmin) return;
  await assertUnderLimit(uid, 'deleteWithPassword');
  if (!(await verifyPassword(plain, hash))) {
    throw new HttpsError('permission-denied', '비밀번호가 일치하지 않습니다.');
  }
}
