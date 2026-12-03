/**
 * Quota readings kept for the run-out forecast, per connection.
 *
 * Every successful quota load anywhere in the panel is a reading of each window's used
 * percent. Readings are persisted to localStorage under the connection's scope (a one-way
 * fingerprint of the server URL, as the request log uses), so a new session to the same
 * server keeps its history and a different server never sees it. Only percentages, reset
 * instants and the panel's own quota cache keys are stored; no credential material.
 */

import { create } from 'zustand';
import { optionalLocalStorage } from '@/services/storage/optionalLocalStorage';
import { HOUR_MS, MINUTE_MS } from '@/utils/time/durations';
import type { QuotaProviderType } from '../providers/types';
import type { QuotaReading, QuotaWindowSeries } from './model';
import { extractForecastWindows, readingTimeMs } from './windows';

const STORAGE_PREFIX = 'cpz.quota-readings.v1:';
/** Readings kept per window: weeks of hourly checks on a weekly window. */
export const MAX_READINGS = 400;
/** A new reading this close to the last one with the same value adds nothing. */
const DEDUPE_MS = 2 * MINUTE_MS;
/** Reset instants that move by less than this are the same window (rolling payload jitter). */
const SAME_WINDOW_MS = 10 * MINUTE_MS;
/** Windows that reset longer ago than this are dropped. */
const KEEP_AFTER_RESET_MS = 6 * HOUR_MS;

export type ReadingSeries = QuotaWindowSeries & { readings: QuotaReading[] };
export type ReadingsBySeries = Record<string, ReadingSeries>;

export const forecastSeriesKey = (provider: string, accountKey: string, windowId: string) =>
  JSON.stringify([provider, accountKey, windowId]);

function load(scope: string): ReadingsBySeries {
  const raw = optionalLocalStorage.getItem(STORAGE_PREFIX + scope);
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const out: ReadingsBySeries = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      const series = value as Partial<ReadingSeries>;
      if (typeof series?.resetAtMs !== 'number' || !Array.isArray(series.readings)) continue;
      out[key] = {
        resetAtMs: series.resetAtMs,
        periodMs: typeof series.periodMs === 'number' ? series.periodMs : null,
        readings: series.readings.filter(
          (reading): reading is QuotaReading =>
            typeof reading?.atMs === 'number' && typeof reading?.used === 'number'
        ),
      };
    }
    return out;
  } catch {
    return {};
  }
}

function save(scope: string, series: ReadingsBySeries) {
  try {
    optionalLocalStorage.setItem(STORAGE_PREFIX + scope, JSON.stringify(series));
  } catch {
    // Quota exceeded: the forecast keeps working from memory for this session.
  }
}

/** Fold one load of an account's quota into its windows' series. Pure. */
export function addQuotaReadings(
  current: ReadingsBySeries,
  provider: QuotaProviderType,
  accountKey: string,
  quota: unknown,
  nowMs: number
): ReadingsBySeries {
  const windows = extractForecastWindows(provider, quota);
  if (!windows.length) return current;
  const atMs = readingTimeMs(quota, nowMs);
  let next = current;
  for (const window of windows) {
    const key = forecastSeriesKey(provider, accountKey, window.id);
    const existing = next[key];
    const sameWindow =
      existing && Math.abs(existing.resetAtMs - window.resetAtMs) <= SAME_WINDOW_MS;
    const readings = sameWindow ? existing.readings : [];
    const last = readings[readings.length - 1];
    if (last && Math.abs(last.atMs - atMs) < DEDUPE_MS && Math.abs(last.used - window.used) < 0.01) {
      continue;
    }
    const merged = [...readings, { atMs, used: window.used }]
      .sort((a, b) => a.atMs - b.atMs)
      .slice(-MAX_READINGS);
    next = {
      ...next,
      [key]: { resetAtMs: window.resetAtMs, periodMs: window.periodMs, readings: merged },
    };
  }
  return next;
}

export function pruneReadings(series: ReadingsBySeries, nowMs: number): ReadingsBySeries {
  const entries = Object.entries(series).filter(
    ([, value]) => value.resetAtMs + KEEP_AFTER_RESET_MS > nowMs
  );
  return entries.length === Object.keys(series).length ? series : Object.fromEntries(entries);
}

interface QuotaReadingsState {
  scope: string | null;
  series: ReadingsBySeries;
  setScope: (scope: string | null) => void;
  record: (provider: QuotaProviderType, accountKey: string, quota: unknown) => void;
}

export const useQuotaReadingsStore = create<QuotaReadingsState>((set, get) => ({
  scope: null,
  series: {},
  setScope: (scope) => {
    if (scope === get().scope) return;
    set({ scope, series: scope ? pruneReadings(load(scope), Date.now()) : {} });
  },
  record: (provider, accountKey, quota) => {
    const { scope, series } = get();
    if (!scope) return;
    const next = pruneReadings(addQuotaReadings(series, provider, accountKey, quota, Date.now()), Date.now());
    if (next === series) return;
    set({ series: next });
    save(scope, next);
  },
}));
