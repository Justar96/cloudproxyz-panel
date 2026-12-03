import { describe, expect, test } from 'bun:test';
import {
  cleanReadings,
  fitSes,
  forecastQuotaWindow,
  type QuotaReading,
} from '@/features/quota/forecast/model';
import { addQuotaReadings, forecastSeriesKey } from '@/features/quota/forecast/readingsStore';
import { extractForecastWindows } from '@/features/quota/forecast/windows';

const H = 3_600_000;
const START = Date.UTC(2026, 11, 1, 8, 0, 0);
const PERIOD = 5 * H;
const RESET = START + PERIOD;

/** Readings every 30 minutes at a steady pace, with optional deterministic jitter. */
function steady(ratePerHour: number, hours: number, jitter = 0): QuotaReading[] {
  const out: QuotaReading[] = [];
  for (let step = 1; step <= hours * 2; step += 1) {
    const wobble = jitter ? Math.sin(step * 1.7) * jitter : 0;
    out.push({ atMs: START + step * 0.5 * H, used: Math.max(0, ratePerHour * step * 0.5 + wobble) });
  }
  return out;
}

describe('quota run-out forecast', () => {
  test('a slow steady pace lasts until the reset, ending near the extrapolated use', () => {
    const readings = steady(10, 3);
    const forecast = forecastQuotaWindow({ resetAtMs: RESET, periodMs: PERIOD, readings }, START + 3 * H);
    expect(forecast.kind).toBe('forecast');
    if (forecast.kind !== 'forecast') return;
    expect(forecast.method).toBe('ets');
    expect(forecast.runOutMs).toBeNull();
    expect(forecast.risk).toBeLessThan(0.05);
    expect(forecast.usedAtReset).toBeGreaterThan(45);
    expect(forecast.usedAtReset).toBeLessThan(55);
    expect(forecast.ratePerHour).toBeCloseTo(10, 0);
  });

  test('a fast pace runs out before the reset, about when the pace says', () => {
    const readings = steady(25, 2);
    const forecast = forecastQuotaWindow({ resetAtMs: RESET, periodMs: PERIOD, readings }, START + 2 * H);
    if (forecast.kind !== 'forecast') throw new Error(forecast.kind);
    expect(forecast.risk).toBeGreaterThan(0.95);
    expect(forecast.runOutMs).not.toBeNull();
    // 50% used at 2h, 25%/h → 100% at 4h.
    expect(Math.abs((forecast.runOutMs as number) - (START + 4 * H))).toBeLessThan(10 * 60_000);
  });

  test('noisy spend gives an ordered range around the median', () => {
    const readings = steady(22, 3, 4);
    const forecast = forecastQuotaWindow({ resetAtMs: RESET, periodMs: PERIOD, readings }, START + 3 * H);
    if (forecast.kind !== 'forecast') throw new Error(forecast.kind);
    const [low, high] = forecast.usedAtResetRange as [number, number];
    expect(low).toBeLessThanOrEqual(forecast.usedAtReset);
    expect(high).toBeGreaterThanOrEqual(forecast.usedAtReset);
    expect(high - low).toBeGreaterThan(0);
    expect(forecast.risk).toBeGreaterThan(0);
    expect(forecast.risk).toBeLessThanOrEqual(1);
  });

  test('is deterministic for the same readings', () => {
    const series = { resetAtMs: RESET, periodMs: PERIOD, readings: steady(20, 3, 5) };
    expect(forecastQuotaWindow(series, START + 3 * H, 'k')).toEqual(
      forecastQuotaWindow(series, START + 3 * H, 'k')
    );
  });

  test('one reading falls back to the average pace since the window opened, without a range', () => {
    const forecast = forecastQuotaWindow(
      { resetAtMs: RESET, periodMs: PERIOD, readings: [{ atMs: START + H, used: 40 }] },
      START + H
    );
    if (forecast.kind !== 'forecast') throw new Error(forecast.kind);
    expect(forecast.method).toBe('pace');
    expect(forecast.risk).toBeNull();
    expect(forecast.runOutRange).toBeNull();
    // 40%/h from 40% at 1h → 100% at 2.5h.
    expect(forecast.runOutMs).toBe(START + 2.5 * H);
  });

  test('without a window length one reading cannot be forecast', () => {
    const forecast = forecastQuotaWindow(
      { resetAtMs: RESET, periodMs: null, readings: [{ atMs: START + H, used: 40 }] },
      START + H
    );
    expect(forecast.kind).toBe('insufficient');
  });

  test('exhausted, empty and idle windows say so', () => {
    expect(
      forecastQuotaWindow(
        { resetAtMs: RESET, periodMs: PERIOD, readings: [{ atMs: START + H, used: 100 }] },
        START + H
      ).kind
    ).toBe('exhausted');
    expect(forecastQuotaWindow({ resetAtMs: RESET, periodMs: PERIOD, readings: [] }, START).kind).toBe(
      'insufficient'
    );
    expect(
      forecastQuotaWindow(
        { resetAtMs: RESET, periodMs: PERIOD, readings: [{ atMs: START + H, used: 0 }] },
        START + H
      ).kind
    ).toBe('idle');
  });

  test('readings after a drop replace the ones before it, and use never falls', () => {
    const cleaned = cleanReadings(
      {
        resetAtMs: RESET,
        periodMs: PERIOD,
        readings: [
          { atMs: START + 1 * H, used: 60 },
          { atMs: START + 2 * H, used: 5 },
          { atMs: START + 3 * H, used: 4.8 },
          { atMs: START + 4 * H, used: 12 },
        ],
      },
      START + 4 * H
    );
    expect(cleaned.map((reading) => reading.used)).toEqual([5, 5, 12]);
  });

  test('rounding dips between readings keep the history and the pace', () => {
    // 19%/h with a ±2.5 point wobble: dips are noise, not resets.
    const readings: QuotaReading[] = [];
    for (let step = 1; step <= 12; step += 1) {
      readings.push({ atMs: START + step * 0.25 * H, used: 19 * step * 0.25 + Math.sin(step * 1.3) * 2.5 });
    }
    expect(cleanReadings({ resetAtMs: RESET, periodMs: PERIOD, readings }, START + 3 * H)).toHaveLength(12);
    const forecast = forecastQuotaWindow({ resetAtMs: RESET, periodMs: PERIOD, readings }, START + 3 * H);
    if (forecast.kind !== 'forecast') throw new Error(forecast.kind);
    expect(forecast.ratePerHour).toBeGreaterThan(15);
    expect(forecast.ratePerHour).toBeLessThan(23);
  });

  test('ETS fit: a constant series has no spread, a shifting one a responsive alpha', () => {
    expect(fitSes([2, 2, 2, 2, 2]).sigma).toBeCloseTo(0, 6);
    const shifted = fitSes([1, 1, 1, 1, 5, 5, 5, 5, 5, 5]);
    expect(shifted.alpha).toBeGreaterThan(0.5);
    expect(shifted.level).toBeGreaterThan(4.5);
  });
});

