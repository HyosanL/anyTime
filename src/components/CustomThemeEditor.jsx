// 직접설정(커스텀) 테마 편집기 — 자유 색 여러 개 + 통일 글씨색을 골라 기기에만 저장한다.
// 색은 네이티브 <input type="color"> 로 고른다(OS 컬러피커: 스펙트럼/스포이드/HEX, 의존성 0).
// 저장하면 lib/palettes 가 활성 테마를 'custom' 으로 바꿔 홈·마법사·이미지에 즉시 반영한다.
import { useEffect, useState } from 'react';
import {
  CUSTOM_MIN, CUSTOM_MAX,
  getCustomPalette, setCustomPalette, paletteByKey, getPaletteKey,
} from '../lib/palettes';
import { lockScroll, unlockScroll } from '../lib/scrollLock';

// 처음(커스텀 없음) 열 때의 시작값 — 지금 활성 팔레트의 앞 5색 + 그 글씨색(빈 화면 대신).
function seedFromActive() {
  const pal = paletteByKey(getPaletteKey());
  return { colors: pal.colors.slice(0, 5), fg: pal.fg };
}

// 미리보기 — 고른 배경색 위에 글씨색으로 '글씨' 를 얹어 가독성을 바로 확인한다.
function Preview({ colors, fg }) {
  return (
    <div className="cte-preview" aria-hidden="true">
      {colors.map((c, i) => (
        <span key={i} className="cte-preview-cell" style={{ background: c, color: fg }}>글씨</span>
      ))}
    </div>
  );
}

// 색 스와치(탭하면 네이티브 컬러피커) — 진짜 input 은 위에 투명하게 덮어 라벨 어디를 눌러도 열린다.
function Swatch({ value, onChange, ariaLabel }) {
  return (
    <label className="cte-swatch" style={{ background: value }}>
      <input type="color" value={value} onChange={(e) => onChange(e.target.value)} aria-label={ariaLabel} />
    </label>
  );
}

// WCAG 대비비(글씨색 vs 칸 색). 4.5 미만이면 작은 글씨가 읽기 어렵다.
function lum(hex) {
  const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
}
function contrast(a, b) {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

export default function CustomThemeEditor({ onClose }) {
  const [{ colors, fg }, setState] = useState(() => getCustomPalette() || seedFromActive());

  // Esc 로 닫기 + 배경 스크롤 잠금(홈 시트 위에 겹쳐 떠도 참조 카운트로 안전하게 중첩).
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    lockScroll();
    return () => {
      window.removeEventListener('keydown', onKey);
      unlockScroll();
    };
  }, [onClose]);

  const setColorAt = (i, v) =>
    setState((s) => ({ ...s, colors: s.colors.map((c, ci) => (ci === i ? v : c)) }));
  const removeAt = (i) =>
    setState((s) => (s.colors.length <= CUSTOM_MIN ? s : { ...s, colors: s.colors.filter((_, ci) => ci !== i) }));
  const addColor = () =>
    setState((s) => (s.colors.length >= CUSTOM_MAX
      ? s
      : { ...s, colors: [...s.colors, s.colors[s.colors.length - 1] || '#dbeafe'] }));
  const setFg = (v) => setState((s) => ({ ...s, fg: v }));

  const save = () => { setCustomPalette({ colors, fg }); onClose(); };

  const hardToRead = colors.filter((c) => /^#[0-9a-f]{6}$/i.test(c) && /^#[0-9a-f]{6}$/i.test(fg) && contrast(c, fg) < 4.5).length;
  const canRemove = colors.length > CUSTOM_MIN;
  const canAdd = colors.length < CUSTOM_MAX;

  return (
    <div className="pal-overlay cte-overlay" role="presentation" onClick={onClose}>
      <div className="pal-sheet cte-sheet" role="dialog" aria-modal="true" aria-label="직접설정 테마" onClick={(e) => e.stopPropagation()}>
        <div className="pal-sheet-head">
          <h3 className="pal-sheet-title">직접설정</h3>
          <button className="pal-sheet-x" onClick={onClose} aria-label="닫기">✕</button>
        </div>

        <div className="pal-sheet-body cte-body">
          <Preview colors={colors} fg={fg} />

          <div className="cte-label">색 <span className="cte-count">{colors.length}/{CUSTOM_MAX}</span></div>
          <div className="cte-colors">
            {colors.map((c, i) => (
              <div className="cte-row" key={i}>
                <Swatch value={c} onChange={(v) => setColorAt(i, v)} ariaLabel={`색 ${i + 1}`} />
                <span className="cte-hex">{c.toUpperCase()}</span>
                <button
                  type="button"
                  className="cte-del"
                  onClick={() => removeAt(i)}
                  disabled={!canRemove}
                  aria-label={`색 ${i + 1} 삭제`}
                >✕</button>
              </div>
            ))}
          </div>
          <button type="button" className="cte-add" onClick={addColor} disabled={!canAdd}>
            ＋ 색 추가
          </button>

          <div className="cte-label">글씨색</div>
          <div className="cte-row cte-fg-row">
            <Swatch value={fg} onChange={setFg} ariaLabel="글씨색" />
            <span className="cte-hex">{fg.toUpperCase()}</span>
            <span className="cte-fg-hint">모든 칸에 공통 적용</span>
          </div>
          {hardToRead > 0 && (
            <p className="cte-warn" role="status">글씨가 잘 안 보이는 색이 {hardToRead}개 있어요. 글씨색을 더 진하게(또는 밝게) 바꿔 보세요.</p>
          )}
        </div>

        <p className="pal-sheet-note">이 기기에만 저장돼요.</p>
        <div className="cte-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>취소</button>
          <button type="button" className="btn btn-primary" onClick={save}>저장하고 적용</button>
        </div>
      </div>
    </div>
  );
}
