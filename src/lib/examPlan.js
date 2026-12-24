import { addDays, mondayOf, cellDate, myExams, normName, rangeOf } from './exam.js';
import { parseHM } from './timetableLayout.js';

// Korea has a fixed offset. Use calendar dates, never repeat an exam on the same weekday.
export const koreaDate = (now = Date.now()) => new Date(Number(now) + 9 * 3600000).toISOString().slice(0, 10);
export const linkStore = user => 'anytime:exam-links:' + JSON.stringify([user.uid, user.metadata?.lastSignInTime]);
export function readExamLinks(user) {
  try { return JSON.parse(localStorage.getItem(linkStore(user))) || {}; }
  catch { return {}; }
}

// 사용자가 직접 고친 시험: { 과목명: [{date, from, to, room}] } — 그 과목의 시험 전체를 대신한다(빈 배열 = 삭제).
export function applyExamEdits(matched, edits = {}) {
  const own = Object.entries(edits).filter(([, list]) => list.length).map(([name, list]) => ({
    ...(matched.find(m => m.courseName === name) ?? { id:'edit:' + name, courseName:name }),
    times: list.map(e => ({ date:e.date, dayOfWeek:new Date(e.date + 'T00:00:00Z').getUTCDay() || 7,
      startPeriod:e.from, endPeriod:e.to, room:e.room, items:[{ name, detail:e.room }], mine:'' })),
  }));
  return [...matched.filter(m => !Object.hasOwn(edits, m.courseName)), ...own];
}

export function examPlans(study, semester, mine, allLinks, today = koreaDate()) {
  const plans = [];
  for (const doc of study.exams) {
    if (!doc.published || doc.year !== semester?.year || doc.term !== semester?.term || !doc.sheets?.length) continue;
    const key = [doc.year, doc.term, doc.kind].join('-');
    const links = allLinks[key] ?? {};
    const count = sheet => myExams(sheet, mine, {}, doc.weekOf, links).length;
    // 담은 과목이 가장 많이 겹치는 학년의 표를 쓴다.
    const sheet = [...doc.sheets].sort((a,b) => count(b) - count(a))[0];
    const edits = allLinks[key + '|edits'] ?? {};
    const matched = applyExamEdits(myExams(sheet, mine, {}, doc.weekOf, links), edits);
    const dates = matched.flatMap(x => x.times.map(t => t.date)).filter(Boolean);
    const range = rangeOf(dates.length ? dates : sheet.cells.map(c => cellDate(c, doc.weekOf)));
    if (!range || today > range.end || today < addDays(range.start, -21)) continue;
    plans.push({doc, matched, grade:sheet.grade, key:'exam:view:' + key, linkId:key, links, edits,
      during:today >= range.start, range});
  }
  return plans.sort((a,b) => a.range.start.localeCompare(b.range.start));
}

// 자동 전환: 첫 시험 전의 마지막 수업이 끝나면 시험표. 위젯(WidgetSchedule.examPeriod, Saved.isExams)과 같은 규칙.
export function examPeriod(blocks, now = Date.now()) {
  const kst = new Date(Number(now) + 9 * 3600000);
  const today = kst.toISOString().slice(0, 10);
  const minute = kst.getUTCHours() * 60 + kst.getUTCMinutes();
  const left = b => b.date > today || (b.date === today && b.endMin > minute);
  const exams = blocks.filter(b => b.date);
  const first = exams.filter(left).sort((a,b) => a.date.localeCompare(b.date) || a.startMin - b.startMin)[0];
  if (!first || first.date > addDays(today, 7)) return false;
  // 시험 기간에는 시험 사이에도 유지한다.
  if (exams.some(b => !left(b) && b.date >= addDays(today, -4))) return true;
  for (let day = today; day <= first.date; day = addDays(day, 1)) {
    const weekday = new Date(day + 'T00:00:00Z').getUTCDay() || 7;
    if (blocks.some(b => !b.date && b.day === weekday
      && !(day === today && b.endMin <= minute) && !(day === first.date && b.endMin > first.startMin))) return false;
  }
  return true;
}

export function widgetExams(study, semester, {mine, periods}, links, today = koreaDate()) {
  const byNo = new Map(periods.map(p => [p.no,p]));
  const exams = [];
  // Large widgets show the whole exam week, including its earlier weekdays.
  const monday = mondayOf(today);
  // 지난 4일의 시험은 '시험 기간 중' 판정에 필요하다(주말을 낀 기간).
  const from = [monday, addDays(today, -4)].sort()[0];
  for (const plan of examPlans(study, semester, mine, links, monday)) {
    for (const course of plan.matched) for (const t of course.times) {
      const date = t.date;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < from || date > addDays(today, 14)) continue;
      const stamp = Date.parse(date + 'T00:00:00Z');
      if (!Number.isFinite(stamp) || new Date(stamp).toISOString().slice(0,10) !== date) continue;
      const start = byNo.get(t.startPeriod)?.startTime;
      const end = byNo.get(t.endPeriod)?.endTime;
      if (![start,end].every(time => /^(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(time))) continue;
      const startMin = parseHM(start);
      const endMin = parseHM(end);
      if (!Number.isInteger(startMin) || !Number.isInteger(endMin) || startMin < 0 || endMin > 1440 || startMin >= endMin) continue;
      // A mixed room field may contain several instructors. Keep details inside the app.
      exams.push({date, day:new Date(stamp).getUTCDay() || 7, startMin, endMin,
        subject:course.courseName, room:''});
    }
  }
  return exams.sort((a,b) => a.date.localeCompare(b.date) || a.startMin - b.startMin);
}
