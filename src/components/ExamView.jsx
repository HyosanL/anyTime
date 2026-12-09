import { useMemo, useState } from 'react';
import TimetableGrid from './TimetableGrid';
import { detectConflicts } from '../lib/conflict';
import { addDays, cellDate, columnExams, mondayOf, myExams, normName, splitItems, todayStr } from '../lib/exam';
import '../styles/study.css';

const DAY = ['', '월', '화', '수', '목', '금', '토', '일'];
const md = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;

// 홈 시간표 자리에 대신 뜬다. 고를 것 없이 내 시험을 수업 시간표와 같은 격자로 보여 주고,
// 다른 반·전공은 원할 때만 펼친다.
export default function ExamView({ doc, grade, mine, periods, aliases }) {
  const [pick, setPick] = useState(null);   // null=내 시험, ''=고르는 중, '학년:열'
  const sheet = doc.sheets.find((s) => s.grade === grade) ?? doc.sheets[0];
  const exams = useMemo(() => myExams(sheet, mine, aliases, doc.weekOf), [sheet, mine, aliases, doc.weekOf]);
  const missing = mine.filter((s) => !exams.some((e) => e.id === s.id)).map((s) => s.courseName);

  // 격자에 넣을 모양: [{ id, courseName, times:[{date,dayOfWeek,startPeriod,endPeriod,room}] }]
  let blocks = exams;
  const crowded = [];   // 한 칸에 여러 과목(선택과목) — 칸에 다 못 적어 아래에 푼다.
  if (pick) {
    const [g, col] = pick.split(':').map(Number);
    blocks = columnExams(doc.sheets.find((s) => s.grade === g), col).map((c, i) => {
      const items = splitItems(c.text);
      const time = { date: cellDate(c, doc.weekOf), dayOfWeek: c.day, startPeriod: c.from, endPeriod: c.to, room: items.length === 1 ? items[0].detail : '' };
      if (items.length > 1) crowded.push({ ...time, items });
      return { id: `col${i}`, courseCode: `col${i}`, courseName: items.length === 1 ? items[0].name : `${items[0].name} 외 ${items.length - 1}`, times: [time] };
    });
  }

  // 주가 갈리면 주마다 격자를 따로 그린다.
  const weeks = [...new Set(blocks.flatMap((b) => b.times.map((t) => mondayOf(t.date))))].sort().map((week) => ({
    week,
    mine: blocks.map((b) => ({ ...b, times: b.times.filter((t) => mondayOf(t.date) === week) })).filter((b) => b.times.length),
  }));
  const today = todayStr();

  return (
    <div className="exam">
      {pick !== null && (
        <div className="exam-pick">
          <select aria-label="다른 반·전공" value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="" disabled>반·전공 고르기</option>
            {doc.sheets.map((s) => (
              <optgroup key={s.grade} label={`${s.grade}학년`}>
                {s.columns.map((c, i) => <option key={i} value={`${s.grade}:${i}`}>{s.grade}학년 {c}</option>)}
              </optgroup>
            ))}
          </select>
        </div>
      )}

      {weeks.map((w) => (
        <section key={w.week}>
          <TimetableGrid mine={w.mine} periods={periods} showProfessor={false} readOnly dayHead={(d) => {
            const date = addDays(w.week, d - 1);
            return <span className={date === today ? 'exam-today' : undefined}>{DAY[d]}<small>{md(date)}</small></span>;
          }} />
          {/* 격자는 겹친 시험 중 하나만 그린다 — 가려진 것을 말로 알린다. */}
          {detectConflicts({ mine: w.mine, periods }).pairs.map((p) => (
            <p key={p.a + p.b} className="study-warn" role="alert">시험 시간이 겹칩니다: {p.a}, {p.b}</p>
          ))}
        </section>
      ))}
      {crowded.map((c) => (
        <p key={`${c.date}-${c.startPeriod}`} className="exam-note">
          {md(c.date)} {c.startPeriod}~{c.endPeriod}교시: {c.items.map((i) => (i.detail ? `${i.name}(${i.detail})` : i.name)).join(', ')}
        </p>
      ))}
      {!pick && !weeks.length && <p className="muted center">내 과목과 맞는 시험이 없습니다.</p>}
      {!pick && missing.length > 0 && <p className="exam-note">시험표에 없는 과목: {missing.join(', ')}</p>}

      <button type="button" className="link-btn" onClick={() => setPick(pick === null ? '' : null)}>
        {pick === null ? '다른 반·전공 보기' : '내 시험으로 돌아가기'}
      </button>
      <p className="exam-note">시험 일정과 강의실은 바뀔 수 있으니 공지를 확인하세요. 오류에 대해 운영자는 책임지지 않습니다.</p>
    </div>
  );
}

// 과목명이 바뀐 경우를 잇는다: 이수과정의 '현재 수업명(aka)'을 양방향 별칭으로.
export function aliasMap(curricula) {
  const map = {};
  for (const cur of curricula) {
    for (const c of cur.courses) {
      for (const a of c.aka ?? []) {
        (map[normName(c.name)] ??= []).push(a);
        (map[normName(a)] ??= []).push(c.name);
      }
    }
  }
  return map;
}
