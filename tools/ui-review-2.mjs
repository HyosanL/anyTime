// 합성 회귀 검사: 상태 표시줄·알림 배너·주간표·키보드·탭·접근성 CSS.
// 로컬 소스 읽기 전용 — 네트워크·프로세스·파일 쓰기 없음. 실행: node --test tools/ui-review-2.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (p) => readFileSync(fileURLToPath(new URL(`../src/${p}`, import.meta.url)), 'utf8');
const strip = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

// ---- CSS 읽기: 평평한 규칙만(@media 안의 규칙도 규칙으로 취급, 조건은 본문 텍스트로 따로 검사) ----
function rules(css) {
  const out = [];
  for (const m of strip(css).replace(/@import[^;]+;/g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const decls = {};
    for (const d of m[2].split(';')) {
      const i = d.indexOf(':');
      if (i > 0) decls[d.slice(0, i).trim()] = d.slice(i + 1).trim();
    }
    // 쉼표는 괄호 밖에서만 선택자를 가른다(:is(a, b) 안의 쉼표는 그대로)
    const sel = []; let depth = 0, cur = '';
    for (const ch of m[1].trim()) {
      if (ch === '(' || ch === '[') depth++;
      if (ch === ')' || ch === ']') depth--;
      if (ch === ',' && !depth) { sel.push(cur); cur = ''; } else cur += ch;
    }
    sel.push(cur);
    out.push({ sel: sel.map((s) => s.trim().replace(/\s+/g, ' ')), decls });
  }
  return out;
}
const bare = (s) => s.replace(/^:root\s+/, '');
const ORDER = ['base', 'home', 'auth', 'glass', 'layout'].map((n) => rules(read(`styles/${n}.css`)));
const INDEX = read('index.css');
const ALL = [...ORDER.flat(), ...rules(INDEX)]; // index.css 가 맨 뒤(캐스케이드 마지막)
// 선택자 하나의 최종 선언(뒤에 오는 규칙이 이긴다 — 특정도는 :root 접두 규약으로 동급 취급)
const decl = (selector, prop) => {
  let v;
  for (const r of ALL) if (r.sel.some((s) => bare(s) === selector) && prop in r.decls) v = r.decls[prop];
  return v;
};

// ---- 토큰·색 ----
const tokensCss = strip(read('styles/tokens.css'));
const block = (re) => Object.fromEntries([...tokensCss.match(re)[1].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
const LIGHT = block(/:root\s*\{([\s\S]*?)\n\}/);
const DARK = { ...LIGHT, ...block(/:root\[data-theme="dark"\]\s*\{([\s\S]*?)\n\}/) };

const rgb = (h) => { h = h.replace('#', ''); if (h.length === 3) h = [...h].map((c) => c + c).join(''); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); };
const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const mix = (a, b, share) => a.map((v, i) => v * share + b[i] * (1 - share)); // share = a 의 비율
function color(expr, vars) {
  expr = expr.trim();
  let m;
  if ((m = expr.match(/^var\((--[\w-]+)\)$/))) return color(vars[m[1]], vars);
  if (/^#[0-9a-f]{3,6}$/i.test(expr)) return rgb(expr);
  if ((m = expr.match(/^color-mix\(in srgb,\s*(.+?)\s+(\d+)%,\s*(.+)\)$/))) return mix(color(m[1], vars), color(m[3], vars), m[2] / 100);
  throw new Error(`해석 못 하는 색: ${expr}`);
}
const rem = (v) => parseFloat(v) * (v.endsWith('rem') ? 16 : 1);
const THEMES = { light: LIGHT, dark: DARK };

// ---------------------------------------------------------------------------
test('글자 대비 4.5:1 — 배너·태그·안내·토스트 (라이트/다크)', () => {
  const pairs = [
    ['.banner-warn', 'color', 'background'],
    ['.install-banner', 'color', 'background'],
    ['.install-yes', 'color', 'background'],
    ['.tag-primary', 'color', 'background'],
    ['.tag-warn', 'color', 'background'],
    ['.tag-accent', 'color', 'background'],
    ['.tag-success', 'color', 'background'],
    ['.tag', 'color', 'background'],
    ['.status-msg', 'color', 'background'],
    ['.update-toast', 'color', 'background'],
    ['.update-no', 'color', null, '.update-toast'],
  ];
  const bad = [];
  for (const [name, vars] of Object.entries(THEMES)) {
    for (const [sel, fgProp, bgProp, bgSel] of pairs) {
      const fg = decl(sel, fgProp);
      const bg = bgProp ? decl(sel, bgProp) : decl(bgSel, 'background');
      const r = ratio(color(fg, vars), color(bg, vars));
      if (r < 4.5) bad.push(`${name} ${sel}: ${r.toFixed(2)} (${fg} on ${bg})`);
    }
    for (const [fg, bg] of [['--text-3', '--surface'], ['--text-3', '--card'], ['--text-2', '--surface'], ['--text-3', '--primary-weak']]) {
      const r = ratio(color(`var(${fg})`, vars), color(`var(${bg})`, vars));
      if (r < 4.5) bad.push(`${name} ${fg} on ${bg}: ${r.toFixed(2)}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('주간표 글자: 모든 팔레트 배경 위에서 4.5:1, 최소 크기', () => {
  const src = read('lib/palettes.js');
  const pals = [...src.matchAll(/fg:\s*'(#[0-9a-f]{6})',\s*colors:\s*\[([^\]]+)\]/gi)]
    .map((m) => ({ fg: rgb(m[1]), colors: [...m[2].matchAll(/#[0-9a-f]{6}/gi)].map((c) => rgb(c[0])) }));
  assert.ok(pals.length >= 20, `팔레트 해석 ${pals.length}개`);
  const bad = [];
  for (const sel of ['.tt-course', '.tt-meta', '.tt-custom-tag']) {
    const op = parseFloat(decl(sel, 'opacity') ?? '1');
    let worst = Infinity;
    for (const p of pals) for (const bg of p.colors) worst = Math.min(worst, ratio(mix(p.fg, bg, op), bg));
    if (worst < 4.5) bad.push(`${sel} opacity ${op}: 최악 ${worst.toFixed(2)}`);
  }
  assert.deepEqual(bad, []);
  // 5열 격자라 Apple 하한(11pt)까지는 못 올린다 — 의미 있는 글자는 10px 아래로 내려가지 않게 막는다
  for (const sel of ['.tt-course', '.tt-meta', '.tt-period', '.tt-custom-tag', '.tt-multi-count', '.tabbar-item']) {
    assert.ok(rem(decl(sel, 'font-size')) >= 10, `${sel} ${decl(sel, 'font-size')} < 10px`);
  }
});

test('키보드: 글자 입력 중엔 떠 있는 탭·토스트가 입력칸을 가리지 않는다', () => {
  const css = strip(INDEX);
  const m = css.match(/@media \(pointer: coarse\)\s*\{([\s\S]*?\})\s*\}/);
  assert.ok(m, 'pointer: coarse 안에서만 적용해야 한다(데스크톱 키보드 사용자 제외)');
  assert.match(m[1], /\.app:has\(/);
  assert.match(m[1], /\.tabbar/);
  assert.match(m[1], /\.update-toast/);
  assert.match(m[1], /:focus/);
  for (const t of ['checkbox', 'radio', 'button', 'submit']) assert.ok(m[1].includes(`[type="${t}"]`), `${t} 는 키보드를 안 띄운다`);
  assert.ok(!/\bselect\b/.test(m[1]), 'select 는 선택창이라 제외');
  assert.match(css, /:is\(input, textarea\):focus\s*\{[^}]*scroll-margin-top:[^}]*safe-area-inset-top/);
});

test('포커스 링: 버튼·링크는 --primary 윤곽선(3:1 이상), 탭은 안쪽 유지', () => {
  const rule = rules(INDEX).find((r) => r.sel.some((s) => /:focus-visible/.test(s) && /\bbutton\b/.test(s)));
  assert.ok(rule, 'button/a focus-visible 규칙 없음');
  assert.match(rule.decls.outline, /var\(--primary\)/);
  assert.ok(!rule.sel.some((s) => /\b(input|textarea|select)\b/.test(s)), '입력칸은 기존 테두리+링 유지');
  for (const [name, vars] of Object.entries(THEMES)) {
    for (const bg of ['--surface', '--card', '--primary-weak']) {
      const r = ratio(color('var(--primary)', vars), color(`var(${bg})`, vars));
      assert.ok(r >= 3, `${name} primary on ${bg}: ${r.toFixed(2)}`);
    }
  }
  assert.equal(decl('.tabbar-item:focus-visible', 'outline-offset'), '-3px');
  // 주간표 칸: 칸 안쪽 + 그 팔레트 글자색(= 4.5:1 로 검증된 색). 전역 링보다 뒤에 와야 이긴다
  const idx = rules(INDEX);
  const at = (f) => idx.findIndex(f);
  const cell = at((r) => r.sel.includes(':root .tt td .tt-cell:focus-visible'));
  assert.ok(cell > at((r) => r.sel.some((s) => /button/.test(s) && /:focus-visible/.test(s))), '칸 규칙이 전역 링 뒤');
  assert.match(idx[cell].decls.outline, /var\(--cell-fg/);
  assert.match(idx[cell].decls['outline-offset'], /^-\d+px$/);
  assert.match(read('components/TimetableGrid.jsx'), /--cell-fg/, '칸이 --cell-fg 를 실제로 내려준다');
});

test('모션 줄이기: 무한 반복 로더는 0.01ms 로 깜빡이지 않는다', () => {
  const css = strip(INDEX);
  const m = css.match(/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?\})\s*\}/);
  assert.ok(m, 'reduced-motion 규칙 없음');
  assert.match(m[1], /\.ptr-spinner/);
  assert.match(m[1], /\.skeleton/);
  assert.match(m[1], /!important/);
  // 기본 규칙이 무한 반복을 0.01ms 로 줄이는지(= 이 규칙이 필요한 이유) 확인
  assert.match(strip(read('styles/base.css')), /animation-duration:\s*0\.01ms !important/);
});

test('상태 표시줄·알림 배너: 겹침 순서와 색 이음', () => {
  const base = strip(read('styles/base.css'));
  const z = (sel) => parseInt(decl(sel, 'z-index'), 10);
  // 상태바 덮개(35) > 헤더(20); 토스트(90) > 탭(25); 모달(100/200) > 토스트
  const cover = base.match(/\.app-banners:not\(:empty\)::before\s*\{[^}]*z-index:\s*(\d+)/)[1];
  assert.ok(+cover > z('.appbar'), '덮개가 헤더보다 위');
  assert.ok(z('.update-toast') > z('.tabbar'));
  assert.ok(z('.ios-guide-overlay') > z('.update-toast'));
  assert.ok(z('.ntc-overlay') > z('.ios-guide-overlay'));
  assert.equal(decl('html', 'background'), 'var(--status-bar)');
  // 배너가 있으면 헤더는 그 아래에 붙고, 헤더 배경의 '상태바 구간'도 0 이어야 한다
  const hdr = rules(INDEX).find((r) => r.sel.some((s) => /\.app-banners:not\(:empty\)/.test(s) && /page-header/.test(s)));
  assert.ok(hdr, '배너가 있을 때 헤더 배경 규칙 없음');
  assert.ok(!/safe-area-inset-top/.test(hdr.decls.background), '배너 아래 헤더에 상태바 구간이 남는다');
  assert.match(hdr.decls.background, /var\(--status-bar\)/);
  // 상태바 색은 라이트=헤더 흰색, 다크=surface 와 같아야 이어져 보인다
  assert.equal(DARK['--status-bar'], DARK['--surface']);
});

test('터치 대상: 작은 버튼은 보이는 크기 그대로 누르는 영역만 넓힌다', () => {
  const sel = ['.btn-sm', '.link-btn', '.rev-del-btn', '.update-no', '.update-yes'];
  const pos = (s) => { let v; for (const r of ALL) if (r.sel.some((x) => bare(x) === s) && r.decls.position) v = r.decls.position; return v; };
  const rule = rules(INDEX).find((r) => r.sel.some((s) => /::after/.test(s) && /\.btn-sm/.test(s)));
  assert.ok(rule, '::after 확장 규칙 없음');
  assert.match(rule.decls.inset, /^-\d+px/);
  assert.match(rule.decls['pointer-events'] ?? 'auto', /auto/);
  for (const s of sel) {
    assert.ok(!['absolute', 'fixed', 'sticky'].includes(pos(s)), `${s} 가 position: ${pos(s)} — relative 로 바꾸면 깨진다`);
    assert.ok(rule.sel.some((x) => x.includes(s)), `${s} 누락`);
  }
  assert.match(strip(INDEX), /:is\(\.btn-sm[^)]*\)\s*\{\s*position:\s*relative/);
});

test('index.css 규약: 부팅용 CSS 6개만 가져오고, 규칙은 :root 접두', () => {
  const css = strip(INDEX);
  const imports = [...css.matchAll(/@import\s+'\.\/styles\/([\w-]+)\.css'/g)].map((m) => m[1]);
  assert.deepEqual(imports, ['tokens', 'base', 'home', 'auth', 'glass', 'layout']);
  assert.ok(css.lastIndexOf('@import') < css.indexOf('{', css.lastIndexOf('@import')), '@import 는 규칙보다 앞');
  for (const r of rules(INDEX.replace(/@import[^;]+;/g, ''))) {
    for (const s of r.sel) assert.ok(s.startsWith(':root'), `:root 없음 → 지연 로드 CSS 에 진다: ${s}`);
  }
});

test('약한 네트워크: 부팅 CSS 가 외부 글꼴·원격 자원을 기다리지 않는다', () => {
  for (const n of ['tokens', 'base', 'home', 'auth', 'glass', 'layout']) {
    const css = strip(read(`styles/${n}.css`));
    assert.ok(!/@font-face/.test(css), `${n}: @font-face`);
    assert.ok(!/(@import|url\()\s*['"]?https?:/.test(css), `${n}: 원격 url`);
  }
  assert.ok(!/https?:/.test(strip(INDEX).replace(/@import[^;]+;/g, '')), 'index.css 원격 자원');
});

test('지원 화면 밝은·어두운 테마 대비, 시험 표와 알림 설정 접근성', () => {
  const css = strip(read('store-info.css'));
  assert.doesNotMatch(css, /#[a-f0-9]{3,8}\b/i);
  for (const vars of Object.values(THEMES)) {
    for (const [fg,bg] of [['--text','--surface'],['--text-2','--surface'],['--primary','--surface'],['--on-primary','--primary']]) {
      assert.ok(ratio(color(vars[fg],vars), color(vars[bg],vars)) >= 4.5, fg);
    }
  }
  const profile = read('pages/Profile.jsx');
  assert.match(profile,/aria-pressed=\{n === lead\}/);
  assert.ok((profile.match(/role="status"/g) ?? []).length >= 3);
  assert.match(read('components/PushPrompt.jsx'),/role="status"/);
  assert.match(read('components/ExamView.jsx'),/tableLabel=|exam-speech/);
});

test('방침·지원 화면: 앱 뒤로가기를 직접 처리한다(문서를 새로 불러와 셸 리스너가 없음)', () => {
  const src = read('StoreInfo.jsx');
  assert.match(src, /addListener\('backButton'/);
  assert.match(src, /isNativePlatform\(\)/);
  assert.match(src, /history\.back\(\)[\s\S]*location\.assign\('\/'\)/);
  assert.match(src, /\.remove\(\)/, '해제');
});

test('하단 탭: 큰 글자에서도 한 줄, 높이가 변하지 않는다', () => {
  assert.equal(decl('.tabbar-item > span', 'white-space'), 'nowrap');
  assert.match(decl('.tabbar-item > span', 'font-size'), /min\(.*12px\)/);
  assert.equal(decl('.tabbar-item', 'min-width'), '0');
});

test('큰 글자: 분할 선택기·등급 띠는 글자를 세로로 꺾지 않고, 법적 링크는 점 대신 간격으로 나눈다', () => {
  assert.equal(decl('.theme-toggle button', 'white-space'), 'nowrap');
  assert.match(decl('.profile-tiers', 'grid-template-columns'), /auto-fit/);
  assert.equal(decl('.profile-tiers .tier-label', 'word-break'), 'keep-all');
  for (const f of ['pages/Login.jsx', 'pages/Onboarding.jsx']) {
    const src = read(f);
    assert.match(src, /auth-legal/, f);
    assert.ok(!/<\/a> · <a/.test(src), `${f}: 링크 사이 점`);
  }
  // 설정 화면은 법적 링크를 '정보' 묶음의 줄로 둔다.
  for (const href of ['/privacy', '/support']) assert.match(read('pages/Profile.jsx'), new RegExp(`className="set-row set-link" href="${href}"`));
});

test('학점 계산 학기 줄: 글자를 키우면 줄바꿈(가로로 넘치지 않음)', () => {
  const css = strip(read('styles/calc.css'));
  assert.match(css, /\.calc-sem-row\s*\{[^}]*flex-wrap:\s*wrap/);
  assert.match(css, /\.calc-sem-select\s*\{[^}]*min-width:\s*0/);
});

test('합성 화면 감사에서 작던 조작: 시간표 전환·법적 링크는 44px', () => {
  for (const [sel, prop] of [['.tt-switch-btn', 'min-height'], ['.auth-legal a', 'min-height']]) {
    assert.equal(decl(sel, prop), prop === 'min-height' ? '44px' : undefined, sel);
  }
});

test('정보 수정 제안: 누르는 영역 확장', () => {
  assert.match(INDEX, /:root button\.cor-flag-btn::after\s*\{[^}]*inset:\s*-13px/);
});

test('디자인 감사: 강의실 두 줄, 누르는 영역 44pt', () => {
  assert.match(INDEX, /:root \.tt \.tt-meta\s*\{[^}]*-webkit-line-clamp:\s*2/);
  assert.match(INDEX, /:is\(\.react-pill, \.er-daybtn[^)]*\)\s*\{[^}]*min-height:\s*44px/);
});
