// 시간표 과목 색 테마(팔레트) — 단일 원본.
// 예전엔 같은 파스텔 10색이 TimetableGrid·timetableImage·Wizard 세 곳에 복붙돼 있었다.
// 여기 한 곳에서 정의하고, 사용자가 고른 팔레트는 기기(localStorage)에만 저장한다
// (화면 테마 lib/theme.js 와 같은 패턴 — 'palettechange' 커스텀 이벤트로 즉시 반영).
//
// 각 팔레트는 { colors[10], fg } 로, fg 는 그 테마 '한 벌'의 글자색(테마 안에서 통일).
// 팔레트는 명도(밝기)를 일관되게 짜서 그 하나의 fg 가 10칸 배경 어디에서도 읽히게 한다
// (밝은 테마=어두운 글자, 어두운 테마=밝은 글자). 배색은 팬톤/검증된 조합을 참고.
// 순서는 '인기 많을 법한 순' — 뉴트럴·소프트 파스텔 → 비비드 → 다크.
import { useEffect, useState } from 'react';

const KEY = 'tt-palette';
const CUSTOM_STORE = 'tt-palette-custom';   // 직접설정 팔레트 내용({colors,fg}) — 기기에만.
export const CUSTOM_KEY = 'custom';
export const CUSTOM_LABEL = '직접설정';
export const CUSTOM_MIN = 2;                // 색은 최소 2개
export const CUSTOM_MAX = 10;               // 최대 10개(프리셋과 동일한 상한)

