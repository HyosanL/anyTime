import { createHash } from 'node:crypto';
import { actorHash } from './hash.js';

// 수정 제안 문서 ID = (사람, 제안 내용) 해시. 저장된 내용으로 다시 계산하면 작성자를 기록하지 않고도 본인인지 안다.
export function correctionId(salt, uid, c) {
  const digest = createHash('sha256').update(JSON.stringify(
    [c.target, c.professorCode, c.courseCode, c.year, c.term, c.sectionNo, c.field, c.suggested])).digest('hex');
  return actorHash(salt, uid, 'correction', digest);
}

// 해시 ID 이전의 자동 ID 문서는 제출자를 증명할 값이 없어 아무에게도 내용을 주지 않는다(문서는 그대로 둔다).
export const ownsCorrection = (salt, uid, id, c) => correctionId(salt, uid, c) === id;

// 앱 문제는 기기가 만든 임의 비밀값의 해시만 남긴다. 회원 ID 와 무관해 salt 를 가진 운영자도 작성자를 계산할 수 없다.
// ownerKey 가 없는 건(기존 접수, 비밀값을 안 보낸 구버전 화면)은 아무에게도 내용을 주지 않는다.
export const appReportKey = (secret) => (typeof secret === 'string' && /^[0-9a-f]{64}$/.test(secret)
  ? createHash('sha256').update(secret).digest('hex') : null);
export const ownsAppReport = (secret, r) => !!r.ownerKey && r.ownerKey === appReportKey(secret);
