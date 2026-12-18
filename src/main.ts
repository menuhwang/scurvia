import './style.css';
import { ChartView, colorFor } from './chart';
import {
  buildTimeAxis,
  guessTimeColumn,
  isNumericColumn,
  readCsvFile,
  sortedRowOrder,
  toNumber,
  type CsvTable,
} from './csv';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const fileInput = $<HTMLInputElement>('file-input');
const fileName = $<HTMLSpanElement>('file-name');
const timeSelect = $<HTMLSelectElement>('time-column');
const channelsNav = $<HTMLElement>('channels');
const chartEl = $<HTMLElement>('chart');
const btnReset = $<HTMLButtonElement>('btn-reset');
const btnFitY = $<HTMLButtonElement>('btn-fit-y');

/** 처음 열었을 때 기본으로 켜 둘 채널 수 */
const DEFAULT_CHANNELS = 3;

let table: CsvTable | null = null;
let timeIndex = 0;
let numericCols: number[] = [];
let selected = new Set<number>();
let chart: ChartView | null = null;

fileInput.addEventListener('change', async () => {
  const file = fileInput.files?.[0];
  if (!file) return;
  fileName.textContent = `${file.name} 읽는 중…`;
  try {
    table = await readCsvFile(file);
  } catch (err) {
    fileName.textContent = `읽기 실패: ${(err as Error).message}`;
    return;
  } finally {
    // 같은 파일을 다시 골라도 change 이벤트가 오도록 비운다.
    fileInput.value = '';
  }
  fileName.textContent = `${file.name} · ${table.rowCount.toLocaleString()}행`;

  numericCols = table.columns.map((c, i) => (isNumericColumn(c) ? i : -1)).filter((i) => i >= 0);
  timeIndex = guessTimeColumn(table.columns);

  timeSelect.replaceChildren(
    ...table.columns.map((c, i) => new Option(c.name, String(i), false, i === timeIndex)),
  );
  timeSelect.parentElement!.hidden = false;

  selected = new Set(channelCandidates().slice(0, DEFAULT_CHANNELS));
  renderChannels();
  render();
});

timeSelect.addEventListener('change', () => {
  timeIndex = Number(timeSelect.value);
  selected.delete(timeIndex);
  if (selected.size === 0) selected = new Set(channelCandidates().slice(0, DEFAULT_CHANNELS));
  renderChannels();
  render();
});

btnReset.addEventListener('click', () => chart?.resetView());
btnFitY.addEventListener('click', () => chart?.fitY());

function channelCandidates(): number[] {
  return numericCols.filter((i) => i !== timeIndex);
}

function renderChannels() {
  if (!table) return;
  const cols = channelCandidates();
  if (cols.length === 0) {
    channelsNav.replaceChildren(Object.assign(document.createElement('span'), {
      className: 'hint',
      textContent: '숫자로 된 채널 열이 없습니다.',
    }));
    return;
  }
  channelsNav.replaceChildren(
    ...cols.map((ci, n) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip';
      btn.textContent = table!.columns[ci].name;
      btn.style.setProperty('--c', colorFor(n));
      btn.setAttribute('aria-pressed', String(selected.has(ci)));
      btn.addEventListener('click', () => {
        if (selected.has(ci)) selected.delete(ci);
        else selected.add(ci);
        btn.setAttribute('aria-pressed', String(selected.has(ci)));
        // 채널을 바꿔도 보고 있던 시간 범위는 유지한다.
        render(true);
      });
      return btn;
    }),
  );
}

function render(keepX = false) {
  if (!table) return;
  const time = buildTimeAxis(table.columns[timeIndex]);
  const order = sortedRowOrder(time.values);
  if (order.length === 0) {
    chart?.destroy();
    chart = null;
    chartEl.replaceChildren(Object.assign(document.createElement('p'), {
      className: 'empty',
      textContent: '선택한 시간 열을 숫자나 시각으로 읽을 수 없습니다. 다른 시간 열을 골라 주세요.',
    }));
    setButtons(false);
    return;
  }

  const cols = channelCandidates();
  const active = cols.filter((ci) => selected.has(ci));
  const prevX = keepX ? chart?.currentX : undefined;

  chart ??= new ChartView(chartEl);
  chart.setData(
    {
      x: order.map((r) => time.values[r]),
      isClock: time.isClock,
      utc: time.utc,
      series: active.map((ci) => {
        const raw = table!.columns[ci].raw;
        return { name: table!.columns[ci].name, values: order.map((r) => toNumber(raw[r])) };
      }),
    },
    active.map((ci) => cols.indexOf(ci)),
    prevX,
  );
  setButtons(true);
}

function setButtons(on: boolean) {
  btnReset.disabled = !on;
  btnFitY.disabled = !on;
}
