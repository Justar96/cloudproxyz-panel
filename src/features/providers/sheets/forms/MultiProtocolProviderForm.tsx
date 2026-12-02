import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { multiProtocolConflictMessage } from '../../multiProtocolBundle';
import { Select } from '@/components/ui/Select';
import {
  IconChevronDown,
  IconDownload,
  IconEye,
  IconEyeOff,
  IconPlus,
  IconX,
} from '@/components/ui/icons';
import { hasDisableAllModelsRule } from '@/components/providers/utils';
import { maskApiKey } from '@/utils/format';
import { MAX_CREDENTIAL_WEIGHT } from '@/utils/credentialWeight';
import { removeModelAt } from '../../modelEntries';
import { syncDiscoveredModels } from '../../discoverySelection';
import { isMultiProtocolPartialMutationError } from '../../multiProtocolMutationRecovery';
import {
  discoveryBrandForProviderProtocol,
  getMultiProtocolAggregationConflict,
  getMultiProtocolProviderDefinition,
  providerProtocolI18nKey,
  providerProtocolModelI18nKey,
  providerProtocolUrl,
  type MultiProtocolProviderDefinition,
} from '../../multiProtocolDefinitions';
import type {
  ModelEntryInput,
  ProviderEntryFormInput,
  ProviderResource,
  MultiProtocolKeyEntryInput,
  ProviderProtocol,
  MultiProtocolProviderBrand,
  MultiProtocolProviderRaw,
} from '../../types';
import { ModelDiscoveryPanel } from './ModelDiscoveryPanel';
import { ModelEntriesEditor } from './ModelEntriesEditor';
import { FormDisclosure, FormSection } from './FormSection';
import { useModelDiscovery, type UseModelDiscoveryResult } from './useModelDiscovery';
import styles from './sharedForm.module.scss';
import { readRuntimePolicy, validateRuntimePolicy } from '../../runtimePolicy';
import { readModelOptions, validateModelOptions } from '../../modelOptions';
import type { ModelAlias } from '@/types';
import { FieldLabel } from '@/components/ui/FieldLabel';
import { RuntimePolicyEditor } from './RuntimePolicyEditor';
import { ProviderBehaviorEditor } from './ProviderBehaviorEditor';
import { pickProviderBehavior } from '../../providerBehavior';

const NO_CONFLICTS: ProviderProtocol[] = [];

interface MultiProtocolProviderFormProps {
  ambiguousProtocols?: ProviderProtocol[];
  brand?: MultiProtocolProviderBrand;
  resource: ProviderResource | null;
  mode: 'create' | 'edit';
  mutating: boolean;
  formId: string;
  variant?: 'quickStart';
  onSubmit: (input: ProviderEntryFormInput) => Promise<void>;
  onDirtyChange?: (dirty: boolean) => void;
}

interface MultiProtocolModelSectionProps {
  label: string;
  protocol: ProviderProtocol;
  models: ModelEntryInput[];
  discovery: UseModelDiscoveryResult;
  mutating: boolean;
  onChange: (next: ModelEntryInput[]) => void;
}

interface MultiProtocolKeyEntryCardProps {
  entry: MultiProtocolKeyEntryInput;
  index: number;
  formId: string;
  mode: 'create' | 'edit';
  definition: MultiProtocolProviderDefinition;
  usedProtocols: Set<ProviderProtocol>;
  canRemove: boolean;
  mutating: boolean;
  onChange: (entry: MultiProtocolKeyEntryInput) => void;
  onRemove: () => void;
}

const emptyModel = (): ModelEntryInput => ({ name: '', alias: '' });

const emptyMultiProtocolKeyEntry = (
  definition: MultiProtocolProviderDefinition,
  protocol: ProviderProtocol = definition.defaultProtocol
): MultiProtocolKeyEntryInput => ({
  protocol,
  apiKey: '',
  existingApiKey: '',
  baseUrl: definition.baseUrlOptions[0]?.baseUrl ?? '',
  proxyUrl: '',
  prefix: '',
  disabled: false,
  disableCooling: undefined,
  runtimePolicy: readRuntimePolicy(),
  priority: undefined,
  weight: undefined,
  models: [emptyModel()],
});

