import { useTranslation } from 'react-i18next';
import { IconPlus, IconRefreshCw } from '@/components/ui/icons';
import { Button } from '@/components/ui/Button';
import styles from './ProvidersHeader.module.scss';

export interface ProvidersHeaderSummary {
  totalActive: number;
  totalResources: number;
  providerFamilies: number;
  updatedAtLabel: string;
}

interface ProvidersHeaderProps {
  title: string;
  summary?: ProvidersHeaderSummary;
  isFetching: boolean;
  onRefresh: () => void;
  /** Label of the primary action; the action is hidden when omitted. */
  newLabel?: string;
  newDisabled?: boolean;
  onNew?: () => void;
}

/**
 * Page header in the shared `page-header` layout: title, subtitle, one telemetry line and actions.
 */
export function ProvidersHeader({
  title,
  summary,
  isFetching,
  onRefresh,
  newLabel,
  newDisabled = false,
  onNew,
}: ProvidersHeaderProps) {
  const { t } = useTranslation();
  const refreshLabel = isFetching
    ? t('providersPage.actions.syncing')
    : t('providersPage.actions.refresh');

  return (
    <header className="page-header">
      <div className="page-heading">
        <h1 className="page-title">{title}</h1>
        <p className="page-subtitle">{t('providersPage.header.subtitle')}</p>
        {summary ? (
          <p className={styles.meta}>
            <span className={summary.totalActive > 0 ? styles.metaActive : styles.metaMuted}>
              {t('providersPage.header.activeResources', {
                active: summary.totalActive,
                total: summary.totalResources,
              })}
            </span>
            <span className={styles.metaDot} aria-hidden="true">
              ·
            </span>
            <span>
              {t('providersPage.header.providerFamilies', { count: summary.providerFamilies })}
            </span>
            <span className={styles.metaDot} aria-hidden="true">
              ·
            </span>
            <span className={styles.metaMuted}>
              {t('providersPage.header.updatedAt', { time: summary.updatedAtLabel })}
            </span>
          </p>
        ) : null}
      </div>
      <div className="page-actions">
        <Button
          variant={newLabel ? 'ghost' : 'secondary'}
          onClick={onRefresh}
          disabled={isFetching}
          aria-busy={isFetching || undefined}
        >
          <IconRefreshCw
            size={16}
            aria-hidden="true"
            className={isFetching ? styles.spinning : undefined}
          />
          {refreshLabel}
        </Button>
        {newLabel && onNew ? (
          <Button onClick={onNew} disabled={newDisabled}>
            <IconPlus size={16} aria-hidden="true" />
            {newLabel}
          </Button>
        ) : null}
      </div>
    </header>
  );
}
