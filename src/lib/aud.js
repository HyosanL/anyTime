// 분반 대상(aud) 표기 변환 — CSV 업로드와 관리자 분반 카드가 함께 쓴다(firebase 의존 없음).
// 분반의 대상(aud): 편람에서 붉은 삭선이 아닌 — 즉 들을 수 있는 — (기수, 학과). 저장 형태 ["76:cs","78:*"].
// CSV 표기는 "76기:컴퓨터사이버과학과;76기:전자통신공학과;78기:전체". 비우면 모두에게 열린 분반.
const AUD_DEPT = {
  국제관계학과: 'ir', 국방경영학과: 'biz', 항공우주정책학과: 'pol', 컴퓨터사이버과학과: 'cs', 컴퓨터과학과: 'cs',
  인공지능학과: 'ai', 항공공학과: 'aero', 우주공학과: 'space', 기계공학과: 'mech', 전자통신공학과: 'ee', 시스템공학과: 'sys',
};
const AUD_NAME = { ir: '국제관계학과', biz: '국방경영학과', pol: '항공우주정책학과', cs: '컴퓨터사이버과학과', ai: '인공지능학과', aero: '항공공학과', space: '우주공학과', mech: '기계공학과', ee: '전자통신공학과', sys: '시스템공학과' };
export function parseAud(str) {
  const out = new Set();
  for (const tok of String(str || '').split(/[;；\n]+/)) {
    const m = tok.trim().match(/^(\d{2,3})\s*기?\s*[:：]\s*(.+)$/);
    if (!m) continue;        // "3반"·"76기" 같은 옛 값은 대상 정보가 아니다 — 무시
    const d = m[2].replace(/\s+/g, '');
    if (d === '전체' || d === '*') out.add(`${m[1]}:*`);
    else if (AUD_DEPT[d]) out.add(`${m[1]}:${AUD_DEPT[d]}`);
  }
  return out.size ? [...out].sort() : null;
}
export function audToCsv(aud) {
  return (aud ?? []).map((a) => { const [c, m] = a.split(':'); return `${c}기:${m === '*' ? '전체' : (AUD_NAME[m] ?? m)}`; }).join(';');
}
export const unionAud = (a, b) => (a || b ? [...new Set([...(a ?? []), ...(b ?? [])])].sort() : null);

