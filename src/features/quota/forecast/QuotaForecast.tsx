import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { InfoTip } from '@/components/ui/Tooltip';
import { useNow } from '@/hooks/useNow';
import type { QuotaProviderType } from '../providers/types';
import { FORECAST_PATHS, forecastQuotaWindow, type QuotaForecast as Forecast } from './model';
import { forecastSeriesKey, useQuotaReadingsStore } from './readingsStore';
import { extractForecastWindows, readingTimeMs, type ForecastWindow } from './windows';
import { formatSpan } from './format';
import styles from './QuotaForecast.module.scss';

type Tone = 'danger' | 'attention' | 'neutral';

interface Scored {
  window: ForecastWindow;
  forecast: Forecast;
}

/** Most at risk first: chance of running out, then the sooner run-out, then use at reset. */
function rank(a: Scored, b: Scored): number {
  const score = (s: Scored) => {
    const f = s.forecast;
    if (f.kind !== 'forecast') return [-1, Infinity, 0];
    return [f.risk ?? (f.runOutMs !== null ? 1 : 0), f.runOutMs ?? Infinity, f.usedAtReset];
  };
  const [ra, ta, ua] = score(a);
  const [rb, tb, ub] = score(b);
  return rb - ra || ta - tb || ub - ua;
}

const percent = (value: number) => `${Math.round(value)}%`;

export interface QuotaForecastProps {
  provider: QuotaProviderType;
  /** The quota cache key the store files this account's quota under. */
  accountKey: string;
  quota: unknown;
  className?: string;
}

/**
 * Run-out forecast for an account's most at-risk quota window: when it runs out, how sure that
 * is, and how much will be used by the reset. See ./model.ts for the method.
 */
export function QuotaForecast({ provider, accountKey, quota, className }: QuotaForecastProps) {
  const { t, i18n } = useTranslation();
  const now = useNow();
  const series = useQuotaReadingsStore((state) => state.series);
  const locale = i18n.resolvedLanguage;

  const best = useMemo(() => {
    const windows = extractForecastWindows(provider, quota);
    const atMs = readingTimeMs(quota, now);
    const scored = windows
      .filter((window) => window.used < 100)
      .map((window): Scored => {
        const key = forecastSeriesKey(provider, accountKey, window.id);
        const stored = series[key];
        // The store catches up after this render; until then the live reading stands alone.
        const readings = stored ? stored.readings : [{ atMs, used: window.used }];
        return {
          window,
          forecast: forecastQuotaWindow(
            { resetAtMs: window.resetAtMs, periodMs: window.periodMs, readings },
            now,
            key
          ),
        };
      });
    return scored.sort(rank)[0] ?? null;
  }, [provider, accountKey, quota, series, now]);

  if (!best) return null;
  const { window, forecast } = best;
  const windowLabel = window.labelKey
    ? t(window.labelKey, { ...window.labelParams, defaultValue: window.label })
    : window.label;

  if (forecast.kind === 'exhausted') return null;

  if (forecast.kind !== 'forecast') {
    return (
      <section className={[styles.forecast, className].filter(Boolean).join(' ')} data-tone="neutral">
        <header className={styles.head}>
          <span className={styles.title}>{t('quota_forecast.title')}</span>
          <span className={styles.windowTag}>{windowLabel}</span>
        </header>
        <p className={styles.quiet}>
          {forecast.kind === 'idle' ? t('quota_forecast.idle') : t('quota_forecast.insufficient')}
        </p>
      </section>
    );
  }

  const runsOut = forecast.runOutMs !== null;
  const risk = forecast.risk;
  const tone: Tone =
    runsOut || (risk !== null && risk >= 0.5)
      ? 'danger'
      : risk !== null && risk >= 0.15
        ? 'attention'
        : 'neutral';
  const span = (ms: number) => formatSpan(Math.max(0, ms - now), locale);
  const range = forecast.runOutRange;
  const rangeText = range
    ? range[1] === null
      ? t('quota_forecast.range_open', { from: span(range[0]) })
      : t('quota_forecast.range', { from: span(range[0]), to: span(range[1]) })
    : null;
  const atReset = forecast.usedAtResetRange
    ? t('quota_forecast.at_reset_range', {
        value: percent(forecast.usedAtReset),
        low: percent(forecast.usedAtResetRange[0]),
        high: percent(forecast.usedAtResetRange[1]),
      })
    : t('quota_forecast.at_reset', { value: percent(forecast.usedAtReset) });
  const method =
    forecast.method === 'ets'
      ? t('quota_forecast.method_ets', { readings: forecast.readings, paths: FORECAST_PATHS })
      : t('quota_forecast.method_pace');

  const nowWidth = Math.min(100, forecast.usedNow);
  const resetWidth = Math.min(100, forecast.usedAtReset);
  const [low, high] = forecast.usedAtResetRange ?? [forecast.usedAtReset, forecast.usedAtReset];

  return (
    <section className={[styles.forecast, className].filter(Boolean).join(' ')} data-tone={tone}>
      <header className={styles.head}>
        <span className={styles.title}>{t('quota_forecast.title')}</span>
        <span className={styles.windowTag}>{windowLabel}</span>
        <InfoTip content={method} label={t('quota_forecast.method_label')} />
      </header>

      <p className={styles.headline}>
        <span className={styles.dot} aria-hidden="true" />
        <span className={styles.headlineText}>
          {runsOut
            ? t('quota_forecast.runs_out', { duration: span(forecast.runOutMs as number) })
            : t('quota_forecast.lasts')}
        </span>
        {runsOut && rangeText && <span className={styles.range}>{rangeText}</span>}
      </p>

      {/* Use now, the median use at the reset, and the 10th–90th percentile whisker */}
      <div
        className={styles.track}
        role="img"
        aria-label={t('quota_forecast.bar_label', {
          now: percent(forecast.usedNow),
          reset: percent(forecast.usedAtReset),
        })}
      >
        <span className={styles.projected} style={{ width: `${resetWidth}%` }} />
        <span className={styles.current} style={{ width: `${nowWidth}%` }} />
        {forecast.usedAtResetRange && (
          <span
            className={styles.whisker}
            style={{ left: `${Math.min(100, low)}%`, width: `${Math.max(0, Math.min(100, high) - Math.min(100, low))}%` }}
          />
        )}
      </div>

      <dl className={styles.facts}>
        {risk !== null && (
          <div>
            <dt>{t('quota_forecast.risk_label')}</dt>
            <dd>{percent(risk * 100)}</dd>
          </div>
        )}
        <div>
          <dt>{t('quota_forecast.at_reset_label')}</dt>
          <dd>{atReset}</dd>
        </div>
        <div>
          <dt>{t('quota_forecast.pace_label')}</dt>
          <dd>{t('quota_forecast.pace_value', { value: forecast.ratePerHour.toFixed(forecast.ratePerHour < 10 ? 1 : 0) })}</dd>
        </div>
        <div>
          <dt>{t('quota_forecast.resets_label')}</dt>
          <dd>{span(forecast.resetAtMs)}</dd>
        </div>
      </dl>
    </section>
  );
}
