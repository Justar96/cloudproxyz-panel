/**
 * Quota run-out forecast for one quota window.
 *
 * Question: at the pace this account is spending, when does the window hit 100%, and does
 * that happen before it resets?
 *
 * Method (after Hyndman & Athanasopoulos, "Forecasting: Principles and Practice", and the
 * ETS implementations in the open-source R `forecast` package and Nixtla's `statsforecast`):
 *
 * 1. Readings of the window's used percent are recorded each time the panel loads quota.
 *    Fixed windows start empty, so the window start is a known reading of 0%.
 * 2. Cumulative use is resampled onto an even grid and differenced into a spend-per-step
 *    series, which is what is forecast: spend is roughly level with shifts, not trending.
 * 3. That series gets simple exponential smoothing, ETS(A,N,N): level l, smoothing α fitted
 *    by minimising the one-step-ahead squared error, σ from the residuals.
 * 4. The fitted state-space model is simulated forward (seeded, so a render is stable)
 *    until the reset: spend never goes negative, and each path records when it crosses 100%.
 *    Quantiles of those crossing times give the run-out range; the share of paths that cross
 *    before the reset is the run-out risk.
 *
 * With fewer readings than the model needs, it reports the average pace since the window
 * opened, without a range, and says so. Pure: `nowMs` is passed in and nothing here reads a
 * clock or a store.
 */

export interface QuotaReading {
  /** Epoch ms the reading describes. */
  atMs: number;
  /** Percent of the window used, 0..100. */
  used: number;
}

export interface QuotaWindowSeries {
  resetAtMs: number;
  /** Window length; null when the provider does not say, which disables the 0% anchor. */
  periodMs: number | null;
  readings: readonly QuotaReading[];
}

export type QuotaForecast =
  | { kind: 'exhausted'; usedNow: number }
  | { kind: 'idle'; usedNow: number; readings: number }
  | { kind: 'insufficient'; usedNow: number | null; readings: number }
  | {
      kind: 'forecast';
      method: 'ets' | 'pace';
      usedNow: number;
      readings: number;
      /** Mean spend, percent per hour. */
      ratePerHour: number;
      /** Median run-out instant; null when the median path lasts to the reset. */
      runOutMs: number | null;
      /** 10th–90th percentile run-out; null without a simulated range or when it lasts. */
      runOutRange: [number, number | null] | null;
      /** Share of simulated paths that run out before the reset; null for the pace method. */
      risk: number | null;
      /** Percent used at the reset: median, then the 10th–90th percentile range when simulated. */
      usedAtReset: number;
      usedAtResetRange: [number, number] | null;
      resetAtMs: number;
    };

const MIN_STEP_MS = 5 * 60_000;
const MAX_STEP_MS = 2 * 60 * 60_000;
/** Target grid points across the observed span. */
const GRID_POINTS = 48;
const MAX_HORIZON_STEPS = 2_000;
export const FORECAST_PATHS = 2_000;
/** ETS needs this many real readings (the 0% anchor is not one). */
export const MIN_ETS_READINGS = 3;
/** Spend below this, percent per hour, is "not spending". */
const IDLE_RATE = 0.01;

/** Deterministic PRNG (mulberry32, public domain) so a forecast does not flicker. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(random: () => number): number {
  // Box–Muller; 1 - u keeps log away from 0.
  const u = 1 - random();
  const v = random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export function hashSeed(text: string): number {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** A fall larger than this, in points, is an early reset rather than rounding noise. */
const RESET_DROP = 10;

/** Readings of the current window only, time-ordered, monotone (use cannot fall inside one). */
export function cleanReadings(series: QuotaWindowSeries, nowMs: number): QuotaReading[] {
  return cleanWindow(series, nowMs).readings;
}

function cleanWindow(
  series: QuotaWindowSeries,
  nowMs: number
): { readings: QuotaReading[]; restarted: boolean } {
  const start = series.periodMs ? series.resetAtMs - series.periodMs : -Infinity;
  const sorted = series.readings
    .filter(
      (reading) =>
        Number.isFinite(reading.atMs) &&
        Number.isFinite(reading.used) &&
        reading.atMs >= start &&
        reading.atMs <= Math.min(nowMs, series.resetAtMs)
    )
    .map((reading) => ({ atMs: reading.atMs, used: Math.max(0, Math.min(100, reading.used)) }))
    .sort((a, b) => a.atMs - b.atMs);
  // A real drop means an early reset or a correction: only what follows it describes this
  // window. Smaller dips are rounding between reads and are flattened below.
  let from = 0;
  for (let index = 1; index < sorted.length; index += 1) {
    if (sorted[index].used < sorted[index - 1].used - RESET_DROP) from = index;
  }
  const out: QuotaReading[] = [];
  for (const reading of sorted.slice(from)) {
    const previous = out[out.length - 1];
    if (previous && reading.atMs === previous.atMs) {
      previous.used = Math.max(previous.used, reading.used);
    } else {
      out.push({ ...reading, used: Math.max(previous?.used ?? 0, reading.used) });
    }
  }
  return { readings: out, restarted: from > 0 };
}