const emptyMultiProtocolForm = (definition: MultiProtocolProviderDefinition): ProviderEntryFormInput => ({
  apiKey: '',
  name: '',
  baseUrl: '',
  proxyUrl: '',
  prefix: '',
  disabled: false,
  disableCooling: undefined,
  priority: undefined,
  weight: undefined,
  models: [],
  headers: [],
  excludedModelsText: '',
  multiProtocolKeyEntries: [emptyMultiProtocolKeyEntry(definition)],
});

const getMultiProtocolRaw = (
  resource: ProviderResource | null,
  brand: MultiProtocolProviderBrand
): MultiProtocolProviderRaw | null => {
  if (!resource || resource.brand !== brand) return null;
  return resource.raw as MultiProtocolProviderRaw;
};

const protocolUrlForEntry = (
  entry: MultiProtocolKeyEntryInput,
  definition: MultiProtocolProviderDefinition
): string => providerProtocolUrl(definition.getProtocolUrls(entry.baseUrl), entry.protocol);

const modelsFromConfig = (models: ModelAlias[] | undefined): ModelEntryInput[] =>
  models?.length
    ? models.map((model) => ({
        sourceIndex: model.sourceIndex,
        name: model.name ?? '',
        alias: model.alias ?? '',
        priority: model.priority,
        image: model.image === true,
        thinkingJson: model.thinking ? JSON.stringify(model.thinking, null, 2) : '',
        ...readModelOptions(model),
      }))
    : [emptyModel()];

const multiProtocolEntryFromProviderKey = (
  definition: MultiProtocolProviderDefinition,
  protocol: Exclude<ProviderProtocol, 'openai'>,
  config:
    | MultiProtocolProviderRaw['codex'][number]['config']
    | MultiProtocolProviderRaw['claude'][number]['config']
    | MultiProtocolProviderRaw['gemini'][number]['config']
): MultiProtocolKeyEntryInput => ({
  ...emptyMultiProtocolKeyEntry(definition, protocol),
  existingApiKey: config.apiKey ?? '',
  baseUrl: definition.resolveBaseUrl(config.baseUrl),
  proxyUrl: config.proxyUrl ?? '',
  prefix: config.prefix ?? '',
  disabled: hasDisableAllModelsRule(config.excludedModels),
  disableCooling: config.disableCooling,
  runtimePolicy: readRuntimePolicy(config),
  ...pickProviderBehavior(config, protocol),
  priority: config.priority,
  weight: config.weight,
  models: modelsFromConfig(config.models),
});

const multiProtocolEntryFromOpenAI = (
  definition: MultiProtocolProviderDefinition,
  config: MultiProtocolProviderRaw['openai'][number]['config']
): MultiProtocolKeyEntryInput => {
  const firstEntry = config.apiKeyEntries?.find((entry) => entry.apiKey?.trim());
  return {
    ...emptyMultiProtocolKeyEntry(definition, 'openai'),
    existingApiKey: firstEntry?.apiKey ?? '',
    baseUrl: definition.resolveBaseUrl(config.baseUrl),
    proxyUrl: firstEntry?.proxyUrl ?? '',
    prefix: config.prefix ?? '',
    disabled: config.disabled === true,
    disableCooling: config.disableCooling,
    runtimePolicy: readRuntimePolicy(config),
    ...pickProviderBehavior(config, 'openaiCompatibility'),
    priority: config.priority,
    weight: firstEntry?.weight,
    models: modelsFromConfig(config.models),
  };
};

const multiProtocolKeyEntriesFromRaw = (
  raw: MultiProtocolProviderRaw | null,
  definition: MultiProtocolProviderDefinition
): MultiProtocolKeyEntryInput[] => {
  if (!raw) return [emptyMultiProtocolKeyEntry(definition)];
  const entries = definition.protocols.flatMap((protocol): MultiProtocolKeyEntryInput[] => {
    if (protocol === 'openai') {
      const openai = raw.openai[0]?.config;
      return openai ? [multiProtocolEntryFromOpenAI(definition, openai)] : [];
    }
    const config = raw[protocol][0]?.config;
    return config ? [multiProtocolEntryFromProviderKey(definition, protocol, config)] : [];
  });
  return entries.length ? entries : [emptyMultiProtocolKeyEntry(definition)];
};

