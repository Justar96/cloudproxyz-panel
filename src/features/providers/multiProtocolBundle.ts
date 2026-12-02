import type { TFunction } from 'i18next';
import { getMultiProtocolProviderDefinition, providerProtocolI18nKey } from './multiProtocolDefinitions';
import type { Config, ProviderKeyConfig } from '@/types';
import type { ProviderProtocol, MultiProtocolProviderBrand, MultiProtocolProviderRaw } from './types';
import { buildKimiRaw } from './kimi';

const candidates = {
  kimi: buildKimiRaw,
};

// A multi-protocol form owns at most one credential per protocol. A native group is indivisible:
// never claim one member while the native editor owns its siblings (including opaque keys).
function singletonGroup(config: Pick<ProviderKeyConfig, 'source'>) {
  const keys = config.source?.group.keys;
  return !config.source || (Array.isArray(keys) && keys.length === 1);
}

export function resolveMultiProtocolBundle(brand: MultiProtocolProviderBrand, config?: Config | null) {
  const raw = candidates[brand](config);
  const eligible = ({ config }: { config: ProviderKeyConfig }) =>
    !!config.apiKey.trim() && singletonGroup(config);
  const openai = raw.openai.filter(
    ({ config }) =>
      singletonGroup(config) &&
      config.apiKeyEntries?.length === 1 &&
      config.apiKeyEntries[0].apiKey.trim()
  );
  const codex = raw.codex.filter(eligible);
  const claude = raw.claude.filter(eligible);
  const gemini = raw.gemini.filter(eligible);
  const ambiguousProtocols: ProviderProtocol[] = [];
  function claim<T>(protocol: ProviderProtocol, rows: T[]) {
    if (rows.length > 1) ambiguousProtocols.push(protocol);
    return rows.length === 1 ? rows : [];
  }
  const bundle: MultiProtocolProviderRaw = {
    openai: claim('openai', openai),
    codex: claim('codex', codex),
    claude: claim('claude', claude),
    gemini: claim('gemini', gemini),
  };
  return { bundle, ambiguousProtocols };
}

export const buildMultiProtocolBundle = (brand: MultiProtocolProviderBrand, config?: Config | null) =>
  resolveMultiProtocolBundle(brand, config).bundle;

export function allProviderProtocolsBlocked(
  brand: MultiProtocolProviderBrand,
  ambiguous?: ProviderProtocol[]
) {
  return getMultiProtocolProviderDefinition(brand).protocols.every((protocol) =>
    ambiguous?.includes(protocol)
  );
}

export function multiProtocolConflictMessage(t: TFunction, protocols: ProviderProtocol[]) {
  return t('providersPage.multiProtocol.ambiguousProtocols', {
    protocols: protocols
      .map((protocol) => t(`providersPage.multiProtocol.protocols.${providerProtocolI18nKey(protocol)}`))
      .join(', '),
  });
}

// Preflight the whole submission before the first protocol write, not just the create branch.
export function prepareMultiProtocolWrite(
  brand: MultiProtocolProviderBrand,
  config: Config | null,
  entries: readonly { protocol: ProviderProtocol }[],
  t: TFunction
) {
  const { bundle, ambiguousProtocols } = resolveMultiProtocolBundle(brand, config);
  const conflicts = ambiguousProtocols.filter((protocol) =>
    entries.some((entry) => entry.protocol === protocol)
  );
  if (conflicts.length) throw new Error(multiProtocolConflictMessage(t, conflicts));
  return bundle;
}