export const PALETTES = [
  // ── 차분한 색(어두운 글자) ───────────────────────────────────────────
  { key: 'default',       label: '기본',       fg: '#1f2937', colors: ['#dbeafe', '#dcfce7', '#fef9c3', '#fce7f3', '#ede9fe', '#ffedd5', '#cffafe', '#fee2e2', '#e0e7ff', '#d1fae5'] },
  { key: 'pastel', label: '파스텔', fg: '#26303c', colors: ['#fed1d3', '#f8c9af', '#f5e3b4', '#c7e3b8', '#bdf7e1', '#a4e2ee', '#cce7fe', '#cdcdfc', '#fdd8ff', '#ffcadd'] },
  { key: 'macaron', label: '마카롱', fg: '#26303c', colors: ['#fdd0b8', '#c4d9b0', '#b5ebfd', '#f6c6db', '#e4e1fe', '#e5d0a6', '#b9edda', '#f4c0c3', '#cfe6ff', '#e0d9ac'] },
  { key: 'cottoncandy', label: '솜사탕', fg: '#26303c', colors: ['#ffcee4', '#aedbfb', '#e9dffe', '#fad0af', '#bbf7e5', '#efc7eb', '#d9e2fe', '#fbc2c1', '#b3f4f7', '#e8cffc'] },
  { key: 'peach', label: '피치', fg: '#26303c', colors: ['#fed2ca', '#f4cbaf', '#fedadc', '#f1d4ae', '#ffdde9', '#e2d6aa', '#fedacd', '#f6c3cd', '#ffe0c3', '#f5cceb'] },
  { key: 'blush', label: '블러쉬', fg: '#26303c', colors: ['#f6cedf', '#f0c4c9', '#f5d6f1', '#f5cac5', '#efdcfe', '#f1c8ba', '#dedbfe', '#ebc2d1', '#f2d9f8', '#f6cad3'] },
  { key: 'lavender', label: '라벤더', fg: '#26303c', colors: ['#d6d2fd', '#becdf6', '#ead4fc', '#b5d6f9', '#f9d4f5', '#a8d7f0', '#e2d4ff', '#c4c9f3', '#f2d3f9', '#bed6fc'] },
  { key: 'mint', label: '민트', fg: '#26303c', colors: ['#bdead5', '#ace1d9', '#cfefcf', '#afe4ea', '#dfefc7', '#b0def1', '#c7eed3', '#a9dfde', '#d7efca', '#b2e5f2'] },
  { key: 'sky', label: '스카이', fg: '#26303c', colors: ['#b8e1fa', '#a8dbe8', '#cfe3fe', '#ace2e1', '#dde3ff', '#aedfd0', '#c6e4fe', '#a9d8eb', '#d6e3ff', '#ade3e9'] },
  { key: 'sage', label: '세이지', fg: '#26303c', colors: ['#c8dfc3', '#b5d7c4', '#dae3c2', '#b3ddd6', '#e8e3c1', '#aed8e0', '#ecdabc', '#afd2e4', '#cbe9d0', '#ebceb7'] },
  { key: 'latte', label: '라떼', fg: '#26303c', colors: ['#ead3c1', '#e3c7bd', '#e9ddc4', '#cbd8c0', '#f8d9d8', '#b6d7d8', '#e0d8f1', '#dbc9b4', '#e1e2c8', '#e7cbd7'] },
  { key: 'french', label: '프렌치', fg: '#26303c', colors: ['#c9daeb', '#e1c6c6', '#d7e2ce', '#bdd9da', '#f2dae4', '#d4d0ba', '#c9e1ed', '#dec6be', '#d0e6d9', '#d7d0e6'] },
  { key: 'butter', label: '버터', fg: '#26303c', colors: ['#eee6b5', '#efd8aa', '#e9f1c0', '#fcd9b1', '#e0f8ca', '#fed2b6', '#cff6cf', '#feccbb', '#c8fbde', '#fed6d2'] },

  // ── 선명한 색(어두운 글자) ───────────────────────────────────────────
  { key: 'coral', label: '코랄', fg: '#1c2430', colors: ['#fb9890', '#ed946c', '#ff9cb3', '#e7a25b', '#f8a1d3', '#eb8eb3', '#ff9f87', '#ee8c94', '#fbaa71', '#e496d3'] },
  { key: 'sunset', label: '선셋', fg: '#1c2430', colors: ['#fd9976', '#f58a8b', '#ff9bba', '#f08fbe', '#f0a1e9', '#eb9a53', '#f1ac56', '#c694ea', '#fca49d', '#fa90a1'] },
  { key: 'candy', label: '캔디', fg: '#1c2430', colors: ['#fda9b5', '#f1a77d', '#e5c878', '#9bd08f', '#74e4d7', '#69caef', '#afc9ff', '#c3aaf3', '#f7b2e7', '#fea69f'] },
  { key: 'tropical', label: '트로피컬', fg: '#1c2430', colors: ['#52d7c1', '#ee94bf', '#dcc363', '#6cd19e', '#f4abec', '#3ccae0', '#fbaf70', '#99c26e', '#c4bcfe', '#fe9c8c'] },
  { key: 'rainbow', label: '레인보우', fg: '#1c2430', colors: ['#fdaba4', '#f3a768', '#e3ca69', '#95d288', '#65e7d1', '#50cef1', '#a6ccfd', '#b8acfd', '#f4b1f7', '#fea0c5'] },
  { key: 'citrus', label: '시트러스', fg: '#1c2430', colors: ['#e3d058', '#b9d162', '#fecb74', '#96df86', '#fdcca6', '#67e1a6', '#ffc3ae', '#2ee0c6', '#fecc92', '#d0d25d'] },
  { key: 'meadow', label: '초원', fg: '#1c2430', colors: ['#99d079', '#73cb87', '#b9d06b', '#58d3a4', '#d4cc60', '#33d0b9', '#e3be55', '#06cccc', '#b2d473', '#c0c257'] },
  { key: 'skyocean', label: '하늘바다', fg: '#1c2430', colors: ['#70ccee', '#5ac7d2', '#8fcbfe', '#64cec1', '#aec7fd', '#74caa6', '#7fcdfa', '#5dc3da', '#a0c9fd', '#62cfce'] },
  { key: 'berry', label: '베리', fg: '#1c2430', colors: ['#e68aaf', '#cf84bf', '#f39098', '#c38eda', '#f6977f', '#a993e6', '#e690c1', '#c685c9', '#f391a8', '#b994e4'] },
  { key: 'jade', label: '옥', fg: '#1c2430', colors: ['#73d4ac', '#7fc88f', '#68dcc7', '#9ac981', '#62dedd', '#adc06e', '#71dab8', '#76c894', '#65ddcf', '#94cc88'] },
  { key: 'denim', label: '데님', fg: '#1c2430', colors: ['#89afd6', '#76a9c7', '#9bb1de', '#73b1c5', '#abb0e1', '#6cb0b8', '#92b2dc', '#78a6c8', '#a1b1e0', '#76b2c9'] },
  { key: 'terracotta', label: '테라코타', fg: '#1c2430', colors: ['#e39e86', '#db918b', '#e5a880', '#df959f', '#e0b17a', '#d792ac', '#e7a486', '#d99185', '#e4ac7e', '#e1979c'] },
  { key: 'amethyst', label: '자수정', fg: '#1c2430', colors: ['#bca1ed', '#9aa0ec', '#d7a0e3', '#83adf2', '#ea9ed1', '#63b2e7', '#cba2eb', '#a59ae7', '#e19fdb', '#93aaf4'] },

  // ── 어두운 색(밝은 글자) ─────────────────────────────────────────────
  { key: 'midnight', label: '미드나잇', fg: '#eef2f7', colors: ['#293b64', '#153a5e', '#393b67', '#00405c', '#453965', '#004150', '#303d67', '#1a385d', '#3d3b67', '#0a405e'] },
  { key: 'deepsea', label: '심해', fg: '#eef2f7', colors: ['#045256', '#024e47', '#085463', '#11513f', '#1a536b', '#204f33', '#00555c', '#004d4a', '#0f5466', '#0b5244'] },
  { key: 'galaxy', label: '갤럭시', fg: '#eef2f7', colors: ['#4b346f', '#353570', '#5d3166', '#1e3e74', '#692f58', '#044365', '#55336c', '#3d316d', '#633060', '#2d3c75'] },
  { key: 'wine', label: '와인', fg: '#eef2f7', colors: ['#6a2433', '#5f2042', '#6e2a21', '#592656', '#6d3103', '#4f295f', '#6e272b', '#621e33', '#6e2d14', '#5f254e'] },
  { key: 'espresso', label: '에스프레소', fg: '#eef2f7', colors: ['#583b23', '#563425', '#574122', '#5a352e', '#534622', '#583232', '#593e24', '#543422', '#564322', '#5a362d'] },
  { key: 'forestnight', label: '딥포레스트', fg: '#eef2f7', colors: ['#214d2c', '#2c461b', '#10523b', '#3b4511', '#035349', '#454004', '#1d5033', '#26461f', '#085340', '#384716'] },
  { key: 'aurora', label: '오로라', fg: '#eef2f7', colors: ['#065541', '#004d51', '#224d77', '#453c6f', '#663a62', '#1b502a', '#045365', '#313e6f', '#5a3e6e', '#01524b'] },
  { key: 'charcoal', label: '차콜', fg: '#eef2f7', colors: ['#373e45', '#403634', '#3b433c', '#3f383f', '#394445', '#3d3831', '#3e3f47', '#3f3536', '#40423a', '#343d42'] },
];

