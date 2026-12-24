import { db, FieldValue, invalid } from '../lib/context.js';
import { applyCorrectionRowInternal } from '../corrections.js';
import { pushFanout } from '../lib/pushFanout.js';
import { pushFanoutUrl, pushFanoutSecret } from '../lib/secrets.js';
import { askFeedbackQuestionInternal } from '../feedbackThreads.js';

// 관리자 username 스냅샷 — 스레드 메시지에 "누가 썼는지"(관리자끼리만 보임).
async function adminNameOf(uid) {
  try { return (await db.collection('users').doc(uid).get()).get('username') ?? null; }
  catch { return null; }
}

async function askFeedbackQuestion(uid, payload) {
  const adminName = await adminNameOf(uid);
  return askFeedbackQuestionInternal({ uid, adminName, ...payload });
}

// 처리 결과를 correction 스레드에 마감 메시지로 남기고 status='closed' + outcome. 스레드 없으면
// 무시. 묶음 적용은 id 마다 apply_correction 을 도므로, 이미 닫힌 스레드엔 재실행하지 않는다(멱등).
async function closeCorrectionThread(uid, ids, outcome, text) {
  const first = await db.collection('corrections').doc(String(ids[0])).get();
  const threadId = first.exists && first.get('threadId');
  if (!threadId) return;
  const tSnap = await db.collection('feedbackThreads').doc(threadId).get();
  if (!tSnap.exists || tSnap.get('status') === 'closed') return;
  const adminName = await adminNameOf(uid);
  await askFeedbackQuestionInternal({
    uid, adminName, channel: 'correction', ids: ids.map(String),
    text: (text && String(text).trim()) || outcomeDefaultMsg(outcome),
    close: true, outcome,
  });
}
function outcomeDefaultMsg(outcome) {
  return outcome === 'applied' ? '확인 후 반영했어요. 감사합니다!'
    : outcome === 'rejected' ? '검토했지만 이번엔 반영하지 않았어요.'
    : '확인 후 처리했어요.';
}

// 관리자 화면용: items[] 에 스레드 메시지(관리자 시야 — username 그대로) 첨부. threadId 로 batch 조회.
async function withThreads(items) {
  const ids = [...new Set(items.map((i) => i.threadId).filter(Boolean))];
  if (!ids.length) return items;
  const snaps = await db.getAll(...ids.map((id) => db.collection('feedbackThreads').doc(id)));
  const byId = {};
  snaps.forEach((s) => { if (s.exists) byId[s.id] = s.data(); });
  return items.map((i) => {
    const t = i.threadId && byId[i.threadId];
    if (!t) return i;
    return {
      ...i,
      thread: {
        status: t.status, outcome: t.outcome ?? null,
        messages: (t.messages || []).map((m) => ({
          seq: m.seq, from: m.from,
          name: m.from === 'admin' ? (m.adminName || '관리자') : '제출자',
          text: m.text, at: m.at?.toMillis?.() ?? (m.at?._seconds ? m.at._seconds * 1000 : null),
        })),
      },
    };
  });
}

// Non-catalog admin actions: notices, admin grant/revoke, correction moderation,
// app_setting get/set and app reports. ../admin.js dispatches here after requireAdmin().
//
// app_setting is split between /config/app (client-readable boot fields) and
// /config/secrets (admin-only) — route every field to the correct doc or a
// setting leaks to clients / silently fails to persist.

// 제출자에게 그대로 표시되는 관리자 메모: 트림, 300자 상한, 빈 값은 null.
function noteOf(payload) {
  return payload.reason != null ? (String(payload.reason).trim().slice(0, 300) || null) : null;
}

// =====================================================================
//  공지사항
// =====================================================================

async function listNotices() {
  const snap = await db.collection('notices').orderBy('createdAt', 'desc').limit(100).get();
  return { status: 'OK', items: snap.docs.map((d) => ({ id: d.id, ...d.data() })) };
}

