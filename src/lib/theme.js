// 테마: 시스템 설정을 기본으로, 사용자가 라이트/다크로 고정할 수 있다.
// 첫 페인트 전 적용은 index.html 의 인라인 스크립트가 담당하고,
// 여기서는 토글 + 시스템 변경 구독을 처리한다.
import { useEffect, useState } from 'react';
import { SystemBars, SystemBarsStyle } from '@capacitor/core';
import { isNative } from './native';

const KEY = 'theme'; // 'system' | 'light' | 'dark'
// 상태바(theme-color)는 앱 상단바(헤더) 색과 맞춘다: 라이트=흰색, 다크=상단바 배경.
const META = { light: '#ffffff', dark: '#0b0f16' };

const mql = () => window.matchMedia('(prefers-color-scheme: dark)');

export function getPref() {
  try { return localStorage.getItem(KEY) || 'system'; } catch { return 'system'; }
}

export function resolve(pref = getPref()) {
  if (pref === 'light' || pref === 'dark') return pref;
  return mql().matches ? 'dark' : 'light';
}

export function apply(pref = getPref()) {
  const mode = resolve(pref);
  document.documentElement.setAttribute('data-theme', mode);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', META[mode]);
  // DARK = 어두운 배경용(밝은 글자)
  if (isNative) SystemBars.setStyle({ style: mode === 'dark' ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => {});
}

export function setPref(pref) {
  try { localStorage.setItem(KEY, pref); } catch { /* ignore */ }
  apply(pref);
  window.dispatchEvent(new CustomEvent('themechange', { detail: pref }));
}

// 시스템 테마가 바뀌면(사용자가 'system' 모드일 때) 즉시 반영.
export function initTheme() {
  apply();
  const m = mql();
  const onChange = () => { if (getPref() === 'system') apply('system'); };
  m.addEventListener?.('change', onChange);
}

// React 훅: [pref, setPref]
export function useTheme() {
  const [pref, setLocal] = useState(getPref);
  useEffect(() => {
    const onChange = (e) => setLocal(e.detail || getPref());
    window.addEventListener('themechange', onChange);
    return () => window.removeEventListener('themechange', onChange);
  }, []);
  return [pref, setPref];
}
