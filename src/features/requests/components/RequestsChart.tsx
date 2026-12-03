import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { AreaChart, type AreaSeries } from '@/components/charts/AreaChart';
import type { RequestLogRecord } from '@/types/requestLog';
import { formatPercent } from '@/utils/format';
import { bucketRequestRecords, type RequestBucket } from '../logic';
import styles from '../RequestsPage.module.scss';

const DAY_MS = 86_400_000;

interface RequestsChartProps {
  records: readonly RequestLogRecord[];
}

/** Requests in view per time bucket: successes as the graphite series, failures in red. */
export function RequestsChart({ records }: RequestsChartProps) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const { bucketMs, buckets } = useMemo(() => bucketRequestRecords(records), [records]);

  const series = useMemo<AreaSeries<RequestBucket>[]>(
    () => [
      {
        key: 'success',
        label: t('stats.success'),
        color: 'var(--viz-neutral)',
        value: (bucket) => bucket.success,
      },
      {
        key: 'failed',
        label: t('stats.failure'),
        color: 'var(--viz-failure)',
        value: (bucket) => bucket.failed,
      },
    ],
    [t]
  );

  if (buckets.length < 2) return null;

  const clock = (ms: number) =>
    new Date(ms).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: false });
  const date = (ms: number) =>
    new Date(ms).toLocaleDateString(locale, { month: 'short', day: 'numeric' });
  const label = (ms: number) => (bucketMs >= DAY_MS ? date(ms) : clock(ms));
  const failed = buckets.reduce((sum, bucket) => sum + bucket.failed, 0);

  return (
    <section className={styles.chartPanel} aria-labelledby="requests-chart-title">
      <header className={styles.chartHead}>
        <h2 id="requests-chart-title" className={styles.chartTitle}>
          {t('requests.chart_title')}
        </h2>
        <span className={styles.legend}>
          <span className={styles.legendItem}>
            <i className={styles.legendSwatch} style={{ background: 'var(--viz-neutral)' }} />
            {t('stats.success')}
          </span>
          <span className={styles.legendItem}>
            <i className={styles.legendSwatch} style={{ background: 'var(--viz-failure)' }} />
            {t('stats.failure')}
          </span>
        </span>
      </header>
      <AreaChart
        data={buckets}
        series={series}
        height={180}
        ariaLabel={t('requests.chart_summary', {
          total: records.length,
          success: records.length - failed,
          failed,
        })}
        xLabel={(bucket) => label(bucket.startMs)}
        tooltipTitle={(bucket) =>
          bucketMs >= DAY_MS
            ? date(bucket.startMs)
            : `${clock(bucket.startMs)}–${clock(bucket.startMs + bucketMs)}`
        }
        tooltipFooter={(bucket) => {
          const total = bucket.success + bucket.failed;
          return total > 0
            ? `${t('dashboard.success_rate')} ${formatPercent((bucket.success / total) * 100)}`
            : t('status_bar.no_requests');
        }}
      />
    </section>
  );
}
