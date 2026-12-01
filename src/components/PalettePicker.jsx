// 시간표 색상 테마 피커 — 위에는 고른 색으로 그린 시간표 미리보기(글씨가 읽히는지 바로 보인다),
// 아래는 색 띠 목록. 프로필 설정(인라인)과 홈 바텀시트 두 곳에서 같은 컴포넌트를 쓴다.
// 고른 테마는 lib/palettes 가 기기(localStorage)에 저장하고 'palettechange' 로 즉시 반영한다.
import { useEffect, useState } from 'react';
import { PALETTES, usePalette, getCustomPalette, paletteByKey, CUSTOM_KEY, CUSTOM_LABEL } from '../lib/palettes';
import CustomThemeEditor from './CustomThemeEditor';
import Icon from './Icon';
import { lockScroll, unlockScroll } from '../lib/scrollLock';
import '../styles/palette.css';

// 미리보기용 가상 시간표: [요일 열][칸] — 숫자는 세로 비중, 이름이 없으면 빈 칸.
const SAMPLE = [
  [['미적분', 2], [null, 1], ['영어회화', 2]],
  [[null, 1], ['물리', 2], ['체력단련', 2]],
  [['국어', 2], ['자율학습', 1], [null, 2]],
  [[null, 2], ['역사', 2], ['화학', 1]],
  [['군사학', 2], [null, 1], ['컴퓨터', 2]],
];
const DAYS = ['월', '화', '수', '목', '금'];

function Preview({ colors, fg }) {
  let n = 0;
  return (
    <div className="pal-preview" aria-hidden="true">
      {SAMPLE.map((col, ci) => (
        <div className="pal-pv-col" key={ci}>
          <span className="pal-pv-day">{DAYS[ci]}</span>
          {col.map(([name, w], ri) => (
            name
              ? <span key={ri} className="pal-pv-cell" style={{ flexGrow: w, background: colors[n++ % colors.length], color: fg }}>{name}</span>
              : <span key={ri} className="pal-pv-gap" style={{ flexGrow: w }} />
          ))}
        </div>
      ))}
    </div>
  );
}

// 색 띠 한 줄 — 10색을 이어 붙여 팔레트 전체 인상을 한눈에 보여준다.
function Band({ colors }) {
  return (
    <span className="pal-band" aria-hidden="true">
      {colors.map((c, i) => <span key={i} style={{ background: c }} />)}
    </span>
  );
}

// 파일 순서가 곧 분류다(차분 → 선명 → 어두운). 경계 키만 알면 된다.
const cut = (k) => PALETTES.findIndex((p) => p.key === k);
const GROUPS = [
  { id: 'soft', label: '차분한', items: PALETTES.slice(0, cut('coral')) },
  { id: 'vivid', label: '선명한', items: PALETTES.slice(cut('coral'), cut('midnight')) },
  { id: 'dark', label: '어두운', items: PALETTES.slice(cut('midnight')) },
];
const groupOf = (key) => (key === CUSTOM_KEY ? 'custom' : GROUPS.find((g) => g.items.some((p) => p.key === key))?.id ?? 'soft');

export default function PalettePicker() {
  const [key, setKey] = usePalette();
  const [tab, setTab] = useState(() => groupOf(key));
  const [editing, setEditing] = useState(false);
  const custom = getCustomPalette();   // usePalette 리렌더 때 다시 읽혀 편집 결과가 반영된다.
  const cur = paletteByKey(key);
  const items = GROUPS.find((g) => g.id === tab)?.items;

  return (
    <>
      <div className="pal-top">
        <Preview colors={cur.colors} fg={cur.fg} />
        <div className="pal-tabs" role="tablist" aria-label="색상 종류">
          {[...GROUPS, { id: 'custom', label: CUSTOM_LABEL }].map((g) => (
            <button key={g.id} type="button" role="tab" aria-selected={tab === g.id}
              className={`pal-tab${tab === g.id ? ' is-on' : ''}`} onClick={() => setTab(g.id)}>
              {g.label}
            </button>
          ))}
        </div>
      </div>

      <div className="pal-list" role="radiogroup" aria-label="시간표 색상 테마">
        {items && items.map((p) => (
          <button key={p.key} type="button" role="radio" aria-checked={p.key === key}
            className={`pal-row${p.key === key ? ' is-on' : ''}`} onClick={() => setKey(p.key)}>
            <span className="pal-name">{p.label}</span>
            <Band colors={p.colors} />
            <span className="pal-check">{p.key === key && <Icon name="check" size={16} />}</span>
          </button>
        ))}

        {tab === 'custom' && (custom ? (
          <div className="pal-custom">
            <button type="button" role="radio" aria-checked={key === CUSTOM_KEY}
              className={`pal-row${key === CUSTOM_KEY ? ' is-on' : ''}`} onClick={() => setKey(CUSTOM_KEY)}>
              <span className="pal-name">{CUSTOM_LABEL}</span>
              <Band colors={custom.colors} />
              <span className="pal-check">{key === CUSTOM_KEY && <Icon name="check" size={16} />}</span>
            </button>
            <button type="button" className="btn-ghost btn-sm" onClick={() => setEditing(true)}>색 고치기</button>
          </div>
        ) : (
          <div className="pal-empty">
            <p>원하는 색을 직접 골라 나만의 테마를 만들 수 있어요.</p>
            <button type="button" className="btn-add btn-sm" onClick={() => setEditing(true)}>새로 만들기</button>
          </div>
        ))}
      </div>

      {editing && <CustomThemeEditor onClose={() => setEditing(false)} />}
    </>
  );
}

// 홈 ⚙️ 가 여는 바텀시트 — 바깥/✕/Esc 로 닫는다. 선택은 즉시 반영(닫지 않아도 됨).
export function PaletteSheet({ onClose }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    // 시트가 열린 동안 배경(홈) 스크롤 잠금 — 스와치 사이 여백을 드래그해도 뒤 화면이 안 밀린다.
    // position:fixed 로 얼리는 방식(iOS 대응) + 참조 카운트라 위에 편집기가 겹쳐도 안전하다.
    lockScroll();
    return () => {
      window.removeEventListener('keydown', onKey);
      unlockScroll();
    };
  }, [onClose]);

  return (
    <div className="pal-overlay" role="presentation" onClick={onClose}>
      <div className="pal-sheet" role="dialog" aria-modal="true" aria-label="시간표 색상 테마" onClick={(e) => e.stopPropagation()}>
        <div className="pal-sheet-head">
          <h3 className="pal-sheet-title">시간표 색상</h3>
          <button className="pal-sheet-x" onClick={onClose} aria-label="닫기">✕</button>
        </div>
        <p className="pal-sheet-note">과목 색을 골라보세요. 이 기기에만 저장돼요.</p>
        <div className="pal-sheet-body">
          <PalettePicker />
        </div>
      </div>
    </div>
  );
}