export const DEFAULT_KEY = 'default';
const BY_KEY = Object.fromEntries(PALETTES.map((p) => [p.key, p]));

// ── 직접설정(커스텀) 팔레트 ────────────────────────────────────────────
// 프리셋과 달리 색 개수가 자유(CUSTOM_MIN~CUSTOM_MAX)이고, 색은 과목에 순환 배정된다.
// 내용은 CUSTOM_STORE 에, 선택 여부는 KEY(='custom') 에 저장 — 둘 다 기기(localStorage)에만.
export function getCustomPalette() {
  try {
    const raw = localStorage.getItem(CUSTOM_STORE);
    if (!raw) return null;
    const p = JSON.parse(raw);
    const colors = Array.isArray(p?.colors) ? p.colors.filter((c) => typeof c === 'string' && c) : [];
    if (!colors.length || typeof p.fg !== 'string' || !p.fg) return null;
    return { key: CUSTOM_KEY, label: CUSTOM_LABEL, fg: p.fg, colors };
  } catch {
    return null;
  }
}

export function hasCustomPalette() {
  return getCustomPalette() != null;
}

// 저장하고 활성 테마를 custom 으로 바꾼다(아래 setPaletteKey 가 rev 증가 + 이벤트 발생을 맡음).
export function setCustomPalette({ colors, fg }) {
  const clean = {
    colors: (colors || []).filter((c) => typeof c === 'string' && c).slice(0, CUSTOM_MAX),
    fg: typeof fg === 'string' && fg ? fg : '#1f2937',
  };
  try { localStorage.setItem(CUSTOM_STORE, JSON.stringify(clean)); } catch { /* ignore */ }
  setPaletteKey(CUSTOM_KEY);
}

export function paletteByKey(key) {
  // custom 은 저장본을 읽어 오고, 아직 안 만들었으면 기본 테마로 폴백(깨지지 않게).
  if (key === CUSTOM_KEY) return getCustomPalette() || BY_KEY[DEFAULT_KEY];
  return BY_KEY[key] || BY_KEY[DEFAULT_KEY];
}

export function getPaletteKey() {
  try {
    const k = localStorage.getItem(KEY);
    if (k === CUSTOM_KEY) return hasCustomPalette() ? CUSTOM_KEY : DEFAULT_KEY;
    return k && BY_KEY[k] ? k : DEFAULT_KEY;
  } catch {
    return DEFAULT_KEY;
  }
}

export function getColors(key = getPaletteKey()) {
  return paletteByKey(key).colors;
}

// 그 테마의 통일 글자색(모든 칸 공통). 배경 명도에 맞춰 미리 정해 둔 값이라 항상 읽힌다.
export function getFg(key = getPaletteKey()) {
  return paletteByKey(key).fg;
}

// 리비전 — 키는 'custom' 그대로인 채 색만 바뀌는 편집에도 소비처가 다시 그리도록 함께 실어 보낸다.
let REV = 0;

export function setPaletteKey(key) {
  const k = (key === CUSTOM_KEY && hasCustomPalette())
    ? CUSTOM_KEY
    : (BY_KEY[key] ? key : DEFAULT_KEY);
  try { localStorage.setItem(KEY, k); } catch { /* ignore */ }
  REV += 1;
  window.dispatchEvent(new CustomEvent('palettechange', { detail: { key: k, rev: REV } }));
}

// React 훅: [key, setPaletteKey, rev] — 'palettechange' 를 구독해 홈·마법사·피커가 함께 갱신된다.
// rev 는 custom 편집(키는 그대로 'custom')처럼 '키는 같지만 내용이 바뀐' 경우의 재계산 신호.
export function usePalette() {
  const [state, setLocal] = useState(() => ({ key: getPaletteKey(), rev: REV }));
  useEffect(() => {
    const onChange = (e) => {
      const d = e.detail;
      setLocal({
        key: (d && d.key) || getPaletteKey(),
        rev: d && typeof d.rev === 'number' ? d.rev : REV,
      });
    };
    window.addEventListener('palettechange', onChange);
    return () => window.removeEventListener('palettechange', onChange);
  }, []);
  return [state.key, setPaletteKey, state.rev];
}
