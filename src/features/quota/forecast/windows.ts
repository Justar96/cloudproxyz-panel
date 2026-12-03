/**
 * The quota windows a forecast can work on, read structurally from each provider's state.
 *
 * A window qualifies when it reports how much is used and when it resets. Copilot's monthly
 * premium-request allowance has no reset instant and xAI's monthly spend cap is a billing
 * rollover rather than a rate limit, so neither appears here.
 */

import { HOUR_MS, MINUTE_MS } from '@/utils/time/durations';
import type { QuotaProviderType } from '../providers/types';

export interface ForecastWindow {
  id: string;
  label: string;
  labelKey?: string;
  labelParams?: Record<string, string | number>;
  /** Percent used, 0..100. */
  used: number;
  resetAtMs: number;
  periodMs: number | null;
}

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);
const clamp = (value: number) => Math.max(0, Math.min(100, value));
const hours = (value: unknown) => (finite(value) && value > 0 ? value * HOUR_MS : null);

interface LabelledWindow {
  id?: string;
  label?: string;
  labelKey?: string;
  labelParams?: Record<string, string | number>;
  resetAtMs?: number | null;
  periodHours?: number | null;
}

function windowOf(
  row: LabelledWindow,
  id: string,
  used: unknown,
  periodMs: number | null = hours(row.periodHours)
): ForecastWindow | null {
  if (!finite(used) || !finite(row.resetAtMs)) return null;
  return {
    id,
    label: row.label ?? id,
    labelKey: row.labelKey,
    labelParams: row.labelParams,
    used: clamp(used),
    resetAtMs: row.resetAtMs,
    periodMs,
  };
}

const present = <T,>(value: T | null): value is T => value !== null;

export function extractForecastWindows(
  provider: QuotaProviderType,
  quota: unknown
): ForecastWindow[] {
  const state = quota as { status?: string; stale?: boolean } | undefined;
  if (!state || state.status !== 'success' || state.stale) return [];

  switch (provider) {
    case 'claude':
    case 'codex': {
      const windows = (quota as { windows?: (LabelledWindow & { usedPercent?: number | null })[] })
        .windows;
      return (windows ?? [])
        .map((row, index) => windowOf(row, row.id || `window-${index}`, row.usedPercent))
        .filter(present);
    }
    case 'devin': {
      const windows = (
        quota as { windows?: (LabelledWindow & { remainingPercent?: number | null })[] }
      ).windows;
      return (windows ?? [])
        .map((row, index) =>
          windowOf(
            row,
            row.id || `window-${index}`,
            finite(row.remainingPercent) ? 100 - row.remainingPercent : null
          )
        )
        .filter(present);
    }
    case 'antigravity':
    case 'plugin': {
      const groups = (
        quota as {
          groups?: { id: string; buckets?: (LabelledWindow & { remainingFraction?: number })[] }[];
        }
      ).groups;
      return (groups ?? []).flatMap((group) =>
        (group.buckets ?? [])
          .map((bucket, index) =>
            windowOf(
              bucket,
              `${group.id}:${bucket.id || index}`,
              finite(bucket.remainingFraction) ? (1 - bucket.remainingFraction) * 100 : null
            )
          )
          .filter(present)
      );
    }
    case 'kimi': {
      const rows = (quota as { rows?: (LabelledWindow & { used?: number; limit?: number })[] })
        .rows;
      return (rows ?? [])
        .map((row, index) =>
          windowOf(
            row,
            row.id || `row-${index}`,
            finite(row.used) && finite(row.limit) && row.limit > 0
              ? (row.used / row.limit) * 100
              : null
          )
        )
        .filter(present);
    }
    case 'meta': {
      const windows = (
        quota as {
          data?: {
            windows?: {
              id: string;
              usedPercent: number | null;
              resetAt?: number;
              durationMinutes?: number;
            }[];
          };
        }
      ).data?.windows;
      return (windows ?? [])
        .map((row) =>
          windowOf(
            { id: row.id, label: row.id, resetAtMs: finite(row.resetAt) ? row.resetAt * 1000 : null },
            row.id,
            row.usedPercent,
            finite(row.durationMinutes) && row.durationMinutes > 0
              ? row.durationMinutes * MINUTE_MS
              : null
          )
        )
        .filter(present);
    }
    case 'xai': {
      const billing = (
        quota as {
          billing?: { periodType?: string; usagePercent?: number | null; resetAtMs?: number | null };
        }
      ).billing;
      if (!billing || billing.periodType !== 'weekly') return [];
      const row = windowOf(
        { id: 'weekly', label: 'weekly', resetAtMs: billing.resetAtMs },
        'weekly',
        billing.usagePercent,
        168 * HOUR_MS
      );
      return row ? [row] : [];
    }
    default:
      return [];
  }
}

/** When the reading was taken: the provider's own observation time when it reports one. */
export function readingTimeMs(quota: unknown, fallbackMs: number): number {
  const state = quota as { observedAt?: string | null; observedAtMs?: number | null };
  if (finite(state.observedAtMs)) return state.observedAtMs;
  if (typeof state.observedAt === 'string') {
    const parsed = Date.parse(state.observedAt);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallbackMs;
}