/** Linear interpolation of cumulative use at `atMs` (points are time-ordered). */
function usedAt(points: readonly QuotaReading[], atMs: number): number {
  if (atMs <= points[0].atMs) return points[0].used;
  for (let index = 1; index < points.length; index += 1) {
    const b = points[index];
    if (atMs <= b.atMs) {
      const a = points[index - 1];
      const span = b.atMs - a.atMs;
      return span > 0 ? a.used + ((b.used - a.used) * (atMs - a.atMs)) / span : b.used;
    }
  }
  return points[points.length - 1].used;
}

/** Spend per grid step between the first and last point. */
export function spendSeries(points: readonly QuotaReading[], stepMs: number): number[] {
  const first = points[0].atMs;
  const last = points[points.length - 1].atMs;
  const steps = Math.max(1, Math.round((last - first) / stepMs));
  const actualStep = (last - first) / steps;
  const out: number[] = [];
  let previous = usedAt(points, first);
  for (let index = 1; index <= steps; index += 1) {
    const current = usedAt(points, first + index * actualStep);
    out.push(Math.max(0, current - previous));
    previous = current;
  }
  return out;
}

export interface SesFit {
  alpha: number;
  level: number;
  sigma: number;
  sse: number;
}

function sesRun(series: readonly number[], alpha: number): { level: number; sse: number } {
  let level = series[0];
  let sse = 0;
  for (let index = 1; index < series.length; index += 1) {
    const error = series[index] - level;
    sse += error * error;
    level += alpha * error;
  }
  return { level, sse };
}

/**
 * ETS(A,N,N): α by golden-section search on the one-step SSE over [0.02, 0.98], the initial
 * level at the first value (as `statsforecast` seeds it for short series).
 */
export function fitSes(series: readonly number[]): SesFit {
  if (series.length < 2) {
    return { alpha: 0.5, level: series[0] ?? 0, sigma: 0, sse: 0 };
  }
  const phi = (Math.sqrt(5) - 1) / 2;
  let lo = 0.02;
  let hi = 0.98;
  let c = hi - phi * (hi - lo);
  let d = lo + phi * (hi - lo);
  let fc = sesRun(series, c).sse;
  let fd = sesRun(series, d).sse;
  for (let iteration = 0; iteration < 40; iteration += 1) {
    if (fc <= fd) {
      hi = d;
      d = c;
      fd = fc;
      c = hi - phi * (hi - lo);
      fc = sesRun(series, c).sse;
    } else {
      lo = c;
      c = d;
      fc = fd;
      d = lo + phi * (hi - lo);
      fd = sesRun(series, d).sse;
    }
  }
  const alpha = (lo + hi) / 2;
  const { level, sse } = sesRun(series, alpha);
  const sigma = Math.sqrt(sse / Math.max(1, series.length - 1));
  return { alpha, level, sigma, sse };
}

function medianGap(readings: readonly QuotaReading[]): number {
  const gaps = readings
    .slice(1)
    .map((reading, index) => reading.atMs - readings[index].atMs)
    .filter((gap) => gap > 0)
    .sort((a, b) => a - b);
  return gaps.length ? gaps[Math.floor((gaps.length - 1) / 2)] : 0;
}

function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return NaN;
  const position = (sorted.length - 1) * q;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  const a = sorted[lower];
  const b = sorted[upper];
  if (!Number.isFinite(a) || !Number.isFinite(b)) return position - lower < 0.5 ? a : b;
  return a + (b - a) * (position - lower);
}

