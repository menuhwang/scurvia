import type uPlot from 'uplot';

export interface Range {
  min: number;
  max: number;
}

interface NavHandlers {
  getX: () => Range;
  setX: (r: Range) => void;
  /** 이동·확대가 넘어가지 못하는 전체 데이터 범위 */
  bounds: () => Range;
  /** 움직이지 않고 짧게 탭(클릭)했을 때 그 위치(그래프 영역 기준 px) */
  onTap?: (px: number) => void;
}

/** 이보다 적게 움직이고 이보다 짧게 누르면 탭으로 본다. */
const TAP_MOVE_PX = 8;
const TAP_MS = 400;

/** 전체 범위의 이 비율보다 더 좁게는 확대하지 않는다. */
const MIN_SPAN_RATIO = 1e-6;

/**
 * 시간축(X) 전용 터치 탐색.
 * - 두 손가락: 손가락 아래의 시각이 손가락을 따라가도록 확대·축소(+이동)
 * - 한 손가락: 좌우 이동
 * 데스크톱 확인용으로 마우스 드래그 이동과 휠 확대도 붙인다.
 */
export function attachTouchNavigation(u: uPlot, h: NavHandlers): () => void {
  const over = u.over;
  over.style.touchAction = 'none';

  // 제스처 시작 시점의 기준값
  let startRange: Range = h.getX();
  let anchors: { px: number; val: number }[] = [];
  let frame = 0;
  let pending: Range | null = null;

  const localX = (clientX: number) => clientX - over.getBoundingClientRect().left;
  const width = () => over.clientWidth || 1;

  /** 시작 범위 기준으로 픽셀 위치를 값으로 바꾼다. */
  const pxToVal = (px: number) => startRange.min + (px / width()) * (startRange.max - startRange.min);

  const schedule = (r: Range) => {
    pending = clamp(r, h.bounds());
    if (!frame) {
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (pending) h.setX(pending);
        pending = null;
      });
    }
  };

  const begin = (pxs: number[]) => {
    startRange = h.getX();
    anchors = pxs.map((px) => ({ px, val: pxToVal(px) }));
  };

  const move = (pxs: number[]) => {
    const w = width();
    if (anchors.length >= 2 && pxs.length >= 2) {
      const [a, b] = anchors;
      const dpx = pxs[1] - pxs[0];
      // 두 손가락이 거의 겹치면 계산이 불안정하므로 건너뛴다.
      if (Math.abs(dpx) < 10 || Math.abs(b.px - a.px) < 10) return;
      const perPx = (b.val - a.val) / dpx;
      if (perPx <= 0) return;
      const min = a.val - pxs[0] * perPx;
      schedule({ min, max: min + w * perPx });
    } else if (anchors.length >= 1 && pxs.length >= 1) {
      const perPx = (startRange.max - startRange.min) / w;
      const min = anchors[0].val - pxs[0] * perPx;
      schedule({ min, max: min + w * perPx });
    }
  };

  // ---- 탭 감지 ----
  let tap: { x: number; y: number; t: number } | null = null;
  const tapStart = (x: number, y: number) => {
    tap = { x, y, t: performance.now() };
  };
  const tapMove = (x: number, y: number) => {
    if (tap && Math.hypot(x - tap.x, y - tap.y) > TAP_MOVE_PX) tap = null;
  };
  const tapEnd = (clientX: number) => {
    if (tap && performance.now() - tap.t < TAP_MS) h.onTap?.(localX(clientX));
    tap = null;
  };

  // ---- 터치 ----
  const touchPxs = (e: TouchEvent) => {
    const list = Array.from(e.touches).slice(0, 2).map((t) => localX(t.clientX));
    return list.length === 2 && list[0] > list[1] ? [list[1], list[0]] : list;
  };
  const onTouchStart = (e: TouchEvent) => {
    e.preventDefault();
    if (e.touches.length === 1) tapStart(e.touches[0].clientX, e.touches[0].clientY);
    else tap = null;
    begin(touchPxs(e));
  };
  const onTouchMove = (e: TouchEvent) => {
    e.preventDefault();
    if (e.touches.length === 1) tapMove(e.touches[0].clientX, e.touches[0].clientY);
    else tap = null;
    const pxs = touchPxs(e);
    // 손가락 수가 바뀌면 기준을 다시 잡는다.
    if (pxs.length !== anchors.length) begin(pxs);
    else move(pxs);
  };
  const onTouchEnd = (e: TouchEvent) => {
    if (e.type === 'touchend' && e.touches.length === 0 && e.changedTouches.length === 1) {
      tapEnd(e.changedTouches[0].clientX);
    } else tap = null;
    // 남은 손가락이 있으면 그 손가락으로 계속 이동한다.
    begin(touchPxs(e));
  };

  // ---- 마우스 (데스크톱 확인용) ----
  let mouseDown = false;
  const onMouseDown = (e: MouseEvent) => {
    if (e.button !== 0) return;
    mouseDown = true;
    tapStart(e.clientX, e.clientY);
    begin([localX(e.clientX)]);
  };
  const onMouseMove = (e: MouseEvent) => {
    if (!mouseDown) return;
    tapMove(e.clientX, e.clientY);
    move([localX(e.clientX)]);
  };
  const onMouseUp = (e: MouseEvent) => {
    if (mouseDown) tapEnd(e.clientX);
    mouseDown = false;
  };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const r = h.getX();
    const px = localX(e.clientX);
    const at = r.min + (px / width()) * (r.max - r.min);
    const factor = Math.exp(e.deltaY * 0.002);
    schedule({ min: at - (at - r.min) * factor, max: at + (r.max - at) * factor });
  };

  over.addEventListener('touchstart', onTouchStart, { passive: false });
  over.addEventListener('touchmove', onTouchMove, { passive: false });
  over.addEventListener('touchend', onTouchEnd);
  over.addEventListener('touchcancel', onTouchEnd);
  over.addEventListener('mousedown', onMouseDown);
  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('mouseup', onMouseUp);
  over.addEventListener('wheel', onWheel, { passive: false });

  return () => {
    cancelAnimationFrame(frame);
    over.removeEventListener('touchstart', onTouchStart);
    over.removeEventListener('touchmove', onTouchMove);
    over.removeEventListener('touchend', onTouchEnd);
    over.removeEventListener('touchcancel', onTouchEnd);
    over.removeEventListener('mousedown', onMouseDown);
    window.removeEventListener('mousemove', onMouseMove);
    window.removeEventListener('mouseup', onMouseUp);
    over.removeEventListener('wheel', onWheel);
  };
}

/** 범위가 전체 데이터 밖으로 나가지 않게 하고, 너무 넓거나 좁게 확대되지 않게 한다. */
export function clamp(r: Range, b: Range): Range {
  const full = b.max - b.min;
  let span = r.max - r.min;
  if (!(span > 0) || span >= full) return { ...b };
  span = Math.max(span, full * MIN_SPAN_RATIO);
  let min = r.min;
  if (min < b.min) min = b.min;
  if (min + span > b.max) min = b.max - span;
  return { min, max: min + span };
}
