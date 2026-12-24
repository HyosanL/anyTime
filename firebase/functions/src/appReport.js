import { onCall } from 'firebase-functions/v2/https';
import { db, FieldValue, invalid } from './lib/context.js';
import { requireActive, requireLive } from './lib/geoGate.js';
import { pushFanoutUrl, pushFanoutSecret } from './lib/secrets.js';
import { adminPush } from './lib/adminNotify.js';
import { callable } from './lib/opts.js';
import { assertUnderLimit } from './lib/rateLimit.js';
import { appReportKey, ownsAppReport } from './lib/ownership.js';
import { subscriptionId, isPushEndpoint } from './lib/pushEndpoint.js';

// 앱 문제 리포트 — 정보 수정 제안(corrections.js, 강의 데이터 오류용)과는 별개 채널.
// 앱 자체의 버그·오류를 익명으로 접수한다(작성자 정보 미저장, 본인 대조는 기기가 만든 비밀값의 해시로). 자유 텍스트라 corrections 처럼 대상·자동반영 로직은 없다.
// 설계: docs/superpowers/specs/2026-09-03-daily-brief-and-app-report-design.md
export const submitAppReport = onCall(callable({ secrets: [pushFanoutUrl, pushFanoutSecret] }), async (request) => {
  const uid = await requireActive(request);
  await assertUnderLimit(uid, 'submitAppReport');
  const { text } = request.data ?? {};

  const t = String(text ?? '').trim();
  if (t.length < 5 || t.length > 500) invalid('문제 설명은 5자 이상 500자 이하로 입력하세요.');
  const endpoint = request.data?.notifyReply === true ? request.data.endpoint : null;
  const subId = isPushEndpoint(endpoint) ? subscriptionId(endpoint) : null;

  const ref = db.collection('appReports').doc();
  await ref.set({
    ownerKey: appReportKey(request.data?.secret),
    text: t,
    status: 'pending',
    subId,
    reply: null,
    replyStatus: null,
    repliedAt: null,
    createdAt: FieldValue.serverTimestamp(),
  });

  // admin_push() 는 자체 실패를 삼킨다(pushFanout.js) — 알림 실패가 접수 자체를 막지 않는다.
  await adminPush(db, { fanoutUrl: pushFanoutUrl.value(), fanoutSecret: pushFanoutSecret.value() }, {
    kind: 'app_report',
    title: '🐞 새 앱 문제 리포트',
    body: '운영 화면에서 새 문의를 확인해 주세요.',
  });

  return { status: 'OK', id: ref.id };
});

// 내가 낸 리포트의 답변 조회 — 기기가 localStorage 에 적어 둔 자기 리포트 ID 로만 조회한다.
// ownerKey 가 있는 리포트는 본인만 내용을 본다. 증명하지 못하면 잠긴 빈 항목을 돌려준다(화면이 로컬 기록을 지우지 않게). subId·ua·path 는
// 돌려주지 않는다(기기엔 불필요).
export const getMyAppReports = onCall(callable(), async (request) => {
  await requireLive(request);
  const ids = Array.isArray(request.data?.ids) ? request.data.ids : [];
  const clean = [...new Set(ids)]
    .filter((x) => typeof x === 'string' && x.length > 0 && x.length <= 64)
    .slice(0, 20);
  if (!clean.length) return { status: 'OK', items: [] };

  const refs = clean.map((id) => db.collection('appReports').doc(id));
  const snaps = await db.getAll(...refs);
  const items = snaps
    .filter((s) => s.exists)
    .map((s) => {
      const d = s.data();
      if (!ownsAppReport(request.data?.secrets?.[s.id], d)) {
        return { id: s.id, locked: true, text: '', status: 'pending', reply: null, replyStatus: null, repliedAt: null };
      }
      return {
        id: s.id,
        text: d.text ?? '',
        status: d.status ?? 'pending',
        reply: d.reply ?? null,
        replyStatus: d.replyStatus ?? null,
        repliedAt: d.repliedAt ?? null,
      };
    });
  return { status: 'OK', items };
});

// 앱 리포트 정리(월간) — 답변 후 15일, 방치된 pending 90일 경과분 삭제. 다른 월간 purge 와
// 같은 크론('0 18 1 * *' UTC = 매월 2일 03:00 KST). 컬렉션이 작아(버그 신고) 전체 스캔 +
// 메모리 필터 — purgePastMemos 와 같은 패턴(복합색인 불필요).
export async function purgeAppReports() {
  const now = Date.now();
  const repliedCutoff = now - 15 * 24 * 60 * 60 * 1000;
  const pendingCutoff = now - 90 * 24 * 60 * 60 * 1000;
  const ms = (ts) => (typeof ts?.toMillis === 'function' ? ts.toMillis() : 0);

  const snap = await db.collection('appReports').get();
  const stale = snap.docs.filter((d) => {
    const x = d.data();
    // 대화(threadId)가 달린 replied 는 purgeFeedbackThreads 가 마지막 메시지 기준으로 처리.
    if (x.status === 'replied') return !x.threadId && ms(x.repliedAt) > 0 && ms(x.repliedAt) < repliedCutoff;
    if (x.status === 'pending') return ms(x.createdAt) > 0 && ms(x.createdAt) < pendingCutoff;
    return false;
  });
  if (!stale.length) return;

  for (let i = 0; i < stale.length; i += 400) {
    const batch = db.batch();
    for (const d of stale.slice(i, i + 400)) batch.delete(d.ref);
    await batch.commit();
  }
}
