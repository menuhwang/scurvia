import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import { attachTouchNavigation, type Range } from './touch';

export interface Series {
  name: string;
  values: (number | null)[];
}

export interface ChartData {
  x: number[];
  isClock: boolean;
  utc: boolean;
  series: Series[];
}

const COLORS = ['#2563eb', '#dc2626', '#16a34a', '#d97706', '#7c3aed', '#0891b2', '#db2777', '#4b5563'];

export function colorFor(index: number): string {
  return COLORS[index % COLORS.length];
}

export type ScaleMode = 'each' | 'common';

/**
 * uPlot 그래프 하나와 그 위에 뜨는 범례를 관리한다.
 * Y축은 자동 범위를 끄고 직접 관리한다. 그래야 시간축을 확대·이동해도 세로축이
 * 흔들리지 않고, `Y축 맞춤`을 눌렀을 때만 현재 시간 범위에 맞춰진다.
 * 채널별 모드에서는 채널마다 자기 Y 범위(scale)를 갖고, 왼쪽 축은 강조한 채널
 * (없으면 첫 채널)의 눈금을 그 색으로 보여 준다.
 */
export class ChartView {
  private plot: uPlot | null = null;
  private data: ChartData | null = null;
  private colorIndexes: number[] = [];
  private fullX: Range = { min: 0, max: 1 };
  private resizeObserver: ResizeObserver;
  private detachTouch: (() => void) | null = null;

  private xMin = 0;
  private xMax = 1;
  /** 채널별 모드의 채널마다 Y 범위 (data.series와 같은 순서) */
  private yEach: Range[] = [];
  /** 공통 모드의 Y 범위 */
  private yCommon: Range = { min: 0, max: 1 };

  private mode: ScaleMode = 'each';
  /** 강조한 채널 이름 (없으면 null) */
  private focus: string | null = null;
  /** 탭한 시점 (X 값). 없으면 null */
  private cursorX: number | null = null;
  private legendCollapsed = false;
  private legendEl: HTMLElement | null = null;

  constructor(private container: HTMLElement) {
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
  }

  /** 데이터를 바꾼다. keepX가 주어지면 그 시간 범위와 탭한 시점을 유지한다. */
  setData(data: ChartData, colorIndexes: number[], keepX?: Range) {
    this.data = data;
    this.colorIndexes = colorIndexes;

    const xs = data.x;
    this.fullX = xs.length > 1 ? { min: xs[0], max: xs[xs.length - 1] } : { min: (xs[0] ?? 0) - 1, max: (xs[0] ?? 0) + 1 };

    const initialX = keepX ?? this.fullX;
    this.xMin = initialX.min;
    this.xMax = initialX.max;
    if (!keepX) this.cursorX = null;
    if (this.focus != null && !data.series.some((s) => s.name === this.focus)) this.focus = null;
    this.fitAllY(initialX);
    this.build();
  }

  get currentX(): Range | undefined {
    return this.plot ? { min: this.xMin, max: this.xMax } : undefined;
  }

  setX(r: Range) {
    if (!this.plot) return;
    this.xMin = r.min;
    this.xMax = r.max;
    this.plot.setScale('x', { min: r.min, max: r.max });
  }

  /** 전체 보기: 시간축과 세로축을 모두 원래 범위로 돌린다. */
  resetView() {
    this.setX(this.fullX);
    this.fitAllY(this.fullX);
    this.applyY();
  }

  /** Y축 맞춤: 현재 시간 범위는 그대로 두고, 그 안의 값에 세로축을 맞춘다. */
  fitY() {
    this.fitAllY({ min: this.xMin, max: this.xMax });
    this.applyY();
  }

  /** 공통 범위와 채널별 범위를 모두 주어진 시간 범위에 맞춘다. 값이 없으면 이전 범위를 둔다. */
  private fitAllY(xr: Range) {
    const d = this.data;
    if (!d) return;
    const prev = this.yEach;
    this.yEach = d.series.map((s, i) => this.yRangeFor(xr, [s]) ?? prev[i] ?? { min: 0, max: 1 });
    this.yCommon = this.yRangeFor(xr, d.series) ?? this.yCommon;
  }

  private applyY() {
    const u = this.plot;
    if (!u) return;
    u.batch(() => {
      if (this.mode === 'common') u.setScale('y', { ...this.yCommon });
      else this.yEach.forEach((r, i) => u.setScale(scaleKey(i), { ...r }));
    });
    this.renderLegend();
  }

  private scaleOf(i: number): string {
    return this.mode === 'common' ? 'y' : scaleKey(i);
  }

  private focusIndex(): number {
    if (!this.data || this.focus == null) return -1;
    return this.data.series.findIndex((s) => s.name === this.focus);
  }