function MultiProtocolModelSection({
  label,
  protocol,
  models,
  discovery,
  mutating,
  onChange,
}: MultiProtocolModelSectionProps) {
  const { t } = useTranslation();
  const [discoveryOpen, setDiscoveryOpen] = useState(false);
  const modelsList = useMemo(() => (models.length ? models : [emptyModel()]), [models]);
  const existingModelNames = useMemo(() => {
    const set = new Set<string>();
    modelsList.forEach((model) => {
      const name = (model.name ?? '').trim();
      if (name) set.add(name);
    });
    return set;
  }, [modelsList]);

  const openDiscovery = () => {
    setDiscoveryOpen(true);
    if (!discovery.loading && !discovery.hasFetched) {
      void discovery.fetch();
    }
  };

  return (
    <FormDisclosure label={label} count={existingModelNames.size || undefined}>
      <div className={styles.entriesList}>
        <div className={styles.entriesToolbar}>
          <button
            type="button"
            className={styles.connectivityBtn}
            onClick={openDiscovery}
            disabled={mutating}
          >
            <IconDownload size={13} />
            <span>{t('providersPage.discovery.openButton')}</span>
          </button>
        </div>
        {discoveryOpen ? (
          <ModelDiscoveryPanel
            loading={discovery.loading}
            error={discovery.error}
            models={discovery.models}
            hasFetched={discovery.hasFetched}
            existingNames={existingModelNames}
            mutating={mutating}
            onApply={(picked, catalog) =>
              onChange(syncDiscoveredModels(modelsList, picked, catalog))
            }
            onReload={() => void discovery.fetch()}
            onClose={() => setDiscoveryOpen(false)}
          />
        ) : null}
        <ModelEntriesEditor
          providerBrand={protocol === 'openai' ? 'openaiCompatibility' : protocol}
          models={modelsList}
          supportsImage={protocol === 'openai'}
          supportsThinking
          mutating={mutating}
          removeDisabled={false}
          onUpdate={(modelIndex, patch) =>
            onChange(
              modelsList.map((item, itemIndex) =>
                itemIndex === modelIndex ? { ...item, ...patch } : item
              )
            )
          }
          onAdd={() => onChange([...modelsList, emptyModel()])}
          onRemove={(modelIndex) => onChange(removeModelAt(modelsList, modelIndex))}
        />
      </div>
    </FormDisclosure>
  );
}

