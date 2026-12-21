import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { dayLabel } from '../lib/cache';
import { paletteByKey, usePalette } from '../lib/palettes';
import { buildClassBlocks, layoutTimetable, pad2 } from '../lib/timetableLayout';
const clock = minutes => `${pad2(Math.floor(minutes / 60))}:${pad2(minutes % 60)}`;

// 시간 기준(한 시간 단위 칸) 주간 시간표.
// DB 강의(mine + periods)와 직접 추가한 강의(customClasses)를 하나의 격자에 합쳐 보여준다.
// commonBlocks = 전 생도 공통 비수업 시간(생도대·군사훈련·자율선택형교과).
//   [{ day, startMin, endMin, label }] — 카탈로그(common_block)에서 계산해 온다.
//   DB에 담기지 않는다(생도마다 저장할 이유가 없다) — 격자에만 깔린다.
// showProfessor = 칸에 교수명을 함께 적는다. 교수 상세(한 교수의 담당 시간표)에서는
//   모든 칸이 같은 이름이라 잡음일 뿐이므로 끈다.
// readOnly = 읽기 전용(친구 시간표 보기). 링크·삭제/숨기기 없이 그림만 보여준다.
function TimetableGrid({ mine = [], periods = [], customClasses = [], commonBlocks = [], conflictCells = null, showProfessor = true, readOnly = false, dayHead, onSelect, onDeleteCustom, onHideBlock }) {
  // 사용자가 고른 색 테마 — 바뀌면(다른 화면·시트에서) 이벤트로 여기까지 와서 격자를 재채색한다.
  // prev(리비전)는 '직접설정' 색을 편집했을 때처럼 키는 'custom' 그대로인 채 내용만 바뀐 경우의 재계산 신호.
  const [pkey, , prev] = usePalette();
  // 격자 파생 계산(blocks·days·hours·cells 등)은 입력이 바뀔 때만 재계산한다.
  // 계산은 화면·이미지가 공유하는 lib/timetableLayout 에 있다(저장본이 화면과 같은 그림이 되도록).
  const grid = useMemo(() => {
    const pal = paletteByKey(pkey);
    const classBlocks = buildClassBlocks({ mine, periods, customClasses, colors: pal.colors, fg: pal.fg, showProfessor });
    return layoutTimetable({ classBlocks, periods, commonBlocks });
  }, [mine, periods, customClasses, commonBlocks, showProfessor, pkey, prev]);

  // 같은 칸에 수업이 둘 이상이면 격자는 한 과목만 그리므로, 뱃지로 '모두 보기' 패널을 연다.
  const [open, setOpen] = useState(null); // { d, h }
  const panelRef = useRef(null);
  const triggerRef = useRef(null);
  const openCell = open && !grid.empty ? grid.cells[`${open.d}-${open.h}`] : null;
  const openEntries = openCell && !openCell.block && openCell.entries?.length > 1 ? openCell.entries : null;
  useEffect(() => { if (open) panelRef.current?.focus(); }, [open]);
  // 데이터가 바뀌어 칸이 사라지면 패널도 닫는다.
  const available = !!openEntries;
  useEffect(() => { if (open && !available) setOpen(null); }, [open, available]);
  const closePanel = () => { setOpen(null); triggerRef.current?.focus(); };

  if (grid.empty) {
    return (
      <div className="empty tt-empty">
        <p className="tt-empty-title">아직 시간표가 비어 있어요</p>
        <p className="muted">수업을 검색해 시간표에 추가해 보세요.</p>
        <Link to="/search" className="btn btn-primary tt-empty-cta">강의 검색하기</Link>
        <Link to="/wizard" className="link-btn tt-empty-wiz">마법사로 한 번에 짜기</Link>
        <p className="tt-empty-hint">DB에 없는 수업은 아래 ‘직접 추가’로 넣을 수 있어요.</p>
      </div>
    );
  }

  const { days, hours, periodNoByHour, cells } = grid;
  const hasMultiple = Object.values(cells).some(cell => cell.entries.length > 1);

  return (
    <>
    <div className="tt-wrap">
      <table className="tt" style={hasMultiple ? { minWidth: `calc(max(30px, 1.875rem) + ${5 + days.length * 53}px)` } : undefined}>
        <thead>
          <tr>
            <th className="tt-corner" />
            {days.map((d) => (
              <th key={d}>{dayHead ? dayHead(d) : dayLabel(d)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {hours.map((h) => (
            <tr key={h}>
              <th className="tt-hour">
                {periodNoByHour[h] != null && <span className="tt-period">{periodNoByHour[h]}</span>}
                <span className="tt-h">{pad2(h)}</span>
              </th>
              {days.map((d) => {
                const c = cells[`${d}-${h}`];
                if (c?.skip) return null;
                const conflict = c?.hasOverlap && conflictCells?.has(`${d}-${h}`);
                const multi = c && !c.block && c.entries?.length > 1 ? c.entries.length : 0;
                return (
                  <td
                    key={d}
                    className={[c?.block ? 'tt-td-block' : '', conflict ? 'tt-td-conflict' : '', multi ? 'tt-td-multi' : ''].filter(Boolean).join(' ') || undefined}
                    rowSpan={c && c.span > 1 ? c.span : undefined}
                    style={c && !c.block ? { background: c.color, '--cell-fg': c.fg } : undefined}
                  >
                    {multi > 0 ? (
                      <button
                        type="button"
                        className={`tt-cell tt-multi${c.hasOverlap ? ' tt-multi-warn' : ''}`}
                        aria-expanded={open?.d === d && open?.h === h}
                        aria-label={`${dayLabel(d)} ${pad2(h)}시 같은 시간 수업 ${multi}개 모두 보기${c.hasOverlap ? ' — 시간이 겹칩니다' : ''}`}
                        onClick={(e) => {
                          triggerRef.current = e.currentTarget;
                          setOpen(open?.d === d && open?.h === h ? null : { d, h });
                        }}
                      >
                        <span className="tt-course">{c.title}</span>
                        <span className="tt-multi-count">{c.hasOverlap ? `겹침 ${multi}` : `+${multi - 1}`}</span>
                      </button>
                    ) : c && c.block ? (
                      readOnly ? (
                        <div className="tt-cell tt-cell-block tt-readonly">
                          <span className="tt-course">{c.title}</span>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="tt-cell tt-cell-block"
                          title="공통 공강 시간 — 탭하여 숨기기"
                          onClick={() => onHideBlock?.(c.src)}
                        >
                          <span className="tt-course">{c.title}</span>
                        </button>
                      )
                    ) : c &&
                      (c.custom ? (
                        readOnly ? (
                          <div className="tt-cell tt-cell-custom tt-readonly">
                            <span className="tt-course">{c.title}</span>
                            {c.meta && <span className="tt-meta">{c.meta}</span>}
                            <span className="tt-custom-tag">직접</span>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="tt-cell tt-cell-custom"
                            title="직접 추가한 강의 — 탭하여 삭제"
                            onClick={() => onDeleteCustom?.(c.id, c.title)}
                          >
                            <span className="tt-course">{c.title}</span>
                            {c.meta && <span className="tt-meta">{c.meta}</span>}
                            <span className="tt-custom-tag">직접</span>
                          </button>
                        )
                      ) : onSelect ? (
                        <button type="button" className="tt-cell tt-cell-select" onClick={() => onSelect(c.time)}>
                          <span className="tt-course">{c.title}</span>
                          {c.meta && <span className="tt-meta">{c.meta}</span>}
                        </button>
                      ) : readOnly ? (
                        <div className="tt-cell tt-readonly" title={[c.title, c.meta].filter(Boolean).join(' · ')}>
                          <span className="tt-course">{c.title}</span>
                          {c.meta && <span className="tt-meta">{c.meta}</span>}
                        </div>
                      ) : (
                        /* 칸이 좁아 강의실·교수명은 말줄임될 수 있다 — 전체 문구는 title 로 남긴다 */
                        <Link className="tt-cell" to={c.memoTo} title={`${[c.title, c.meta].filter(Boolean).join(' · ')} — 수업 메모`}>
                          <span className="tt-course">{c.title}</span>
                          {c.meta && <span className="tt-meta">{c.meta}</span>}
                        </Link>
                      ))}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    {openEntries && (
      <div
        className={`tt-multi-panel${openCell.hasOverlap ? ' is-warn' : ''}`}
        role="group"
        tabIndex={-1}
        ref={panelRef}
        aria-label={`${dayLabel(open.d)} ${pad2(open.h)}시 수업 ${openEntries.length}개`}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); closePanel(); } }}
      >
        <div className="tt-multi-head">
          <strong>{dayLabel(open.d)} {pad2(open.h)}시 · 수업 {openEntries.length}개</strong>
          <button type="button" className="link-btn" onClick={closePanel}>닫기</button>
        </div>
        {openCell.hasOverlap && <p className="tt-multi-note" role="status">시간이 실제로 겹치는 수업이 있어요.</p>}
        <ul className="tt-multi-list">
          {openEntries.map((e, i) => (
            <li key={`${e.memoTo || e.id || e.title}-${i}`} className="tt-multi-item">
              <span className="tt-multi-dot" style={{ background: e.color }} aria-hidden="true" />
              <span className="tt-multi-txt">
                <span className="tt-multi-title">{e.title}</span>
                <span className="tt-multi-time">{clock(e.startMin)}–{clock(e.endMin)}</span>
                {e.meta && <span className="tt-multi-meta">{e.meta}</span>}
              </span>
              {e.custom ? (
                !readOnly && onDeleteCustom && <button type="button" className="link-btn tt-op-del" onClick={() => onDeleteCustom?.(e.id, e.title)}>삭제</button>
              ) : onSelect ? (
                <button type="button" className="link-btn" onClick={() => onSelect(e.time)}>선택</button>
              ) : !readOnly && e.memoTo ? (
                <Link className="link-btn" to={e.memoTo}>수업 메모</Link>
              ) : null}
            </li>
          ))}
        </ul>
      </div>
    )}
    </>
  );
}

// 부모(Home)의 무관한 상태 변화로는 리렌더하지 않도록 memo. 입력(mine/periods/customClasses/onDeleteCustom)이
// 같으면 스킵 — Home 의 핸들러는 useCallback 으로 안정화돼 있다.
export default memo(TimetableGrid);