  /** 지금 설정으로 uPlot을 새로 만든다. 축 구성이 바뀌는 모드·강조 변경에도 쓴다. */
  private build() {
    const data = this.data;
    if (!data) return;
    this.destroy();
    this.container.replaceChildren();

    const n = data.series.length;
    const fi = this.focusIndex();
    // 채널별 모드에서 왼쪽 축에 눈금을 보여 줄 채널
    const axisIdx = fi >= 0 ? fi : 0;

    const scales: uPlot.Scales = {
      x: { time: data.isClock, auto: false, range: () => [this.xMin, this.xMax] },
    };
    if (this.mode === 'common' || n === 0) {
      scales.y = { auto: false, range: () => [this.yCommon.min, this.yCommon.max] };
    } else {
      for (let i = 0; i < n; i++) {
        scales[scaleKey(i)] = { auto: false, range: () => [this.yEach[i].min, this.yEach[i].max] };
      }
    }

    const yAxisScale = this.mode === 'common' || n === 0 ? 'y' : scaleKey(axisIdx);
    const yAxisColor = this.mode === 'each' && n > 0 ? this.colorOf(axisIdx) : undefined;

    const { width, height } = this.size();
    const opts: uPlot.Options = {
      width,
      height,
      pxAlign: false,
      // 하루 중 시각만 있는 데이터는 UTC 기준으로 그대로 표시한다.
      tzDate: data.utc ? (ts) => uPlot.tzDate(new Date(ts * 1000), 'Etc/UTC') : undefined,
      scales,
      // 커서는 uPlot 대신 탭한 시점에 직접 그린다 (아이패드에는 마우스 오버가 없다).
      cursor: { show: false, drag: { x: false, y: false, setScale: false } },
      legend: { show: false },
      series: [
        { label: '시간' },
        ...data.series.map((s, i) => {
          const dim = fi >= 0 && fi !== i;
          return {
            label: s.name,
            scale: this.scaleOf(i),
            stroke: dim ? this.colorOf(i) + '38' : this.colorOf(i),
            width: fi === i ? 2.4 : 1.5,
            spanGaps: true,
            points: { show: false },
          };
        }),
      ],
      axes: [
        { grid: { stroke: '#e5e7eb' } },
        {
          scale: yAxisScale,
          grid: { stroke: '#e5e7eb' },
          size: 60,
          ...(yAxisColor ? { stroke: yAxisColor, border: { show: true, stroke: yAxisColor, width: 2 } } : {}),
        },
      ],
      hooks: { draw: [(u) => this.drawCursor(u)] },
    };

    this.plot = new uPlot(opts, [data.x, ...data.series.map((s) => s.values)] as uPlot.AlignedData, this.container);
    this.detachTouch = attachTouchNavigation(this.plot, {
      getX: () => ({ min: this.xMin, max: this.xMax }),
      setX: (r) => this.setX(r),
      bounds: () => this.fullX,
      onTap: (px) => this.tapAt(px),
    });

    this.legendEl = document.createElement('div');
    this.legendEl.className = 'legend';
    this.container.append(this.legendEl);
    this.renderLegend();
  }

  private colorOf(i: number): string {
    return colorFor(this.colorIndexes[i] ?? i);
  }

  private tapAt(px: number) {
    const u = this.plot;
    if (!u) return;
    this.cursorX = u.posToVal(px, 'x');
    u.redraw(false, false);
    this.renderLegend();
  }

  /** 탭한 시점에 가장 가까운 데이터 행 */
  private cursorIndex(): number {
    const d = this.data;
    if (!d || this.cursorX == null || d.x.length === 0) return -1;
    const i = lowerBound(d.x, this.cursorX);
    if (i <= 0) return 0;
    if (i >= d.x.length) return d.x.length - 1;
    return this.cursorX - d.x[i - 1] <= d.x[i] - this.cursorX ? i - 1 : i;
  }

  private drawCursor(u: uPlot) {
    const d = this.data;
    const idx = this.cursorIndex();
    if (!d || idx < 0) return;
    const xv = d.x[idx];
    if (xv < this.xMin || xv > this.xMax) return;
    const ctx = u.ctx;
    const x = u.valToPos(xv, 'x', true);
    const { top, height } = u.bbox;
    const dpr = devicePixelRatio || 1;
    ctx.save();
    ctx.strokeStyle = '#111827';
    ctx.lineWidth = dpr;
    ctx.setLineDash([4 * dpr, 3 * dpr]);
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x, top + height);
    ctx.stroke();
    ctx.setLineDash([]);
    const fi = this.focusIndex();
    d.series.forEach((s, i) => {
      const v = s.values[idx];
      if (v == null || (fi >= 0 && fi !== i)) return;
      const y = u.valToPos(v, this.scaleOf(i), true);
      if (y < top || y > top + height) return;
      ctx.beginPath();
      ctx.arc(x, y, 4 * dpr, 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.lineWidth = 2 * dpr;
      ctx.strokeStyle = this.colorOf(i);
      ctx.stroke();
    });
    ctx.restore();
  }