function MultiProtocolKeyEntryCard({
  entry,
  index,
  formId,
  mode,
  definition,
  usedProtocols,
  canRemove,
  mutating,
  onChange,
  onRemove,
}: MultiProtocolKeyEntryCardProps) {
  const { t } = useTranslation();
  const [showApiKey, setShowApiKey] = useState(false);
  const [expanded, setExpanded] = useState(
    () => mode === 'create' || !entry.existingApiKey?.trim()
  );
  const endpointUrl = protocolUrlForEntry(entry, definition);
  const protocolLabel = t(
    `providersPage.multiProtocol.protocols.${providerProtocolI18nKey(entry.protocol)}`
  );
  const titleLabel = t('providersPage.multiProtocol.groupedKey', { index: index + 1 });
  const summaryKey = entry.apiKey.trim() || entry.existingApiKey?.trim() || '';
  const summaryKeyLabel = summaryKey
    ? maskApiKey(summaryKey)
    : t('providersPage.status.notConfigured');
  const modelKey = providerProtocolModelI18nKey(entry.protocol);
  const discoveryHeaders = useMemo<Array<{ key: string; value: string }>>(() => [], []);
  const openaiDiscoveryEntries = useMemo(
    () => [
      {
        apiKey: entry.apiKey,
        existingApiKey: entry.existingApiKey,
        proxyUrl: entry.proxyUrl,
      },
    ],
    [entry.apiKey, entry.existingApiKey, entry.proxyUrl]
  );
  const discovery = useModelDiscovery({
    brand: discoveryBrandForProviderProtocol(entry.protocol),
    baseUrl: endpointUrl,
    proxyUrl: entry.proxyUrl,
    formHeaders: discoveryHeaders,
    apiKey: entry.apiKey,
    fallbackApiKey: entry.existingApiKey,
    apiKeyEntries: entry.protocol === 'openai' ? openaiDiscoveryEntries : undefined,
  });
  const protocolOptions = definition.protocols
    .filter((protocol) => protocol === entry.protocol || !usedProtocols.has(protocol))
    .map((protocol) => ({
      value: protocol,
      label: t(`providersPage.multiProtocol.protocols.${providerProtocolI18nKey(protocol)}`),
    }));

  const updateEntry = (patch: Partial<MultiProtocolKeyEntryInput>) => {
    onChange({ ...entry, ...patch });
  };

  const toggleLabel = expanded ? t('common.collapse') : t('common.expand');
  const apiKeyToggleLabel = showApiKey
    ? t('providersPage.form.hideApiKey')
    : t('providersPage.form.showApiKey');

  return (
    <div className={styles.entryCard}>
      <div className={styles.entryCardHeader}>
        <button
          type="button"
          className={styles.entryCardToggle}
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          <span className={styles.multiProtocolGroupTitle}>
            <span>{titleLabel}</span>
            <strong>{protocolLabel}</strong>
          </span>
          <span className={styles.multiProtocolGroupSummary}>
            <span className={styles.multiProtocolSummaryKey}>{summaryKeyLabel}</span>
            <span className={styles.multiProtocolSummaryUrl}>{endpointUrl}</span>
          </span>
        </button>
        <div className={styles.entryCardHeaderRight}>
          <button
            type="button"
            className={styles.entryCardIconBtn}
            onClick={() => setExpanded((value) => !value)}
            title={toggleLabel}
            aria-label={toggleLabel}
            aria-expanded={expanded}
          >
            <IconChevronDown
              className={`${styles.entryCardChevron} ${expanded ? styles.entryCardChevronOpen : ''}`}
              size={15}
            />
          </button>
          <button
            type="button"
            className={styles.removeBtn}
            onClick={onRemove}
            disabled={mutating || !canRemove}
            title={t('providersPage.multiProtocol.removeGroupedKey')}
            aria-label={t('providersPage.multiProtocol.removeGroupedKey')}
          >
            <IconX size={14} />
          </button>
        </div>
      </div>

      {expanded ? (
        <div className={`${styles.entryCardBody} ${styles.entryCardBodyRoomy}`}>
          <FormSection title={t('providersPage.form.sections.connection')}>
            <div className={styles.field}>
              <label className={styles.label} htmlFor={`${formId}-group-${index}-protocol`}>
                {t('providersPage.multiProtocol.protocol')}
              </label>
              <Select
                id={`${formId}-group-${index}-protocol`}
                value={entry.protocol}
                options={protocolOptions}
                onChange={(value) =>
                  updateEntry({ protocol: value as ProviderProtocol, models: [emptyModel()] })
                }
                disabled={mutating}
                ariaLabel={t('providersPage.multiProtocol.protocol')}
              />
            </div>

            {definition.baseUrlOptions.length > 1 ? (
              <div className={styles.field}>
                <FieldLabel
                  className={styles.labelLine}
                  labelClassName={styles.label}
                  id={`${formId}-group-${index}-base-url-label`}
                  label={t('providersPage.multiProtocol.urlMode', { provider: definition.displayName })}
                  hint={t('providersPage.multiProtocol.urlHint')}
                  hintId={`${formId}-group-${index}-base-url-hint`}
                />
                <div
                  className={styles.multiProtocolUrlOptions}
                  role="radiogroup"
                  aria-labelledby={`${formId}-group-${index}-base-url-label`}
                  aria-describedby={`${formId}-group-${index}-base-url-hint`}
                >
                  {definition.baseUrlOptions.map((option) => {
                    const checked = definition.resolveBaseUrl(entry.baseUrl) === option.baseUrl;
                    return (
                      <label
                        key={option.id}
                        className={`${styles.multiProtocolUrlOption} ${
                          checked ? styles.multiProtocolUrlOptionActive : ''
                        }`}
                      >
                        <input
                          type="radio"
                          name={`${formId}-group-${index}-base-url`}
                          value={option.baseUrl}
                          checked={checked}
                          onChange={() => updateEntry({ baseUrl: option.baseUrl })}
                          disabled={mutating}
                        />
                        <span className={styles.multiProtocolUrlOptionText}>
                          <span>{t(`providersPage.multiProtocol.urlOptions.${option.id}`)}</span>
                          <small>{option.baseUrl}</small>
                          {option.descriptionKey ? (
                            <small className={styles.multiProtocolUrlOptionDescription}>
                              {t(
                                `providersPage.multiProtocol.urlOptionDescriptions.${option.descriptionKey}`
                              )}
                            </small>
                          ) : null}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            ) : null}

            <div className={styles.providerProtocolCard}>
              <span className={styles.providerProtocolName}>
                {t('providersPage.multiProtocol.protocolEndpoint')}
              </span>
              <span className={styles.providerProtocolUrl}>{endpointUrl}</span>
            </div>

            <div className={styles.field}>
              <FieldLabel
                className={styles.labelLine}
                labelClassName={styles.label}
                htmlFor={`${formId}-group-${index}-api-key`}
                label={t('providersPage.form.apiKey')}
                hint={t('providersPage.multiProtocol.apiKeyHint')}
                hintId={`${formId}-group-${index}-api-key-hint`}
              />
              <div className={styles.passwordField}>
                <input
                  id={`${formId}-group-${index}-api-key`}
                  aria-describedby={`${formId}-group-${index}-api-key-hint`}
                  className={`${styles.input} ${styles.passwordInput}`}
                  type={showApiKey ? 'text' : 'password'}
                  value={entry.apiKey}
                  onChange={(event) => updateEntry({ apiKey: event.target.value })}
                  autoComplete="new-password"
                  data-1p-ignore="true"
                  data-lpignore="true"
                  data-bwignore="true"
                  placeholder={
                    mode === 'edit'
                      ? t('providersPage.form.apiKeyEditPlaceholder')
                      : t('providersPage.form.apiKeyCreatePlaceholder')
                  }
                  disabled={mutating}
                />
                <button
                  type="button"
                  className={styles.passwordToggle}
                  onClick={() => setShowApiKey((value) => !value)}
                  disabled={mutating}
                  aria-label={apiKeyToggleLabel}
                  title={apiKeyToggleLabel}
                >
                  {showApiKey ? <IconEyeOff size={15} /> : <IconEye size={15} />}
                </button>
              </div>
            </div>


            <div className={styles.field}>
              <label className={styles.label} htmlFor={`${formId}-group-${index}-proxy`}>
                {t('providersPage.form.proxyUrl')}
              </label>
              <input
                id={`${formId}-group-${index}-proxy`}
                className={styles.input}
                value={entry.proxyUrl}
                onChange={(event) => updateEntry({ proxyUrl: event.target.value })}
                placeholder="http://127.0.0.1:7890"
                disabled={mutating}
              />
            </div>
          </FormSection>

          <FormSection title={t('providersPage.form.sections.routing')}>
            <div className={styles.fieldRow}>
              <div className={styles.field}>
                <label className={styles.label} htmlFor={`${formId}-group-${index}-prefix`}>
                  {t('providersPage.form.prefix')}
                </label>
                <input
                  id={`${formId}-group-${index}-prefix`}
                  className={styles.input}
                  value={entry.prefix}
                  onChange={(event) => updateEntry({ prefix: event.target.value })}
                  disabled={mutating}
                />
              </div>
              <div className={styles.field}>
                <label className={styles.label} htmlFor={`${formId}-group-${index}-priority`}>
                  {t('providersPage.form.priority')}
                </label>
                <input
                  id={`${formId}-group-${index}-priority`}
                  type="number"
                  className={styles.input}
                  value={entry.priority ?? ''}
                  onChange={(event) =>
                    updateEntry({
                      priority: event.target.value === '' ? undefined : Number(event.target.value),
                    })
                  }
                  disabled={mutating}
                />
              </div>
            </div>

            <div className={styles.field}>
              <FieldLabel
                className={styles.labelLine}
                labelClassName={styles.label}
                htmlFor={`${formId}-group-${index}-weight`}
                label={t('providersPage.form.weight')}
                hint={t('providersPage.form.weightHint')}
                hintId={`${formId}-group-${index}-weight-hint`}
              />
              <input
                id={`${formId}-group-${index}-weight`}
                aria-describedby={`${formId}-group-${index}-weight-hint`}
                type="number"
                step="1"
                max={MAX_CREDENTIAL_WEIGHT}
                className={styles.input}
                value={entry.weight ?? ''}
                placeholder="1"
                onChange={(event) =>
                  updateEntry({
                    weight: event.target.value === '' ? undefined : Number(event.target.value),
                  })
                }
                disabled={mutating}
              />
            </div>

            <label className={styles.checkboxRow}>
              <input
                type="checkbox"
                role="switch"
                className={styles.checkboxBox}
                checked={entry.disabled}
                disabled={mutating}
                onChange={(event) => updateEntry({ disabled: event.target.checked })}
              />
              <span className={styles.checkboxText}>{t('providersPage.form.disabled')}</span>
            </label>
          </FormSection>

          <FormSection title={t('providersPage.form.sections.advanced')}>
            <div className={styles.disclosureGroup}>
              <MultiProtocolModelSection
                label={t(`providersPage.multiProtocol.protocolModels.${modelKey}`)}
                protocol={entry.protocol}
                models={entry.models}
                discovery={discovery}
                mutating={mutating}
                onChange={(models) => updateEntry({ models })}
              />
              <ProviderBehaviorEditor
                brand={entry.protocol === 'openai' ? 'openaiCompatibility' : entry.protocol}
                value={entry}
                onChange={updateEntry}
                disabled={mutating}
              />
              <RuntimePolicyEditor
                value={entry.runtimePolicy ?? readRuntimePolicy()}
                onChange={(runtimePolicy) => updateEntry({ runtimePolicy })}
                disabled={mutating}
              />
            </div>
          </FormSection>
        </div>
      ) : null}
    </div>
  );
}

const buildInitialForm = (
  definition: MultiProtocolProviderDefinition,
  resource: ProviderResource | null,
  mode: 'create' | 'edit'
): ProviderEntryFormInput => {
  if (mode === 'create') return emptyMultiProtocolForm(definition);
  const raw = getMultiProtocolRaw(resource, definition.brand);
  return {
    ...emptyMultiProtocolForm(definition),
    multiProtocolKeyEntries: multiProtocolKeyEntriesFromRaw(raw, definition),
  };
};

export function MultiProtocolProviderForm({
  brand = 'kimi',
  ambiguousProtocols = NO_CONFLICTS,
  resource,
  mode,
  mutating,
  formId,
  variant,
  onSubmit,
  onDirtyChange,
}: MultiProtocolProviderFormProps) {
  const { t } = useTranslation();
  const definition = useMemo(() => {
    const base = getMultiProtocolProviderDefinition(brand);
    const protocols = base.protocols.filter(
      (protocol) => !ambiguousProtocols.includes(protocol)
    );
    return {
      ...base,
      protocols,
      defaultProtocol: protocols.includes(base.defaultProtocol)
        ? base.defaultProtocol
        : (protocols[0] ?? base.defaultProtocol),
    };
  }, [ambiguousProtocols, brand]);
  const conflictWarning = ambiguousProtocols.length
    ? multiProtocolConflictMessage(t, ambiguousProtocols)
    : null;
  const [form, setForm] = useState<ProviderEntryFormInput>(() =>
    buildInitialForm(definition, resource, mode)
  );
  const [initialFormSignature] = useState<string>(() =>
    JSON.stringify(buildInitialForm(definition, resource, mode))
  );
  const [error, setError] = useState<string | null>(null);
  const entries = useMemo(
    () => form.multiProtocolKeyEntries ?? [emptyMultiProtocolKeyEntry(definition)],
    [definition, form.multiProtocolKeyEntries]
  );
  const usedProtocols = useMemo(() => new Set(entries.map((entry) => entry.protocol)), [entries]);
  const missingProtocols = useMemo(
    () => definition.protocols.filter((protocol) => !usedProtocols.has(protocol)),
    [definition.protocols, usedProtocols]
  );

  const isDirty = useMemo(
    () => JSON.stringify({ ...form, multiProtocolKeyEntries: entries }) !== initialFormSignature,
    [entries, form, initialFormSignature]
  );

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  const updateEntries = (nextEntries: MultiProtocolKeyEntryInput[]) => {
    setForm((prev) => ({ ...prev, multiProtocolKeyEntries: nextEntries }));
  };

  const updateEntry = (entryIndex: number, nextEntry: MultiProtocolKeyEntryInput) => {
    updateEntries(entries.map((entry, index) => (index === entryIndex ? nextEntry : entry)));
  };

  const removeEntry = (entryIndex: number) => {
    const nextEntries = entries.filter((_, index) => index !== entryIndex);
    updateEntries(
      nextEntries.length || mode === 'edit' ? nextEntries : [emptyMultiProtocolKeyEntry(definition)]
    );
  };

  const addEntry = () => {
    const protocol = missingProtocols[0];
    if (!protocol) return;
    updateEntries([...entries, emptyMultiProtocolKeyEntry(definition, protocol)]);
  };

  const validateEntries = (): string | null => {
    if (entries.some(({ protocol }) => ambiguousProtocols.includes(protocol)))
      return conflictWarning;
    for (const entry of entries) {
      const modelError = validateModelOptions(entry.models);
      if (modelError) return t(modelError);
      if (!entry.runtimePolicy) continue;
      const policyError = validateRuntimePolicy(entry.runtimePolicy);
      if (policyError) return t(policyError);
    }
    if (!entries.length) {
      return mode === 'edit' ? null : t('providersPage.multiProtocol.validation.keyRequired');
    }
    const missingKey = entries.some(
      (entry) => !entry.apiKey.trim() && !entry.existingApiKey?.trim()
    );
    if (missingKey) return t('providersPage.multiProtocol.validation.keyRequired');
    const protocolSet = new Set(entries.map((entry) => entry.protocol));
    if (protocolSet.size !== entries.length) {
      return t('providersPage.multiProtocol.validation.protocolDuplicate');
    }
    if (
      entries.some((entry) => entry.weight !== undefined && !Number.isSafeInteger(entry.weight))
    ) {
      return t('providersPage.form.validation.weightInteger');
    }
    if (
      entries.some((entry) => entry.weight !== undefined && entry.weight > MAX_CREDENTIAL_WEIGHT)
    ) {
      return t('providersPage.form.validation.weightMax', { max: MAX_CREDENTIAL_WEIGHT });
    }
    return null;
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const validationError = validateEntries();
    if (validationError) {
      setError(validationError);
      return;
    }
    try {
      setError(null);
      await onSubmit({ ...form, multiProtocolKeyEntries: entries });
    } catch (err) {
      setError(
        isMultiProtocolPartialMutationError(err)
          ? t('providersPage.multiProtocol.partialMutationWarning')
          : err instanceof Error
            ? err.message
            : String(err)
      );
    }
  };

  const formClassName = [styles.form, variant === 'quickStart' ? styles.quickStartForm : '']
    .filter(Boolean)
    .join(' ');
  const aggregationConflict =
    mode === 'edit'
      ? getMultiProtocolAggregationConflict(getMultiProtocolRaw(resource, definition.brand))
      : null;

  if (aggregationConflict || !definition.protocols.length) {
    return (
      <form id={formId} className={formClassName} onSubmit={(event) => event.preventDefault()}>
        <div className={styles.errorBox} role="alert">
          {aggregationConflict ? t('providersPage.multiProtocol.aggregationConflict') : conflictWarning}
        </div>
      </form>
    );
  }

  return (
    <form id={formId} className={formClassName} onSubmit={handleSubmit} noValidate>
      {conflictWarning && (
        <div className={styles.errorBox} role="note">
          {conflictWarning}
        </div>
      )}
      <FormSection title={t('providersPage.multiProtocol.groupedKeysTitle')}>
        <div className={styles.entriesList}>
          {entries.map((entry, index) => (
            <MultiProtocolKeyEntryCard
              key={`${entry.protocol}-${index}`}
              entry={entry}
              index={index}
              formId={formId}
              mode={mode}
              definition={definition}
              usedProtocols={usedProtocols}
              canRemove={mode === 'edit' || entries.length > 1}
              mutating={mutating}
              onChange={(nextEntry) => updateEntry(index, nextEntry)}
              onRemove={() => removeEntry(index)}
            />
          ))}
          <button
            type="button"
            className={styles.addBtn}
            disabled={mutating || !missingProtocols.length}
            onClick={addEntry}
          >
            <IconPlus size={13} />
            <span>{t('providersPage.multiProtocol.addGroupedKey')}</span>
          </button>
        </div>
      </FormSection>

      {error ? (
        <div className={styles.errorBox} role="alert">
          {error}
        </div>
      ) : null}
    </form>
  );
}
