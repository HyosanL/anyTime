// R2 고아 파일 스윕: 게시글·족보·복구 대기 스냅샷 어디에서도 참조하지 않는 객체를 정리.
// (족보 파일은 글을 지워도, 올리기만 하고 글을 안 만들어도 남았다 — 같은 규칙으로 함께 정리한다.)
// - purge_board(90일)·관리자 일괄삭제 등 서버측 삭제는 R2 를 못 지우므로, 이 스윕이 대조 정리한다.
// - 미들웨어가 X-Sweep-Secret 로 게이트(유저 JWT 대신, 크론 전용).
// - 방금 업로드됐지만 글이 아직 안 만들어진 이미지를 지우지 않도록 GRACE(48h) 이후 것만 삭제.
// 트리거: 이관 전에도 비활성 상태였다(schema.sql 의 board-image-sweep cron 은 주석 처리).
// 필요해지면 Cloud Scheduler → 이 엔드포인트를 X-Sweep-Secret 헤더로 호출하도록 구성.
const GRACE_MS = 48 * 60 * 60 * 1000;

export async function onRequest(context) {
  const { env } = context;

  // 1) 현재 참조 중인 key 집합 (boardReferencedKeys Cloud Function, X-Push-Secret 게이트).
  //    시크릿이 없으면 R2 이미지 key 전체가 열람될 수 있으므로 함수가 헤더를 검증해 거부한다.
  const refRes = await fetch('https://asia-northeast3-anytime-rokafa.cloudfunctions.net/boardReferencedKeys', {
    method: 'POST',
    headers: { 'X-Push-Secret': env.PUSH_SECRET, 'Content-Type': 'application/json' },
  });
  if (!refRes.ok) return Response.json({ status: 'ERROR', step: 'refs' }, { status: 500 });
  const referenced = new Set((await refRes.json()) || []);
  // 참조 목록이 비어 오면 오류일 수 있다(글이 하나도 없을 리는 거의 없음). 그 상태로 지우면
  // 모든 이미지가 고아로 보여 전부 삭제되므로 건너뛴다.
  if (referenced.size === 0) return Response.json({ status: 'SKIPPED', reason: 'empty-refs' });

  // 2) R2 전체를 순회하며 고아(참조X + GRACE 경과) 삭제
  //    저화질 썸네일은 원본과 같은 key + '.thumb' 규약(DB 미기록)이므로,
  //    원본 key 가 참조 중이면 그 썸네일도 참조 중으로 간주한다.
  const cutoff = Date.now() - GRACE_MS;
  let listed = 0, deleted = 0, cursor;
  do {
    const page = await env.EXAM_FILES.list({ limit: 1000, cursor });
    for (const obj of page.objects) {
      listed++;
      const baseKey = obj.key.endsWith('.thumb') ? obj.key.slice(0, -'.thumb'.length) : obj.key;
      const uploadedMs = obj.uploaded ? new Date(obj.uploaded).getTime() : 0;
      if (!referenced.has(obj.key) && !referenced.has(baseKey) && uploadedMs && uploadedMs < cutoff) {
        await env.EXAM_FILES.delete(obj.key);
        deleted++;
      }
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);

  return Response.json({ status: 'OK', listed, deleted, referenced: referenced.size });
}
