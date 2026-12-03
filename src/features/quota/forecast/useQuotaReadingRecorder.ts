import { useEffect } from 'react';
import { requestLogScope, useAuthStore, useQuotaStore } from '@/stores';
import type { QuotaProviderType } from '../providers/types';
import { useQuotaReadingsStore } from './readingsStore';

/** Each provider's map in the quota store, and the provider its windows are read as. */
const QUOTA_MAPS = [
  ['claudeQuota', 'claude'],
  ['codexQuota', 'codex'],
  ['devinQuota', 'devin'],
  ['kimiQuota', 'kimi'],
  ['metaQuota', 'meta'],
  ['antigravityQuota', 'antigravity'],
  ['pluginQuota', 'plugin'],
  ['xaiQuota', 'xai'],
] as const satisfies readonly (readonly [string, QuotaProviderType])[];

/**
 * Mounted once by the authenticated layout: every quota state that lands in the store
 * successfully becomes a reading for the run-out forecast, under the connection's scope.
 * Each state object is read once, so re-renders and unrelated store updates add nothing.
 */
export function useQuotaReadingRecorder() {
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const apiBase = useAuthStore((state) => state.apiBase);
  const scope = isAuthenticated && apiBase ? requestLogScope(apiBase) : null;
  const setScope = useQuotaReadingsStore((state) => state.setScope);

  useEffect(() => {
    setScope(scope);
    if (!scope) return;
    const seen = new WeakSet<object>();
    const sweep = (state: ReturnType<typeof useQuotaStore.getState>) => {
      const { record } = useQuotaReadingsStore.getState();
      for (const [mapKey, provider] of QUOTA_MAPS) {
        const map = state[mapKey] as Record<string, unknown>;
        for (const [accountKey, quota] of Object.entries(map)) {
          if (!quota || typeof quota !== 'object' || seen.has(quota)) continue;
          seen.add(quota);
          if ((quota as { status?: string }).status === 'success') {
            record(provider, accountKey, quota);
          }
        }
      }
    };
    sweep(useQuotaStore.getState());
    return useQuotaStore.subscribe(sweep);
  }, [scope, setScope]);
}
