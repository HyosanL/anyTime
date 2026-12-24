import { useState } from 'react';
import { groupTimes } from '../lib/syllabusPlan';

// 분반 한 개를 그 자리에서 고치는 카드. 교수·강의시간·강의실을 고치고 '저장' 한 번.
// 두 화면이 함께 쓴다: AdminCourse.jsx(과목 하나)와 Admin.jsx 의 "빈 정보 분반".
// 서로 다른 라우트라 페이지 코드를 정적 import 하면 번들이 새므로 이 파일로 뽑아 둔다.
export const DAY_KO = { 1: '월', 2: '화', 3: '수', 4: '목', 5: '금', 6: '토', 7: '일' };

const fmt = (times) => times
  .map((t) => `${DAY_KO[t.dayOfWeek]}${t.startPeriod}${t.endPeriod > t.startPeriod ? `-${t.endPeriod}` : ''}`)
  .join(' ');
const slotsOf = (times) => new Set(times.flatMap((t) => Array.from(
  { length: t.endPeriod - t.startPeriod + 1 }, (_, i) => `${t.dayOfWeek}-${t.startPeriod + i}`)));
const roomsOf = (times) => [...new Set(times.map((t) => t.room).filter(Boolean))];

// 저장·제안 반영으로 값이 바뀌면 입력 상태를 새 값에서 다시 시작한다.
export function SectionCard(props) {
  return <Card key={JSON.stringify([props.s, props.times])} {...props} />;
}

function Card({ s, times, periods, run, open, onToggle, courseName }) {
  const oneRoom = roomsOf(times).length === 1 ? roomsOf(times)[0] : '';
  const [prof, setProf] = useState(s.professorName || '');
  const [slots, setSlots] = useState(() => slotsOf(times));
  const [room, setRoom] = useState(oneRoom);
  const [busy, setBusy] = useState(false);

  const slotKey = (set) => [...set].sort().join();
  const timesDirty = slotKey(slots) !== slotKey(slotsOf(times)) || room.trim() !== oneRoom;
  const dirty = timesDirty || prof.trim() !== (s.professorName || '');
  const days = [1, 2, 3, 4, 5, 6, 7].filter((d) => d <= 5 || times.some((t) => t.dayOfWeek === d));

  const flip = (key) => setSlots((cur) => { const next = new Set(cur); if (!next.delete(key)) next.add(key); return next; });

  async function save() {
    // 강의실 칸이 비었고 원래 시간마다 달랐다면, 겹치는 옛 시간의 강의실을 지킨다.
    const roomFor = (b) => room.trim() || (oneRoom ? null
      : times.find((t) => t.dayOfWeek === b.day && t.startPeriod <= b.end && t.endPeriod >= b.start)?.room) || null;
    const next = groupTimes([...slots].map((k) => { const [day, period] = k.split('-').map(Number); return { day, period }; }));
    setBusy(true);
    await run('set_section', {
      courseCode: s.courseCode, year: s.year, term: s.term, sectionNo: s.sectionNo,
      professorName: prof.trim() || null,
      ...(timesDirty ? { times: next.map((b) => ({ ...b, room: roomFor(b) })) } : {}),
    }, `${s.sectionNo}분반 저장`);
    setBusy(false);
  }

  const remove = () => {
    if (!confirm(`${s.year}-${s.term} ${s.sectionNo}분반과 그 강의시간을 삭제합니다.`)) return;
    run('delete_catalog', { table: 'section', key: { courseCode: s.courseCode, year: s.year, term: s.term, sectionNo: s.sectionNo } }, `${s.sectionNo}분반 삭제`);
  };

  return (
    <div className={`adm-sec-card${open ? ' open' : ''}`}>
      <div className="adm-sec-head">
        <button type="button" className="adm-sec-lead" onClick={onToggle} aria-expanded={open}>
          <span className="adm-sec-no">{courseName ? `${courseName} · ` : ''}{s.sectionNo}분반</span>
          <span className="adm-sec-meta">
            {s.year}-{s.term} · {s.professorName || '교수 미정'} · {fmt(times) || '시간 미정'}
          </span>
          <span className="adm-sec-chevron">{open ? '⌃' : '⌄'}</span>
        </button>
        <button className="rev-del-btn" onClick={remove}>삭제</button>
      </div>

      {open && (
        <div className="adm-sec-body">
          <label className="field">
            <span className="field-label">담당 교수</span>
            <input value={prof} placeholder="교수 미정" maxLength={40} onChange={(e) => setProf(e.target.value)} />
          </label>

          <div className="field">
            <span className="field-label">강의시간</span>
            <div className="sec-grid" style={{ '--days': days.length }}>
              <span />
              {days.map((d) => <span key={d}>{DAY_KO[d]}</span>)}
              {periods.flatMap((p) => [
                <span key={p}>{p}</span>,
                ...days.map((d) => (
                  <button key={`${d}-${p}`} type="button" aria-label={`${DAY_KO[d]} ${p}교시`}
                    aria-pressed={slots.has(`${d}-${p}`)} onClick={() => flip(`${d}-${p}`)}>
                    {slots.has(`${d}-${p}`) ? '✓' : ''}
                  </button>
                )),
              ])}
            </div>
          </div>

          <label className="field">
            <span className="field-label">강의실</span>
            <input value={room} maxLength={40} placeholder={roomsOf(times).join(', ') || '강의실 미정'}
              onChange={(e) => setRoom(e.target.value)} />
          </label>

          <button className="btn-add btn-block" disabled={!dirty || busy} onClick={save}>
            {busy ? '저장 중…' : dirty ? '저장' : '저장됨'}
          </button>
        </div>
      )}
    </div>
  );
}
