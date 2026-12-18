import Papa from 'papaparse';

export interface Column {
  name: string;
  /** 원본 셀 문자열 (헤더 제외) */
  raw: string[];
}

export interface CsvTable {
  columns: Column[];
  rowCount: number;
}

export interface TimeAxis {
  /** 오름차순으로 정렬된 X 값 (초 단위) */
  values: number[];
  /** true면 시각(epoch 또는 하루 중 시각), false면 일반 숫자 */
  isClock: boolean;
  /** 날짜 없이 'HH:MM:SS'만 있는 경우: 시간대 보정 없이(UTC 기준) 표시한다. */
  utc: boolean;
}

/**
 * 파일을 브라우저에서만 읽는다. UTF-8이 아니면 EUC-KR(CP949)로 다시 해석한다.
 * 시험 장비가 내보낸 CSV는 한글 헤더가 EUC-KR인 경우가 많다.
 */
export async function readCsvFile(file: File): Promise<CsvTable> {
  const buf = await file.arrayBuffer();
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    text = new TextDecoder('euc-kr').decode(buf);
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  return parseCsvText(text);
}

export function parseCsvText(text: string): CsvTable {
  const result = Papa.parse<string[]>(text, { skipEmptyLines: 'greedy' });
  const rows = result.data;
  if (rows.length < 2) throw new Error('데이터 행이 없습니다.');

  const header = rows[0];
  const width = Math.max(...rows.slice(0, 50).map((r) => r.length));
  const names = Array.from({ length: width }, (_, i) => (header[i] ?? '').trim() || `열 ${i + 1}`);
  const body = rows.slice(1);

  const columns: Column[] = names.map((name, i) => ({
    name,
    raw: body.map((r) => (r[i] ?? '').trim()),
  }));
  return { columns, rowCount: body.length };
}

export function toNumber(s: string): number | null {
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const CLOCK_RE = /^(\d{1,2}):(\d{2})(?::(\d{2}(?:\.\d+)?))?$/;

/** 'HH:MM[:SS.sss]' 또는 날짜/시각 문자열을 초 단위로 바꾼다. */
function toClockSeconds(s: string): number | null {
  const m = CLOCK_RE.exec(s);
  if (m) return Number(m[1]) * 3600 + Number(m[2]) * 60 + (m[3] ? Number(m[3]) : 0);
  // 'YYYY-MM-DD HH:MM:SS' 형식은 Safari가 공백을 못 읽으므로 T로 바꾼다.
  const ms = Date.parse(s.replace(/^(\d{4}[-/]\d{2}[-/]\d{2})\s+/, '$1T').replace(/\//g, '-'));
  return Number.isFinite(ms) ? ms / 1000 : null;
}

/** 값의 90% 이상이 숫자로 읽히는 열을 채널(숫자 열)로 본다. */
export function isNumericColumn(col: Column): boolean {
  let filled = 0;
  let numeric = 0;
  const step = Math.max(1, Math.floor(col.raw.length / 2000));
  for (let i = 0; i < col.raw.length; i += step) {
    const s = col.raw[i];
    if (s === '') continue;
    filled++;
    if (toNumber(s) !== null) numeric++;
  }
  return filled > 0 && numeric / filled >= 0.9;
}

/** 시간 열 후보: 이름에 time/시간/date 등이 있는 열, 없으면 첫 번째 열. */
export function guessTimeColumn(columns: Column[]): number {
  const idx = columns.findIndex((c) => /time|시간|시각|date|timestamp|elapsed|sec/i.test(c.name));
  return idx >= 0 ? idx : 0;
}

export function buildTimeAxis(col: Column): TimeAxis {
  if (isNumericColumn(col)) {
    return { values: col.raw.map((s) => toNumber(s) ?? NaN), isClock: false, utc: false };
  }
  const first = col.raw.find((s) => s !== '') ?? '';
  return {
    values: col.raw.map((s) => toClockSeconds(s) ?? NaN),
    isClock: true,
    utc: CLOCK_RE.test(first),
  };
}

/**
 * 시간 값이 유효한 행만 남기고 시간순으로 정렬한 행 인덱스를 돌려준다.
 * uPlot은 X 값이 오름차순이어야 한다.
 */
export function sortedRowOrder(time: number[]): number[] {
  const order: number[] = [];
  for (let i = 0; i < time.length; i++) if (Number.isFinite(time[i])) order.push(i);
  let sorted = true;
  for (let i = 1; i < order.length; i++) {
    if (time[order[i]] < time[order[i - 1]]) {
      sorted = false;
      break;
    }
  }
  if (!sorted) order.sort((a, b) => time[a] - time[b]);
  return order;
}
