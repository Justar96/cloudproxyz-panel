import { useTranslation } from 'react-i18next';
import { ContextMeter } from '@/components/ui/ContextMeter';
import { formatPercent } from '@/utils/format';

interface RequestMeterProps {
  success: number;
  failure: number;
  className?: string;
}

/**
 * A credential's request tally as a context meter: the figure is the total, the bar splits it
 * into successes (the graphite main series) and failures (the one status colour), and the
 * chips carry the exact counts. It refreshes on its own, so it never announces.
 */
export function RequestMeter({ success, failure, className }: RequestMeterProps) {
  const { t } = useTranslation();
  const total = success + failure;
  const caption =
    total > 0
      ? t('auth_files.card_success_rate', { rate: formatPercent((success / total) * 100) })
      : t('status_bar.no_requests');

  return (
    <ContextMeter
      variant="inline"
      announce={false}
      className={className}
      title={t('auth_files.card_requests')}
      caption={caption}
      kinds={[
        { id: 'success', name: t('stats.success'), value: success, color: 'var(--viz-neutral)' },
        { id: 'failure', name: t('stats.failure'), value: failure, color: 'var(--viz-failure)' },
      ]}
    />
  );
}
