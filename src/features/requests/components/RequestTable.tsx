import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import type { RequestLogRecord } from '@/types/requestLog';
import { clientKeyDisplayName } from '../logic';
import { formatDuration, formatRequestTime, formatTokens } from '../format';
import styles from '../RequestsPage.module.scss';

interface RequestTableProps {
  /** The page of records to show, newest first. */
  records: readonly RequestLogRecord[];
  /** Matching records in total, including those not shown yet. */
  total: number;
  keyNames: Readonly<Record<string, string>>;
  selectedId: string | null;
  onSelect: (record: RequestLogRecord) => void;
  onShowMore: () => void;
}

/**
 * One row per request, read left to right: when, whether it worked, what was asked for (model
 * with its provider, mode and effort as tags), who asked, which account served it, how big it
 * was and how long it took. Secondary facts sit under their primary in a quieter line.
 */
export function RequestTable({
  records,
  total,
  keyNames,
  selectedId,
  onSelect,
  onShowMore,
}: RequestTableProps) {
  const { t, i18n } = useTranslation();

  return (
    <div className={styles.tableWrap}>
      <table className={styles.table}>
        <caption className={styles.srOnly}>{t('requests.table_caption')}</caption>
        <colgroup>
          <col className={styles.colTime} />
          <col className={styles.colStatus} />
          <col />
          <col className={styles.colKey} />
          <col className={styles.colCredential} />
          <col className={styles.colTokens} />
          <col className={styles.colLatency} />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">{t('requests.col_time')}</th>
            <th scope="col">{t('requests.col_status')}</th>
            <th scope="col">{t('requests.col_model')}</th>
            <th scope="col">{t('requests.col_key')}</th>
            <th scope="col">{t('requests.col_credential')}</th>
            <th scope="col" className={styles.num}>
              {t('requests.col_tokens')}
            </th>
            <th scope="col" className={styles.num}>
              {t('requests.col_latency')}
            </th>
          </tr>
        </thead>
        <tbody>
          {records.map((record) => {
            const { tokens } = record;
            const cached = tokens.cacheRead > 0 || tokens.cacheCreation > 0;
            return (
              <tr
                key={record.id}
                className={styles.row}
                data-selected={selectedId === record.id ? '' : undefined}
                onClick={() => onSelect(record)}
              >
                <td>
                  <button
                    type="button"
                    className={styles.timeButton}
                    onClick={(event) => {
                      event.stopPropagation();
                      onSelect(record);
                    }}
                    aria-label={t('requests.view_details', {
                      model: record.model || t('requests.unknown'),
                    })}
                  >
                    {formatRequestTime(record.timestamp, i18n.language)}
                  </button>
                </td>
                <td>
                  <span
                    className={styles.status}
                    data-tone={record.failed ? 'danger' : 'success'}
                    title={record.failCode || undefined}
                  >
                    <i className={styles.statusDot} aria-hidden="true" />
                    {record.statusCode || '—'}
                  </span>
                </td>
                <td className={styles.modelCell}>
                  <span className={styles.primary} title={record.model}>
                    {record.model || t('requests.unknown')}
                  </span>
                  <span className={styles.tags}>
                    {record.provider && <span className={styles.tag}>{record.provider}</span>}
                    {record.stream && <span className={styles.tag}>{t('requests.stream')}</span>}
                    {record.reasoningEffort && (
                      <span className={styles.tag} title={t('requests.detail_reasoning')}>
                        {record.reasoningEffort}
                      </span>
                    )}
                  </span>
                </td>
                <td className={styles.keyCell}>
                  {record.clientKeyId ? clientKeyDisplayName(record, keyNames) : '—'}
                </td>
                <td className={styles.credentialCell} title={record.credentialLabel}>
                  {record.credentialLabel || '—'}
                </td>
                <td className={styles.num}>
                  <span className={styles.primaryNum}>
                    {t('requests.tokens_io', {
                      input: formatTokens(tokens.input),
                      output: formatTokens(tokens.output),
                    })}
                  </span>
                  {cached && (
                    <span className={styles.secondaryNum}>
                      {t('requests.tokens_cache', {
                        read: formatTokens(tokens.cacheRead),
                        write: formatTokens(tokens.cacheCreation),
                      })}
                    </span>
                  )}
                </td>
                <td className={styles.num}>
                  <span className={styles.primaryNum}>{formatDuration(record.latencyMs)}</span>
                  {record.ttftMs > 0 && (
                    <span className={styles.secondaryNum}>
                      {t('requests.ttft_short', { value: formatDuration(record.ttftMs) })}
                    </span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className={styles.footer}>
        <span>
          {t('requests.showing', {
            shown: records.length.toLocaleString(),
            total: total.toLocaleString(),
          })}
        </span>
        {records.length < total && (
          <Button variant="secondary" size="sm" onClick={onShowMore}>
            {t('requests.show_more')}
          </Button>
        )}
      </div>
    </div>
  );
}