  private renderLegend() {
    const el = this.legendEl;
    const d = this.data;
    if (!el || !d) return;
    el.classList.toggle('collapsed', this.legendCollapsed);

    const idx = this.cursorIndex();
    const head = button('lg-head', () => {
      this.legendCollapsed = !this.legendCollapsed;
      this.renderLegend();
    });
    head.setAttribute('aria-expanded', String(!this.legendCollapsed));
    head.append(
      span('lg-time', idx < 0 ? '값을 보려면 그래프를 탭하세요' : `시간 ${formatX(d, d.x[idx])}`),
      span('lg-caret', '▾'),
    );

    const seg = document.createElement('div');
    seg.className = 'lg-seg';
    for (const [m, label] of [['common', '공통'], ['each', '채널별']] as const) {
      const b = button('', () => {
        if (this.mode === m) return;
        this.mode = m;
        this.build();
      });
      b.textContent = label;
      b.setAttribute('aria-pressed', String(this.mode === m));
      seg.append(b);
    }

    const rows = document.createElement('div');
    rows.className = 'lg-rows';
    const fi = this.focusIndex();
    d.series.forEach((s, i) => {
      // 값의 자릿수는 모드와 상관없이 그 채널의 값 범위로 정한다.
      const r = this.yEach[i];
      const dec = decimalsFor(r);
      const row = button('lg-row', () => {
        this.focus = this.focus === s.name ? null : s.name;
        this.build();
      });
      row.style.setProperty('--c', this.colorOf(i));
      if (fi >= 0) row.classList.add(fi === i ? 'on' : 'dim');
      const v = idx >= 0 ? s.values[idx] : null;
      row.append(
        span('lg-swatch', ''),
        span('lg-name', s.name),
        span('lg-value', idx < 0 ? '' : v == null ? '–' : formatNum(v, dec)),
      );
      if (this.mode === 'each') {
        row.append(span('lg-range', `축 ${formatNum(r.min, dec)} ~ ${formatNum(r.max, dec)}`));
      }
      rows.append(row);
    });

    el.replaceChildren(head, seg, rows);
  }

  /** 주어진 시간 범위 안에 보이는 값의 최소·최대에 여백을 더한다. */
  private yRangeFor(xr: Range, series: Series[]): Range | null {
    const d = this.data;
    if (!d || series.length === 0) return null;
    const lo = lowerBound(d.x, xr.min);
    const hi = upperBound(d.x, xr.max);
    let min = Infinity;
    let max = -Infinity;
    for (const s of series) {
      const v = s.values;
      for (let i = lo; i < hi; i++) {
        const y = v[i];
        if (y == null) continue;
        if (y < min) min = y;
        if (y > max) max = y;
      }
    }
    if (!Number.isFinite(min)) return null;
    if (min === max) {
      const pad = Math.abs(min) * 0.1 || 1;
      return { min: min - pad, max: max + pad };
    }
    const pad = (max - min) * 0.05;
    return { min: min - pad, max: max + pad };
  }

  private size() {
    const rect = this.container.getBoundingClientRect();
    return { width: Math.max(200, Math.floor(rect.width)), height: Math.max(150, Math.floor(rect.height) - 8) };
  }

  private resize() {
    if (this.plot) this.plot.setSize(this.size());
  }

  destroy() {
    this.detachTouch?.();
    this.detachTouch = null;
    this.plot?.destroy();
    this.plot = null;
    this.legendEl = null;
  }
}

function scaleKey(i: number): string {
  return `y${i}`;
}

function button(className: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  if (className) b.className = className;
  b.addEventListener('click', onClick);
  return b;
}

function span(className: string, text: string): HTMLSpanElement {
  const s = document.createElement('span');
  s.className = className;
  s.textContent = text;
  return s;
}

/** 범위 폭에 맞춰 소수 자릿수를 정한다 (범위가 좁을수록 더 자세히). */
function decimalsFor(r: Range): number {
  const span = Math.abs(r.max - r.min);
  if (!(span > 0)) return 2;
  return Math.min(6, Math.max(0, 2 - Math.floor(Math.log10(span))));
}

function formatNum(v: number, dec: number): string {
  return v.toLocaleString('ko-KR', { minimumFractionDigits: dec, maximumFractionDigits: dec });
}

function formatX(d: ChartData, x: number): string {
  if (!d.isClock) {
    // 데이터 간격만큼의 자릿수로 보여 준다 (예: 0.01 간격이면 소수 둘째 자리).
    const step = d.x.length > 1 ? Math.abs(d.x[1] - d.x[0]) : 1;
    const dec = step > 0 ? Math.min(6, Math.max(0, -Math.floor(Math.log10(step) + 1e-9))) : 2;
    return formatNum(x, dec);
  }
  const t = new Date(x * 1000);
  const utc = d.utc;
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  const h = utc ? t.getUTCHours() : t.getHours();
  const m = utc ? t.getUTCMinutes() : t.getMinutes();
  const s = utc ? t.getUTCSeconds() : t.getSeconds();
  const ms = utc ? t.getUTCMilliseconds() : t.getMilliseconds();
  const time = `${p(h)}:${p(m)}:${p(s)}${ms ? '.' + p(ms, 3) : ''}`;
  if (utc) return time;
  return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())} ${time}`;
}

function lowerBound(a: number[], v: number): number {
  let lo = 0;
  let hi = a.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (a[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function upperBound(a: number[], v: number): number {
  let lo = 0;
  let hi = a.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (a[mid] <= v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
