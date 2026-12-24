// 관리자 분반 화면과 올리기(lib/syllabus.js)가 함께 쓰는 순수 함수(firebase 의존 없음).

// 연속 교시를 한 블록으로 묶음: [{day,period}] → [{day,start,end}]
export function groupTimes(slots) {
  const byDay = {};
  for (const s of slots) (byDay[s.day] ??= new Set()).add(s.period);
  const blocks = [];
  for (const day of Object.keys(byDay)) {
    const ps = [...byDay[day]].sort((a, b) => a - b);
    let start = ps[0];
    let prev = ps[0];
    for (let i = 1; i < ps.length; i++) {
      if (ps[i] !== prev + 1) { blocks.push({ day: Number(day), start, end: prev }); start = ps[i]; }
      prev = ps[i];
    }
    blocks.push({ day: Number(day), start, end: prev });
  }
  return blocks;
}
