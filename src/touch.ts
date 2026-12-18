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
}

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

  // ---- 터치 ----
  const touchPxs = (e: TouchEvent) => {
    const list = Array.from(e.touches).slice(0, 2).map((t) => localX(t.clientX));
    return list.length === 2 && list[0] > list[1] ? [list[1], list[0]] : list;
  };
  const onTouchStart = (e: TouchEvent) => {
    e.preventDefault();
    begin(touchPxs(e));
  };
  const onTouchMove = (e: TouchEvent) => {
    e.preventDefault();
    const pxs = touchPxs(e);
    // 손가락 수가 바뀌면 기준을 다시 잡는다.
    if (pxs.length !== anchors.length) begin(pxs);
    else move(pxs);
  };
  const onTouchEnd = (e: TouchEvent) => {
    // 남은 손가락이 있으면 그 손가락으로 계속 이동한다.
    begin(touchPxs(e));
  };

  // ---- 마우스 (데스크톱 확인용) ----
  let mouseDown = false;
  const onMouseDown = (e: MouseEvent) => {
    if (e.button !== 0) return;
    mouseDown = true;
    begin([localX(e.clientX)]);
  };
  const onMouseMove = (e: MouseEvent) => {
    if (mouseDown) move([localX(e.clientX)]);
  };
  const onMouseUp = () => {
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
