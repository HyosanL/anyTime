// 바닥 시트를 머리글을 잡고 끌어 닫는다. 문서 한 곳에서 듣기 때문에 시트 컴포넌트는 손대지 않는다.
// 닫기는 바깥 막(오버레이)을 누른 것과 같게 처리한다 — 모든 시트가 그 onClick 으로 닫힌다.
const HANDLES = '.pal-sheet-head, .fbp-head, .fr-reorder-head';
const OMEGA = (2 * Math.PI) / 0.3; // 응답 0.3초, 임계감쇠

// 손을 뗀 속도(px/s)로 밀려갈 지점을 내다보고 시트 절반을 넘으면 닫는다.
export function shouldDismiss(dy, velocity, height) {
  return dy > 0 && dy + (velocity / 1000) * (0.99 / 0.01) > height / 2;
}

// 목표까지 남은 거리 x0, 초기 속도 v0 인 임계감쇠 스프링의 t초 뒤 위치.
export function springAt(x0, v0, t) {
  return (x0 + (v0 + OMEGA * x0) * t) * Math.exp(-OMEGA * t);
}

export function initSheetDrag() {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  let drag = null;
  let frame = 0;
  const offsetOf = (el) => {
    const t = getComputedStyle(el).transform;
    return t === 'none' ? 0 : new DOMMatrix(t).m42;
  };
  const place = (el, y) => { el.style.transform = y ? `translateY(${y}px)` : ''; };

  function settle(el, from, to, velocity, done) {
    cancelAnimationFrame(frame);
    if (reduced.matches) { place(el, to); done?.(); return; }
    const start = performance.now();
    const step = (now) => {
      const t = Math.max(0, now - start) / 1000;
      const left = springAt(from - to, velocity, t);
      if (Math.abs(left) < 0.5 || t > 0.6) { place(el, to); done?.(); return; }
      place(el, to + left);
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  }

  document.addEventListener('pointerdown', (e) => {
    const head = e.target.closest?.(HANDLES);
    if (!head || e.button !== 0 || e.target.closest('button, input, select, a')) return;
    const sheet = head.parentElement;
    const rect = sheet.getBoundingClientRect();
    const base = offsetOf(sheet);
    // 화면 바닥에 붙은 시트만(넓은 화면의 가운데 대화상자는 제외). 되돌아가는 중이면 그 자리에서 다시 잡는다.
    if (!base && window.innerHeight - rect.bottom > 2) return;
    cancelAnimationFrame(frame);
    sheet.style.animation = 'none';
    place(sheet, base);
    drag = { id: e.pointerId, sheet, height: rect.height, startY: e.clientY - base, y: base, trail: [[e.clientY, e.timeStamp]] };
  });

  document.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const raw = e.clientY - drag.startY;
    // 위로는 고무줄 저항
    drag.y = raw >= 0 ? raw : (raw * drag.height * 0.55) / (drag.height + 0.55 * -raw);
    place(drag.sheet, drag.y);
    drag.trail.push([e.clientY, e.timeStamp]);
    if (drag.trail.length > 5) drag.trail.shift();
  });

  function release(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const { sheet, height, y, trail } = drag;
    drag = null;
    const [y0, t0] = trail[0];
    const stale = e.timeStamp - trail[trail.length - 1][1] > 100; // 멈췄다 놓으면 속도 0
    const velocity = stale || e.timeStamp <= t0 ? 0 : ((e.clientY - y0) / (e.timeStamp - t0)) * 1000;
    if (e.type === 'pointerup' && shouldDismiss(y, velocity, height)) {
      settle(sheet, y, height, velocity, () => {
        sheet.parentElement?.click();
        setTimeout(() => { if (sheet.isConnected) place(sheet, 0); }, 0);
      });
    } else {
      settle(sheet, y, 0, velocity);
    }
  }
  document.addEventListener('pointerup', release);
  document.addEventListener('pointercancel', release);

  // iOS 사파리는 touchstart 리스너가 있어야 :active 를 누르는 즉시 그린다.
  document.addEventListener('touchstart', () => {}, { passive: true });
}
