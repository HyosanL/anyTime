import { onCall } from 'firebase-functions/v2/https';
import { db } from './lib/context.js';
import { requireLive } from './lib/geoGate.js';
import { actorHashSalt } from './lib/secrets.js';
import { callable } from './lib/opts.js';
import { toClientMessages } from './lib/feedbackThread.js';
import { ownsAppReport, ownsCorrection } from './lib/ownership.js';

// 내가 낸 제안·문제 신고의 결과 조회 — 익명 유지. 기기가 쥔 로컬 ID/참조로 조회하고, 저장된 해시로
// 본인 것인지 대조한다(lib/ownership.js). 증명하지 못하는 ID 에는 내용 없는 잠긴 항목만 준다 — 화면이 응답에 없는
// ID 를 지우므로, 같은 기기의 다른 계정이 본인 기록을 잃지 않게 한다. 설계: docs/superpowers/specs/2026-09-03-feedback-corrections-reports-design.md
function cleanIds(arr) {
  return [...new Set(Array.isArray(arr) ? arr : [])]
    .filter((x) => typeof x === 'string' && x.length > 0 && x.length <= 64)
    .slice(0, 30);
}

async function lookupAppReports(ids, secrets) {
  if (!ids.length) return [];
  const snaps = await db.getAll(...ids.map((id) => db.collection('appReports').doc(id)));
  const rows = snaps.filter((s) => s.exists).map((s) => {
    const d = s.data();
    if (!ownsAppReport(secrets?.[s.id], d)) {
      return { id: s.id, locked: true, text: '', status: 'pending', reply: null, replyStatus: null, repliedAt: null, threadId: null };
    }
    return { id: s.id, text: d.text ?? '', status: d.status ?? 'pending',
      reply: d.reply ?? null, replyStatus: d.replyStatus ?? null, repliedAt: d.repliedAt ?? null,
      threadId: d.threadId ?? null };
  });
  const threads = await loadThreads(rows.map((r) => ({ threadId: r.threadId, myKey: r.id })));
  return rows.map((r) => ({ ...r, thread: r.threadId ? (threads[r.threadId] ?? null) : null }));
}

async function lookupCorrections(ids, uid) {
  if (!ids.length) return [];
  const snaps = await db.getAll(...ids.map((id) => db.collection('corrections').doc(id)));
  const rows = snaps.filter((s) => s.exists).map((s) => {
    const d = s.data();
    if (!ownsCorrection(actorHashSalt.value(), uid, s.id, d)) {
      return { id: s.id, locked: true, label: null, field: null, status: 'pending', autoApplied: false, reply: null, repliedAt: null, threadId: null };
    }
    return { id: s.id, label: d.label ?? null, field: d.field ?? null,
      status: d.status ?? 'pending', autoApplied: d.autoApplied === true,
      // 팝업 seen 키에 쓰므로 millis 로 — 관리자가 사후 메모를 남겨 repliedAt 이 갱신되면 다시 뜬다.
      reply: d.reply ?? null, repliedAt: d.repliedAt?.toMillis?.() ?? null,
      threadId: d.threadId ?? null };
  });
  const threads = await loadThreads(rows.map((r) => ({ threadId: r.threadId, myKey: r.id })));
  return rows.map((r) => ({ ...r, thread: r.threadId ? (threads[r.threadId] ?? null) : null }));
}

export const getMyFeedback = onCall(callable({ secrets: [actorHashSalt] }), async (request) => {
  const uid = await requireLive(request);
  const d = request.data ?? {};
  const [appReports, corrections] = await Promise.all([
    lookupAppReports(cleanIds(d.appReportIds), d.appSecrets),
    lookupCorrections(cleanIds(d.correctionIds), uid),
  ]);
  return { status: 'OK', appReports, corrections };
});

// threadId 목록 → { threadId: { messages, status, outcome } } (요청자 핸들 myKey 로 who 판정)
async function loadThreads(entries) {
  const uniq = [...new Set(entries.map((e) => e.threadId).filter(Boolean))];
  if (!uniq.length) return {};
  const snaps = await db.getAll(...uniq.map((id) => db.collection('feedbackThreads').doc(id)));
  const byId = {};
  snaps.forEach((s) => { if (s.exists) byId[s.id] = s.data(); });
  const out = {};
  for (const { threadId, myKey } of entries) {
    const t = byId[threadId];
    if (!t) continue;
    out[threadId] = {
      messages: toClientMessages(t.messages, myKey),
      status: t.status ?? 'open',
      outcome: t.outcome ?? null,
    };
  }
  return out;
}

// 대화 없이 처리된 수정 제안 정리(매일) — applied/rejected/resolved, threadId 없음, repliedAt 15일 경과.
// 대화가 달린 건은 purgeFeedbackThreads, autoApplied 미확인 건은 ackCorrection 이 따로 정리한다.
// 컬렉션이 작아 전체 스캔(purgeAppReports 패턴, 복합색인 불필요).
export async function purgeCorrections() {
  const cutoff = Date.now() - 15 * 24 * 60 * 60 * 1000;
  const ms = (ts) => (typeof ts?.toMillis === 'function' ? ts.toMillis() : 0);
  const snap = await db.collection('corrections').get();
  const stale = snap.docs.filter((d) => {
    const st = d.get('status');
    return (st === 'applied' || st === 'rejected' || st === 'resolved')
      && d.get('autoApplied') !== true
      && !d.get('threadId')   // 대화가 달린 건 purgeFeedbackThreads 가 마지막 메시지 기준으로 처리
      && ms(d.get('repliedAt')) > 0 && ms(d.get('repliedAt')) < cutoff;
  });
  if (!stale.length) return;
  for (let i = 0; i < stale.length; i += 400) {
    const batch = db.batch();
    for (const d of stale.slice(i, i + 400)) batch.delete(d.ref);
    await batch.commit();
  }
}