describe('quota readings', () => {
  const codex = (used: number, resetAtMs: number) => ({
    status: 'success',
    windows: [{ id: 'five-hour', label: '5h', usedPercent: used, resetLabel: '', resetAtMs, periodHours: 5 }],
  });

  test('reads Codex windows with their reset and length', () => {
    expect(extractForecastWindows('codex', codex(30, RESET))).toEqual([
      { id: 'five-hour', label: '5h', labelKey: undefined, labelParams: undefined, used: 30, resetAtMs: RESET, periodMs: PERIOD },
    ]);
    expect(extractForecastWindows('codex', { ...codex(30, RESET), status: 'error' })).toEqual([]);
  });

  test('appends to the current window, skips repeats, and starts over at a new reset', () => {
    const key = forecastSeriesKey('codex', 'acct.json', 'five-hour');
    let series = addQuotaReadings({}, 'codex', 'acct.json', codex(10, RESET), START + H);
    series = addQuotaReadings(series, 'codex', 'acct.json', codex(10, RESET), START + H + 30_000);
    series = addQuotaReadings(series, 'codex', 'acct.json', codex(20, RESET + 60_000), START + 2 * H);
    expect(series[key].readings.map((reading) => reading.used)).toEqual([10, 20]);
    series = addQuotaReadings(series, 'codex', 'acct.json', codex(3, RESET + PERIOD), RESET + H);
    expect(series[key].readings).toEqual([{ atMs: RESET + H, used: 3 }]);
    expect(series[key].resetAtMs).toBe(RESET + PERIOD);
  });
});