export function forecastQuotaWindow(
  series: QuotaWindowSeries,
  nowMs: number,
  seedKey = '',
  paths = FORECAST_PATHS
): QuotaForecast {
  const { readings, restarted } = cleanWindow(series, nowMs);
  const latest = readings[readings.length - 1];
  if (!latest) return { kind: 'insufficient', usedNow: null, readings: 0 };
  if (latest.used >= 100) return { kind: 'exhausted', usedNow: 100 };
  if (series.resetAtMs <= nowMs) return { kind: 'insufficient', usedNow: latest.used, readings: 0 };

  // After an early reset the period start no longer marks an empty window.
  const windowStart =
    series.periodMs && !restarted ? series.resetAtMs - series.periodMs : null;
  const points =
    windowStart !== null && windowStart < readings[0].atMs
      ? [{ atMs: windowStart, used: 0 }, ...readings]
      : readings;
  if (points.length < 2 || latest.atMs <= points[0].atMs) {
    return { kind: 'insufficient', usedNow: latest.used, readings: readings.length };
  }

  const spanMs = latest.atMs - points[0].atMs;
  const ratePerHour = ((latest.used - points[0].used) / spanMs) * 3_600_000;
  if (ratePerHour < IDLE_RATE && readings.length < MIN_ETS_READINGS) {
    return { kind: 'idle', usedNow: latest.used, readings: readings.length };
  }

  const left = 100 - latest.used;
  const resetAtMs = series.resetAtMs;

  if (readings.length < MIN_ETS_READINGS) {
    // Average pace since the window opened: a point estimate, honest about having no range.
    const runOut = ratePerHour > 0 ? latest.atMs + (left / ratePerHour) * 3_600_000 : Infinity;
    const usedAtReset = Math.min(
      100,
      latest.used + (ratePerHour * (resetAtMs - latest.atMs)) / 3_600_000
    );
    return {
      kind: 'forecast',
      method: 'pace',
      usedNow: latest.used,
      readings: readings.length,
      ratePerHour,
      runOutMs: runOut < resetAtMs ? runOut : null,
      runOutRange: null,
      risk: null,
      usedAtReset,
      usedAtResetRange: null,
      resetAtMs,
    };
  }

  // Never finer than the readings themselves: interpolating between two readings repeats one
  // increment several times, which the fit would read as persistence and chase the noise.
  const stepMs = Math.min(
    MAX_STEP_MS,
    Math.max(MIN_STEP_MS, spanMs / GRID_POINTS, medianGap(readings))
  );
  const spend = spendSeries(points, stepMs);
  const fit = fitSes(spend);
  const actualStep = spanMs / spend.length;
  const horizon = Math.min(MAX_HORIZON_STEPS, Math.ceil((resetAtMs - latest.atMs) / actualStep));

  const random = mulberry32(hashSeed(`${seedKey}|${latest.atMs}|${readings.length}`));
  const crossings: number[] = [];
  const finals: number[] = [];
  let early = 0;
  for (let path = 0; path < paths; path += 1) {
    let level = fit.level;
    let used = latest.used;
    let crossedAt = Infinity;
    for (let step = 1; step <= horizon; step += 1) {
      const error = fit.sigma * gaussian(random);
      const spent = Math.max(0, level + error);
      level = Math.max(0, level + fit.alpha * error);
      const before = used;
      used += spent;
      const stepEnd = Math.min(resetAtMs, latest.atMs + step * actualStep);
      if (used >= 100) {
        const stepStart = latest.atMs + (step - 1) * actualStep;
        const share = spent > 0 ? (100 - before) / spent : 1;
        crossedAt = stepStart + share * (stepEnd - stepStart);
        used = 100;
        break;
      }
      if (stepEnd >= resetAtMs) break;
    }
    if (crossedAt < resetAtMs) early += 1;
    crossings.push(crossedAt);
    finals.push(used);
  }
  crossings.sort((a, b) => a - b);
  finals.sort((a, b) => a - b);

  const median = quantile(crossings, 0.5);
  const p10 = quantile(crossings, 0.1);
  const p90 = quantile(crossings, 0.9);
  const meanRatePerHour = (fit.level / actualStep) * 3_600_000;

  return {
    kind: 'forecast',
    method: 'ets',
    usedNow: latest.used,
    readings: readings.length,
    ratePerHour: meanRatePerHour,
    runOutMs: Number.isFinite(median) && median < resetAtMs ? median : null,
    runOutRange: Number.isFinite(p10) && p10 < resetAtMs ? [p10, Number.isFinite(p90) && p90 < resetAtMs ? p90 : null] : null,
    risk: early / paths,
    usedAtReset: quantile(finals, 0.5),
    usedAtResetRange: [quantile(finals, 0.1), quantile(finals, 0.9)],
    resetAtMs,
  };
}
