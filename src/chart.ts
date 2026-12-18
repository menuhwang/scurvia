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

/**
 * uPlot 그래프 하나를 관리한다.
 * Y축은 자동 범위를 끄고 직접 관리한다. 그래야 시간축을 확대·이동해도 세로축이
 * 흔들리지 않고, `Y축 맞춤`을 눌렀을 때만 현재 시간 범위에 맞춰진다.
 */
export class ChartView {
  private plot: uPlot | null = null;
  private data: ChartData | null = null;
  private fullX: Range = { min: 0, max: 1 };
  private resizeObserver: ResizeObserver;
  private detachTouch: (() => void) | null = null;

  constructor(private container: HTMLElement) {
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
  }

  /** 데이터를 바꾼다. keepX가 주어지면 그 시간 범위를 유지한다. */
  setData(data: ChartData, colorIndexes: number[], keepX?: Range) {
    this.destroy();
    this.data = data;
    this.container.replaceChildren();

    const xs = data.x;
    this.fullX = xs.length > 1 ? { min: xs[0], max: xs[xs.length - 1] } : { min: (xs[0] ?? 0) - 1, max: (xs[0] ?? 0) + 1 };

    const initialX = keepX ?? this.fullX;
    const initialY = this.yRangeFor(initialX) ?? { min: 0, max: 1 };

    const { width, height } = this.size();
    const opts: uPlot.Options = {
      width,
      height,
      pxAlign: false,
      // 하루 중 시각만 있는 데이터는 UTC 기준으로 그대로 표시한다.
      tzDate: data.utc ? (ts) => uPlot.tzDate(new Date(ts * 1000), 'Etc/UTC') : undefined,
      scales: {
        x: { time: data.isClock, auto: false, range: () => [this.xMin, this.xMax] },
        y: { auto: false, range: () => [this.yMin, this.yMax] },
      },
      cursor: {
        // 드래그 선택 확대는 끄고, 확대·이동은 터치 제스처로만 한다.
        drag: { x: false, y: false, setScale: false },
        points: { size: 6 },
      },
      legend: { live: true },
      series: [
        { label: '시간' },
        ...data.series.map((s, i) => ({
          label: s.name,
          stroke: colorFor(colorIndexes[i] ?? i),
          width: 1.5,
          spanGaps: true,
          points: { show: false },
        })),
      ],
      axes: [
        { grid: { stroke: '#e5e7eb' } },
        { grid: { stroke: '#e5e7eb' }, size: 60 },
      ],
    };

    this.xMin = initialX.min;
    this.xMax = initialX.max;
    this.yMin = initialY.min;
    this.yMax = initialY.max;

    this.plot = new uPlot(opts, [xs, ...data.series.map((s) => s.values)] as uPlot.AlignedData, this.container);
    this.detachTouch = attachTouchNavigation(this.plot, {
      getX: () => ({ min: this.xMin, max: this.xMax }),
      setX: (r) => this.setX(r),
      bounds: () => this.fullX,
    });
  }

  private xMin = 0;
  private xMax = 1;
  private yMin = 0;
  private yMax = 1;

  get currentX(): Range | undefined {
    return this.plot ? { min: this.xMin, max: this.xMax } : undefined;
  }

  setX(r: Range) {
    if (!this.plot) return;
    this.xMin = r.min;
    this.xMax = r.max;
    this.plot.setScale('x', { min: r.min, max: r.max });
  }

  private setY(r: Range) {
    if (!this.plot) return;
    this.yMin = r.min;
    this.yMax = r.max;
    this.plot.setScale('y', { min: r.min, max: r.max });
  }

  /** 전체 보기: 시간축과 세로축을 모두 원래 범위로 돌린다. */
  resetView() {
    this.setX(this.fullX);
    const y = this.yRangeFor(this.fullX);
    if (y) this.setY(y);
  }

  /** Y축 맞춤: 현재 시간 범위는 그대로 두고, 그 안의 값에 세로축을 맞춘다. */
  fitY() {
    const y = this.yRangeFor({ min: this.xMin, max: this.xMax });
    if (y) this.setY(y);
  }

  /** 주어진 시간 범위 안에 보이는 값의 최소·최대에 여백을 더한다. */
  private yRangeFor(xr: Range): Range | null {
    const d = this.data;
    if (!d || d.series.length === 0) return null;
    const lo = lowerBound(d.x, xr.min);
    const hi = upperBound(d.x, xr.max);
    let min = Infinity;
    let max = -Infinity;
    for (const s of d.series) {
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
    // 범례 높이만큼 뺀다.
    return { width: Math.max(200, Math.floor(rect.width)), height: Math.max(150, Math.floor(rect.height) - 60) };
  }

  private resize() {
    if (this.plot) this.plot.setSize(this.size());
  }

  destroy() {
    this.detachTouch?.();
    this.detachTouch = null;
    this.plot?.destroy();
    this.plot = null;
  }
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