// id 없으면 생성, 있으면 수정. 수정 시 updatedAt 갱신 → 이미 본 사용자에게도 팝업 재표시.
async function setNotice(uid, payload) {
  const title = String(payload.title ?? '').trim();
  const content = String(payload.content ?? '').trim();
  if (!title || !content) invalid('제목과 내용을 입력하세요.');
  if (payload.id) {
    // 수정: 활성 상태·게시기한은 유지(내림/재게시는 set_notice_active 로만).
    await db.collection('notices').doc(String(payload.id)).update({ title, content, updatedAt: FieldValue.serverTimestamp() });
  } else {
    await db.collection('notices').add({
      title,
      content,
      isActive: true,
      expiresAt: new Date(Date.now() + 48 * 3600_000), // 기본 48시간 게시
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
  }
  return { status: 'OK' };
}

async function setNoticeActive(uid, payload) {
  const id = String(payload.id ?? '');
  if (!id) invalid('공지를 지정하세요.');
  const on = !!payload.value;
  const patch = { isActive: on, updatedAt: FieldValue.serverTimestamp() };
  // 게시(재게시)하면 그 시점부터 48시간 게시 재설정.
  if (on) patch.expiresAt = new Date(Date.now() + 48 * 3600_000);
  await db.collection('notices').doc(id).update(patch);
  return { status: 'OK' };
}

async function deleteNotice(uid, payload) {
  const id = String(payload.id ?? '');
  if (!id) invalid('공지를 지정하세요.');
  await db.collection('notices').doc(id).delete();
  return { status: 'OK' };
}

// =====================================================================
//  가입코드
// =====================================================================

async function getSignupCode() {
  const snap = await db.doc('config/secrets').get();
  return { status: 'OK', code: snap.get('signupCode') ?? '' };
}

async function setSignupCode(uid, payload) {
  const code = String(payload.code ?? '').trim().toUpperCase();
  if (!/^[A-Z0-9]{6,}$/.test(code)) invalid('가입 코드는 대문자 영문+숫자 6자 이상이어야 합니다.');
  // 옛 빌드의 '가입코드 2' 저장 요청이 기본 코드를 덮어쓰지 않게 막는다.
  if (payload.kind === 'community') invalid('가입코드 2는 없어졌습니다. 앱을 업데이트해 주세요.');
  await db.doc('config/secrets').set({ signupCode: code }, { merge: true });
  return { status: 'OK' };
}

// =====================================================================
//  관리자 부여/회수
// =====================================================================

async function listAdmins() {
  const snap = await db.collection('users').where('isAdmin', '==', true).get();
  return { status: 'OK', admins: snap.docs.map((d) => ({ id: d.id, username: d.get('username') })) };
}

async function grantAdmin(uid, payload) {
  const username = String(payload.username ?? '').trim();
  const snap = await db.collection('users').where('username', '==', username).limit(1).get();
  if (snap.empty) return { status: 'NO_USER' };
  // isAdmin 필드만 바꾼다 — 커스텀 클레임은 auth.js 의 syncAdminClaim(onUpdate 트리거)
  // 가 동기화한다(design doc §2). 여기서 setCustomUserClaims 를 직접 호출하지 않는다.
  await snap.docs[0].ref.update({ isAdmin: true });
  return { status: 'OK' };
}

async function revokeAdmin(uid, payload) {
  const username = String(payload.username ?? '').trim();
  const snap = await db.collection('users').where('username', '==', username).limit(1).get();
  if (snap.empty) return { status: 'NO_USER' };
  const countSnap = await db.collection('users').where('isAdmin', '==', true).count().get();
  if (countSnap.data().count <= 1) return { status: 'LAST_ADMIN' }; // 마지막 관리자 제거 방지
  await snap.docs[0].ref.update({ isAdmin: false });
  return { status: 'OK' };
}

// =====================================================================
//  정보 수정 제안(correction) 모더레이션
//  corrections/{id} 필드명(target, professorCode, courseCode, year, term,
//  sectionNo, label, field, suggested, note, status, autoApplied, prevValue,
//  createdAt)은 ../corrections.js 의 실제 구현과 대조 확인됨.
// =====================================================================

async function listCorrections(uid, payload) {
  const status = payload.status ? String(payload.status) : 'pending';
  const snap = await db.collection('corrections').where('status', '==', status).orderBy('createdAt', 'desc').limit(200).get();
  return { status: 'OK', items: await withThreads(snap.docs.map((d) => ({ id: d.id, ...d.data() }))) };
}

async function rejectCorrection(uid, payload) {
  const id = String(payload.id ?? '');
  if (!id) invalid('id가 필요합니다.');
  const ref = db.collection('corrections').doc(id);
  const snap = await ref.get();
  if (!snap.exists) return { status: 'OK' };
  const note = noteOf(payload) ?? (payload.text ? String(payload.text).trim().slice(0, 300) : null);
  await ref.update({ status: 'rejected', reply: note, repliedAt: FieldValue.serverTimestamp() });
  await closeCorrectionThread(uid, [id], 'rejected', payload.text ?? payload.reason);
  await pushCorrectionOutcome(await ref.get());
  return { status: 'OK' };
}

async function applyCorrection(uid, payload) {
  const id = String(payload.id ?? '');
  if (!id) invalid('id가 필요합니다.');
  const note = noteOf(payload);
  // 실제 반영 로직은 corrections.js(applyCorrectionRowInternal) 에 단일화 —
  // 관리자 수동적용과 자동반영(submitCorrection 경로)이 같은 코드를 쓴다.
  // catalogVersion 증가는 applyCorrectionRowInternal 내부 markApplied() 가 이미
  // 처리한다(확인됨) — 이 함수는 반영 후 큐(correction 문서) 정리만 담당한다.
  const status = await db.runTransaction(async (tx) => {
    const st = await applyCorrectionRowInternal(tx, db, id);
    // 삭제 대신 'applied' 로 남겨 제출자에게 결과를 보여준다(purgeCorrections 가 30일 후 정리).
    if (st === 'OK' || st === 'ALREADY_DONE') {
      tx.update(db.collection('corrections').doc(id),
        { status: 'applied', reply: note, repliedAt: FieldValue.serverTimestamp() });
    }
    return st;
  });
  if (status === 'OK' || status === 'ALREADY_DONE') {
    const snap = await db.collection('corrections').doc(id).get();
    if (snap.exists) await pushCorrectionOutcome(snap);
    await closeCorrectionThread(uid, [id], 'applied', payload.text ?? payload.reason);
  }
  return { status };
}

// 실제 반영 없이 큐에서 정리(삭제) — 관리자가 편집 페이지에서 직접 고친 뒤 그 제안
// (동일 묶음 전체)을 처리완료로 치울 때 쓴다. ids 배열 또는 단일 id 를 받는다.
async function resolveCorrection(uid, payload) {
  const ids = Array.isArray(payload.ids) ? payload.ids : (payload.id != null ? [payload.id] : []);
  if (!ids.length) return { status: 'OK' };
  const note = noteOf(payload);
  const refs = ids.map((id) => db.collection('corrections').doc(String(id)));
  const snaps = await db.getAll(...refs);
  const batch = db.batch();
  for (const s of snaps) {
    if (s.exists) batch.update(s.ref, { status: 'resolved', reply: note, repliedAt: FieldValue.serverTimestamp() });
  }
  await batch.commit();
  // reply 를 갓 쓴 최신본으로 푸시 문구를 만든다.
  const liveRefs = snaps.filter((s) => s.exists).map((s) => s.ref);
  if (liveRefs.length) {
    const fresh = await db.getAll(...liveRefs);
    for (const s of fresh) await pushCorrectionOutcome(s);
  }
  await closeCorrectionThread(uid, ids.map(String), 'resolved', payload.text ?? payload.reason);
  return { status: 'OK' };
}

// 처리함: 이미 반려/적용/정리된 제안을 최신 처리순으로. pending 은 repliedAt 이 null 이라
// orderBy('repliedAt') 가 자동으로 걸러낸다(단일필드 색인 — 복합 색인 불필요).
// 자동반영(autoApplied, repliedAt 없음)은 별도 list_auto_notices 탭에 남는다.
// limit 은 purgeCorrections 보관창(30일)보다 넉넉하게 — 그 안에 처리된 건 메모 유무와
// 무관하게 하나도 목록에서 빠지지 않도록(사후 피드백 가능성).
async function listProcessedCorrections() {
  const snap = await db.collection('corrections').orderBy('repliedAt', 'desc').limit(150).get();
  return { status: 'OK', items: await withThreads(snap.docs.map((d) => ({ id: d.id, ...d.data() }))) };
}

// 처리함에서 사후 메시지 — 이미 처리된 제안 스레드에 관리자 메시지를 하나 더 붙이고
// status='open' 으로 되돌려 제출자에게 다시 뜨게 한다(옛 '사후 메모'의 대체).
async function annotateCorrection(uid, payload) {
  const id = String(payload.id ?? '');
  if (!id) invalid('id가 필요합니다.');
  const ref = db.collection('corrections').doc(id);
  const snap = await ref.get();
  if (!snap.exists) return { status: 'GONE' }; // 30일 경과 후 purgeCorrections 가 정리함
  const text = payload.reason != null ? String(payload.reason).trim() : '';
  if (!text) return { status: 'OK' };
  const adminName = await adminNameOf(uid);
  const r = await askFeedbackQuestionInternal({ uid, adminName, channel: 'correction', ids: [id], text });
  // reply 비정규화(처리함 목록 미리보기) 갱신 + 맨 위로.
  await ref.update({ reply: text.slice(0, 300), repliedAt: FieldValue.serverTimestamp() });
  return { status: r.status === 'OK' ? 'OK' : r.status };
}

// 편집 페이지로 딥링크했을 때 배너에 제안값을 그리기 위한 단건 조회.
async function getCorrection(uid, payload) {
  const id = String(payload.id ?? '');
  if (!id) return { status: 'NOT_FOUND', item: null };
  const snap = await db.collection('corrections').doc(id).get();
  return { status: snap.exists ? 'OK' : 'NOT_FOUND', item: snap.exists ? { id: snap.id, ...snap.data() } : null };
}

// 자동반영 알림 목록: 사용자 동일 제안 3건↑로 시스템이 이미 반영한 건.
async function listAutoNotices() {
  const snap = await db.collection('corrections').where('autoApplied', '==', true).orderBy('createdAt', 'desc').limit(200).get();
  return { status: 'OK', items: snap.docs.map((d) => ({ id: d.id, ...d.data() })) };
}

async function ackCorrection(uid, payload) {
  // 알림 확인 = 처리 끝 → 삭제.
  const id = String(payload.id ?? '');
  if (!id) invalid('id가 필요합니다.');
  await db.collection('corrections').doc(id).delete();
  return { status: 'OK' };
}

// =====================================================================
//  앱 문제 리포트 — appReports/{id} 필드명(text, path, ua, sw, standalone, status,
//  createdAt)은 ../appReport.js 의 실제 구현과 대조 확인됨.
// =====================================================================

async function listAppReports() {
  const snap = await db.collection('appReports').where('status', '==', 'pending').orderBy('createdAt', 'desc').limit(200).get();
  // ownerKey(본인 대조용 해시)는 화면에 쓸 일이 없어 내보내지 않는다.
  const rows = snap.docs.map((d) => { const { ownerKey, ...x } = d.data(); return { id: d.id, ...x }; });
  return { status: 'OK', items: await withThreads(rows) };
}

async function ackAppReport(uid, payload) {
  // 확인 처리 = 즉시 삭제(수정제안 ackCorrection 과 동일 — 익명이라 이력 보관 가치 없음).
  const id = String(payload.id ?? '');
  if (!id) invalid('id가 필요합니다.');
  await db.collection('appReports').doc(id).delete();
  return { status: 'OK' };
}

const REPLY_STATUSES = new Set(['reviewing', 'resolved', 'planned']);

async function replyAppReport(uid, payload) {
  const id = String(payload.id ?? '');
  if (!id) invalid('id가 필요합니다.');
  const reply = String(payload.reply ?? '').trim();
  if (reply.length < 1 || reply.length > 1000) invalid('답변은 1자 이상 1000자 이하로 입력하세요.');
  const replyStatus = String(payload.replyStatus ?? '');
  if (!REPLY_STATUSES.has(replyStatus)) invalid('처리 상태가 올바르지 않습니다.');

  const ref = db.collection('appReports').doc(id);
  const snap = await ref.get();
  if (!snap.exists) invalid('리포트를 찾을 수 없습니다.');

  await ref.update({
    reply,
    replyStatus,
    repliedAt: FieldValue.serverTimestamp(),
    status: 'replied',
  });

  // 스레드에도 관리자 메시지로 남긴다 — 'resolved' 면 닫고, 아니면 열어 둬서 제출자가 더 물을 수 있게.
  const adminName = await adminNameOf(uid);
  await askFeedbackQuestionInternal({
    uid, adminName, channel: 'app_report', appReportId: id, text: reply,
    close: replyStatus === 'resolved',
    outcome: replyStatus === 'resolved' ? 'done' : replyStatus,
  });

  // 제출 시점 푸시 구독이 살아 있으면 그 한 기기에만 알린다(실패는 삼킨다 — 답변은 이미 저장됨).
  const subId = snap.get('subId');
  if (subId) {
    try {
      const subSnap = await db.collection('pushSubscriptions').doc(subId).get();
      if (subSnap.exists) {
        await pushFanout(pushFanoutUrl.value(), pushFanoutSecret.value(),
          { kind: 'app_report_reply', title: '📬 문의 답변', body: '내 피드백에서 답변을 확인해 주세요.', path: '/' },
          [{ endpoint: subSnap.get('endpoint'), p256dh: subSnap.get('p256dh'), auth: subSnap.get('auth') }]);
      }
    } catch (e) {
      console.error('[replyAppReport] push failed', e);
    }
  }
  return { status: 'OK' };
}

// 수정 제안 결과를 제출 기기에 알린다(subId 있을 때). 실패는 삼킨다.
async function pushCorrectionOutcome(snap) {
  const subId = snap.get('subId');
  if (!subId) return;
  const status = snap.get('status');
  const autoApplied = snap.get('autoApplied') === true;
  const reply = (snap.get('reply') || '').trim();
  const title = status === 'rejected' ? '🔎 제안 검토 결과'
    : (status === 'applied' && autoApplied) ? '📌 제안이 자동 반영됐어요'
    : status === 'applied' ? '✅ 제안이 반영됐어요'
    : '✅ 제안 처리 완료'; // resolved
  const fallback = status === 'rejected' ? '보내주신 수정 제안을 검토했어요.'
    : status === 'applied' ? '보내주신 수정 제안이 반영됐어요.'
    : '보내주신 수정 제안을 확인하고 처리했어요.';
  const body = reply ? (reply.length > 80 ? `${reply.slice(0, 80)}…` : reply) : fallback;
  try {
    const subSnap = await db.collection('pushSubscriptions').doc(subId).get();
    if (!subSnap.exists) return;
    await pushFanout(pushFanoutUrl.value(), pushFanoutSecret.value(),
      { kind: 'feedback_reply', title, body, path: '/' },
      [{ endpoint: subSnap.get('endpoint'), p256dh: subSnap.get('p256dh'), auth: subSnap.get('auth') }]);
  } catch (e) {
    console.error('[pushCorrectionOutcome] push failed', e);
  }
}

async function listRepliedAppReports() {
  const snap = await db.collection('appReports')
    .where('status', '==', 'replied')
    .orderBy('repliedAt', 'desc')
    .limit(50)
    .get();
  const rows = snap.docs.map((d) => {
    const x = d.data();
    return {
      id: d.id, text: x.text ?? '', path: x.path ?? null,
      reply: x.reply ?? '', replyStatus: x.replyStatus ?? null,
      repliedAt: x.repliedAt ?? null, createdAt: x.createdAt ?? null,
      threadId: x.threadId ?? null,
    };
  });
  return { status: 'OK', items: await withThreads(rows) };
}

// =====================================================================
//  app_setting get/set — design doc §3 의 app/secrets 분리를 정확히 지켜야 한다.
//  /config/app: geoValidDays, catalogVersion
//    (옛 get_boot_info() 반환 필드와 정확히 동일, 그 이상도 이하도 아님)
//  /config/secrets: 그 나머지 전부(campusLat, campusLng, radiusM,
//    accountDeleteDays,
//    signupCode, modReviewedAt, professorsSyncedAt)
// =====================================================================

// 일수·반경은 1 이상 정수. 좌표는 아래에서 따로 거른다.
const INT_FIELDS = ['geoValidDays', 'accountDeleteDays', 'radiusM'];
const SETTABLE_FIELDS = new Set([...INT_FIELDS, 'campusLat', 'campusLng']);
const APP_DOC_FIELDS = new Set(['geoValidDays']);

async function getAppSetting() {
  const [appSnap, secretsSnap] = await Promise.all([db.doc('config/app').get(), db.doc('config/secrets').get()]);
  const app = appSnap.data() ?? {};
  const secrets = secretsSnap.data() ?? {};
  // 관리자 화면이 두 문서로 나뉜 걸 몰라도 되도록 하나로 합쳐 반환한다 — 옛
  // get_app_setting() 이 반환하던 12개 필드와 정확히 동일한 집합(catalogVersion·
  // signupCode·modReviewedAt 은 이 액션의 범위 밖 — 옛 함수도 반환하지 않았다).
  return {
    status: 'OK',
    setting: {
      campusLat: secrets.campusLat ?? null,
      campusLng: secrets.campusLng ?? null,
      radiusM: secrets.radiusM ?? null,
      geoValidDays: app.geoValidDays ?? null,
      accountDeleteDays: secrets.accountDeleteDays ?? null,
    },
  };
}

async function setAppSetting(uid, payload) {
  const field = String(payload.field ?? '');
  if (!SETTABLE_FIELDS.has(field)) invalid('알 수 없는 설정 항목입니다.');
  let value = payload.value;
  if (INT_FIELDS.includes(field)) {
    value = Math.round(Number(value));
    if (!Number.isFinite(value) || value < 1) invalid('값이 올바르지 않습니다.');
  }
  // 좌표가 숫자가 아니면 가입·재인증이 전부 막힌다(geo 설정 fail-closed) — 저장 전에 거른다.
  if (field === 'campusLat' || field === 'campusLng') {
    value = Number(value);
    const max = field === 'campusLat' ? 90 : 180;
    if (!Number.isFinite(value) || Math.abs(value) > max) invalid('좌표 값이 올바르지 않습니다.');
  }
  const targetDoc = APP_DOC_FIELDS.has(field) ? 'config/app' : 'config/secrets';
  await db.doc(targetDoc).set({ [field]: value }, { merge: true });
  return { status: 'OK' };
}

export const moderationActions = {
  list_notices: listNotices,
  set_notice: setNotice,
  set_notice_active: setNoticeActive,
  delete_notice: deleteNotice,
  get_signup_code: getSignupCode,
  set_signup_code: setSignupCode,
  list_admins: listAdmins,
  grant_admin: grantAdmin,
  revoke_admin: revokeAdmin,
  list_corrections: listCorrections,
  list_processed_corrections: listProcessedCorrections,
  reject_correction: rejectCorrection,
  apply_correction: applyCorrection,
  resolve_correction: resolveCorrection,
  annotate_correction: annotateCorrection,
  ask_feedback_question: askFeedbackQuestion,
  get_correction: getCorrection,
  list_auto_notices: listAutoNotices,
  ack_correction: ackCorrection,
  list_app_reports: listAppReports,
  list_replied_app_reports: listRepliedAppReports,
  ack_app_report: ackAppReport,
  reply_app_report: replyAppReport,
  get_app_setting: getAppSetting,
  set_app_setting: setAppSetting,
};
