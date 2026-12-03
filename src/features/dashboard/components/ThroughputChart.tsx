import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { AreaChart, type AreaSeries } from '@/components/charts/AreaChart';
import { Collapsible } from '@/components/ui/Collapsible';
import { formatPercent } from '@/utils/format';
import type { RecentRequestBucket } from '@/utils/recentRequests';
import { TRAFFIC_BUCKET_MINUTES, type TrafficWindow } from '../types';
import styles from './ThroughputChart.module.scss';

/**
 * 桶时间标签。后端返回的是服务器本地时间字符串（"15:04-15:14"），
 * 优先使用它，而不是用浏览器时钟反推，避免时区不一致。
 */
function bucketRangeLabel(time: string | undefined, index: number, count: number): string {
  if (time) return time;
  const minutesAgo = (count - index) * TRAFFIC_BUCKET_MINUTES;
  return `-${minutesAgo}m`;
}

function bucketStartLabel(time: string | undefined, index: number, count: number): string {
  if (!time) return bucketRangeLabel(time, index, count);
  const [start] = time.split('-');
  return start?.trim() || time;
}

interface ThroughputChartProps {
  traffic: TrafficWindow;
}

export function ThroughputChart({ traffic }: ThroughputChartProps) {
  const { t } = useTranslation();
  const { buckets, totalSuccess, totalFailure, total } = traffic;

  /* 成功为中性石墨主序列，只有失败使用状态色 */
  const series = useMemo<AreaSeries<RecentRequestBucket>[]>(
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

  const summary = t('dashboard.traffic_chart_summary', {
    total,
    success: totalSuccess,
    failed: totalFailure,
    minutes: traffic.windowMinutes,
  });

  /* 无桶或窗口内零请求：只给一个干净的空状态，不画坐标轴和占位线 */
  if (buckets.length === 0 || total === 0) {
    return (
      <div className={styles.placeholder} role="status">
        <p className={styles.placeholderTitle}>{t('dashboard.traffic_unavailable')}</p>
        <p className={styles.placeholderHint}>{t('dashboard.traffic_unavailable_hint')}</p>
      </div>
    );
  }

  return (
    <figure className={styles.chart}>
      {/* 图例常驻并直接带上数值 */}
      <figcaption className={styles.legend}>
        <span className={styles.legendItem}>
          <span className={`${styles.legendSwatch} ${styles.swatchSuccess}`} aria-hidden="true" />
          {t('stats.success')}
          <b className={styles.legendValue}>{totalSuccess.toLocaleString()}</b>
        </span>
        <span className={styles.legendItem}>
          <span className={`${styles.legendSwatch} ${styles.swatchFailure}`} aria-hidden="true" />
          {t('stats.failure')}
          <b className={styles.legendValue}>{totalFailure.toLocaleString()}</b>
        </span>
      </figcaption>

      <AreaChart
        data={buckets}
        series={series}
        ariaLabel={summary}
        height={232}
        xLabel={(bucket, index) => bucketStartLabel(bucket.time, index, buckets.length)}
        tooltipTitle={(bucket, index) => bucketRangeLabel(bucket.time, index, buckets.length)}
        tooltipFooter={(bucket) => {
          const bucketTotal = bucket.success + bucket.failed;
          return bucketTotal > 0
            ? `${t('dashboard.success_rate')} ${formatPercent((bucket.success / bucketTotal) * 100)}`
            : t('status_bar.no_requests');
        }}
      />

      <Collapsible className={styles.tableToggle} label={t('dashboard.traffic_table')}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">{t('dashboard.traffic_table_window')}</th>
              <th scope="col">{t('stats.success')}</th>
              <th scope="col">{t('stats.failure')}</th>
              <th scope="col">{t('dashboard.success_rate')}</th>
            </tr>
          </thead>
          <tbody>
            {buckets.map((bucket, index) => {
              const bucketTotal = bucket.success + bucket.failed;
              return (
                <tr key={bucket.time ?? index}>
                  <th scope="row">{bucketRangeLabel(bucket.time, index, buckets.length)}</th>
                  <td>{bucket.success.toLocaleString()}</td>
                  <td>{bucket.failed.toLocaleString()}</td>
                  <td>
                    {bucketTotal > 0 ? formatPercent((bucket.success / bucketTotal) * 100) : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Collapsible>
    </figure>
  );
}
