import { renderSurface } from './surfaceRules.js';

const endpoint = 'https://anytime.rokafa.app/app-surface-v1.json';
const key = 'anytime:surface-v1';
const ttl = 7 * 86400000;
export function startSurface({ doc = document, win = window, now = Date.now, request = fetch } = {}) {
  let current, pending, last = -Infinity;
  let style;
  function apply(text) {
    if (text === current) return;
    const css = renderSurface(text);
    if (!style) {
      style = doc.createElement('style');
      style.id = 'anytime-surface';
      doc.head.append(style);
    }
    style.textContent = css;
    current = text;
  }
  // Never hold up local startup or require storage access to open the app.
  try {
    const saved = JSON.parse(win.localStorage.getItem(key));
    const age = now() - saved?.time;
    if (age >= 0 && age < ttl) apply(saved.text);
    else win.localStorage.removeItem(key);
  } catch { /* built-in defaults */ }
  async function load() {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await request(endpoint, { mode: 'cors', credentials: 'omit', redirect: 'error',
        cache: 'no-cache', referrerPolicy: 'no-referrer', signal: controller.signal });
      if (!res.ok || res.redirected || !/^application\/json(?:;|$)/i.test(res.headers.get('content-type')) ||
          Number(res.headers.get('content-length')) > 160000) return false;
      const text = await res.text();
      apply(text);
      try { win.localStorage.setItem(key, JSON.stringify({ time: now(), text })); } catch { /* full disk */ }
      return true;
    } catch { return false; }
    finally { clearTimeout(timeout); }
  }
  function refresh(force = false) {
    if (pending) return pending;
    if (doc.hidden || win.navigator.onLine === false || (!force && now() - last < 60000)) return Promise.resolve(false);
    last = now();
    pending = load().finally(() => { pending = null; });
    return pending;
  }
  const resume = () => refresh();
  const reconnect = () => refresh(true);
  doc.addEventListener('visibilitychange', resume);
  win.addEventListener('online', reconnect);
  resume();
  return { refresh, stop() {
    doc.removeEventListener('visibilitychange', resume);
    win.removeEventListener('online', reconnect);
  } };
}
