import {
  ReactNode,
  RefObject,
  SVGProps,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type SyntheticEvent,
} from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PageTransition } from '@/components/common/PageTransition';
import {
  collectPluginProviderLogos,
  EMPTY_PROVIDER_LOGOS,
  PluginProviderLogos,
} from '@/features/plugins/providerLogos';
import { MainRoutes } from '@/router/MainRoutes';
import { authFilesApi, pluginsApi } from '@/services/api';
import {
  IconSidebarAuthFiles,
  IconSidebarConfig,
  IconSidebarDashboard,
  IconSidebarLogs,
  IconSidebarOauth,
  IconSidebarPlugins,
  IconSidebarProviders,
  IconKey,
  IconSidebarQuota,
  IconSidebarRouting,
  IconSidebarRequests,
  IconSidebarSystem,
  IconChevronDown,
} from '@/components/ui/icons';
import { BrandMark } from '@/components/common/BrandMark';
import { useRequestLogCollector } from '@/features/requests/useRequestLogCollector';
import { useQuotaReadingRecorder } from '@/features/quota/forecast/useQuotaReadingRecorder';
import {
  useAuthStore,
  useConfigStore,
  useLanguageStore,
  useNotificationStore,
  useThemeStore,
} from '@/stores';
import { AUTH_FILES_CHANGED_EVENT } from '@/features/authFiles/authFilesEvents';
import {
  collectPluginResourceEntries,
  PLUGIN_RESOURCES_REFRESH_EVENT,
  resolvePluginAssetURL,
  type PluginResourceEntry,
} from '@/features/plugins/pluginResources';
import { triggerHeaderRefresh } from '@/hooks/useHeaderRefresh';
import { LANGUAGE_LABEL_KEYS, LANGUAGE_ORDER } from '@/utils/constants';
import { isSupportedLanguage } from '@/utils/language';
import { getSidebarShortcutLabel, isSidebarToggleShortcut } from '@/utils/sidebarShortcut';
import { BRAND_NAME } from '@/utils/brand';
import { useSidebarNavIndicator } from './useSidebarNavIndicator';
import type { Theme } from '@/types';

const sidebarIcons: Record<string, ReactNode> = {
  dashboard: <IconSidebarDashboard size={18} />,
  apiKeys: <IconKey size={18} />,
  aiProviders: <IconSidebarProviders size={18} />,
  authFiles: <IconSidebarAuthFiles size={18} />,
  oauth: <IconSidebarOauth size={18} />,
  quota: <IconSidebarQuota size={18} />,
  routing: <IconSidebarRouting size={18} />,
  plugins: <IconSidebarPlugins size={18} />,
  config: <IconSidebarConfig size={18} />,
  logs: <IconSidebarLogs size={18} />,
  requests: <IconSidebarRequests size={18} />,
  system: <IconSidebarSystem size={18} />,
};

interface SidebarNavLinkItem {
  kind?: 'link';
  path: string;
  labelKey?: string;
  metaKey?: string;
  label?: string;
  meta?: string;
  badge?: number;
  badgeLabel?: string;
  icon: ReactNode;
}

interface SidebarNavDrawerItem {
  kind: 'drawer';
  id: string;
  label: string;
  meta?: string;
  icon: ReactNode;
  children: SidebarNavLinkItem[];
}

type SidebarNavItem = SidebarNavLinkItem | SidebarNavDrawerItem;

const NAV_TOOLTIP_ID = 'sidebar-nav-tooltip';
const NAV_TOOLTIP_VIEWPORT_MARGIN = 8;

interface SidebarNavGroup {
  id: string;
  labelKey: string;
  items: SidebarNavItem[];
}

const flattenNavItems = (items: SidebarNavItem[]): SidebarNavLinkItem[] =>
  items.flatMap((item) => (item.kind === 'drawer' ? item.children : [item]));

/** 点击菜单外或按下 Escape 时关闭弹出菜单 */
function useMenuDismiss(
  open: boolean,
  menuRef: RefObject<HTMLDivElement | null>,
  onClose: () => void
) {
  useEffect(() => {
    if (!open) {
      return;
    }

    const handlePointerDown = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) {
        onClose();
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleEscape);

    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [open, menuRef, onClose]);
}

function PluginSidebarIcon({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);
  const showImage = Boolean(src) && !failed;

  return showImage ? (
    <img src={src} alt="" onError={() => setFailed(true)} />
  ) : (
    <IconSidebarPlugins size={18} />
  );
}

// Header action icons - smaller size for header buttons
const headerIconProps: SVGProps<SVGSVGElement> = {
  width: 16,
  height: 16,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': 'true',
  focusable: 'false',
};

const headerIcons = {
  refresh: (
    <svg {...headerIconProps}>
      <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
      <path d="M21 3v5h-5" />
    </svg>
  ),
  menu: (
    <svg {...headerIconProps}>
      <path d="M4 7h16" />
      <path d="M4 12h16" />
      <path d="M4 17h16" />
    </svg>
  ),
  close: (
    <svg {...headerIconProps}>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  ),
  chevronLeft: (
    <svg {...headerIconProps}>
      <path d="m14 18-6-6 6-6" />
    </svg>
  ),
  chevronRight: (
    <svg {...headerIconProps}>
      <path d="m10 6 6 6-6 6" />
    </svg>
  ),
  language: (
    <svg {...headerIconProps}>
      <circle cx="12" cy="12" r="10" />
      <path d="M2 12h20" />
      <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
    </svg>
  ),
  sun: (
    <svg {...headerIconProps}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2" />
      <path d="M12 20v2" />
      <path d="m4.93 4.93 1.41 1.41" />
      <path d="m17.66 17.66 1.41 1.41" />
      <path d="M2 12h2" />
      <path d="M20 12h2" />
      <path d="m6.34 17.66-1.41 1.41" />
      <path d="m19.07 4.93-1.41 1.41" />
    </svg>
  ),
  moon: (
    <svg {...headerIconProps}>
      <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9z" />
    </svg>
  ),
  whiteTheme: (
    <svg {...headerIconProps}>
      <rect x="4" y="4" width="16" height="16" rx="4" />
    </svg>
  ),
  autoTheme: (
    <svg {...headerIconProps}>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" stroke="none" />
    </svg>
  ),
  panelLeft: (
    <svg {...headerIconProps}>
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <path d="M9.5 4v16" />
    </svg>
  ),
  chevronUpDown: (
    <svg {...headerIconProps}>
      <path d="m8 9 4-4 4 4" />
      <path d="m16 15-4 4-4-4" />
    </svg>
  ),
  logout: (
    <svg {...headerIconProps}>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <path d="m16 17 5-5-5-5" />
      <path d="M21 12H9" />
    </svg>
  ),
};

const THEME_OPTIONS: Array<{ key: Theme; labelKey: string; icon: ReactNode }> = [
  { key: 'light', labelKey: 'theme.light', icon: headerIcons.sun },
  { key: 'white', labelKey: 'theme.white', icon: headerIcons.whiteTheme },
  { key: 'dark', labelKey: 'theme.dark', icon: headerIcons.moon },
  { key: 'auto', labelKey: 'theme.auto', icon: headerIcons.autoTheme },
];

export function MainLayout() {
  const { t } = useTranslation();
  useRequestLogCollector();
  useQuotaReadingRecorder();
  const { showNotification } = useNotificationStore();
  const location = useLocation();

  const logout = useAuthStore((state) => state.logout);
  const connectionStatus = useAuthStore((state) => state.connectionStatus);
  const apiBase = useAuthStore((state) => state.apiBase);
  const supportsPlugin = useAuthStore((state) => state.supportsPlugin);

  const fetchConfig = useConfigStore((state) => state.fetchConfig);
  const clearCache = useConfigStore((state) => state.clearCache);

  const theme = useThemeStore((state) => state.theme);
  const setTheme = useThemeStore((state) => state.setTheme);
  const language = useLanguageStore((state) => state.language);
  const setLanguage = useLanguageStore((state) => state.setLanguage);

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [authFilesCount, setAuthFilesCount] = useState<number | null>(null);
  const [railTooltip, setRailTooltip] = useState<{
    targetID: string;
    label: string;
    meta?: string;
    anchorTop: number;
    top: number;
  } | null>(null);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [pluginData, setPluginData] = useState<{
    apiBase: string;
    resources: PluginResourceEntry[];
    logos: ReadonlyMap<string, string>;
  } | null>(null);
  const currentPluginData =
    connectionStatus === 'connected' && supportsPlugin && pluginData?.apiBase === apiBase
      ? pluginData
      : null;
  const pluginResources = currentPluginData?.resources ?? [];
  const pluginRequestRef = useRef(0);
  const [expandedPluginResourceIDs, setExpandedPluginResourceIDs] = useState<Set<string>>(
    () => new Set()
  );
  const contentRef = useRef<HTMLDivElement | null>(null);
  const authFilesCountRequestRef = useRef(0);
  const railTooltipRef = useRef<HTMLDivElement | null>(null);
  const focusedRailItemRef = useRef<HTMLElement | null>(null);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLElement | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  const isFirstRouteRef = useRef(true);

  const fullBrandName = BRAND_NAME;
  const abbrBrandName = t('title.abbr');
  const isLogsPage = location.pathname.startsWith('/logs');
  const isPluginResourcePage = location.pathname.startsWith('/plugin-pages');
  const showSidebarLabels = !sidebarCollapsed || sidebarOpen;

  // Keep floating header height available to sticky mobile elements and overlays.
  useLayoutEffect(() => {
    const updateHeaderHeight = () => {
      const height = headerRef.current?.offsetHeight;
      if (height) {
        document.documentElement.style.setProperty('--header-height', `${height}px`);
      }
    };

    updateHeaderHeight();

    const resizeObserver =
      typeof ResizeObserver !== 'undefined' && headerRef.current
        ? new ResizeObserver(updateHeaderHeight)
        : null;
    if (resizeObserver && headerRef.current) {
      resizeObserver.observe(headerRef.current);
    }

    window.addEventListener('resize', updateHeaderHeight);

    return () => {
      if (resizeObserver) {
        resizeObserver.disconnect();
      }
      window.removeEventListener('resize', updateHeaderHeight);
    };
  }, []);

  useLayoutEffect(() => {
    if (!railTooltip) return;

    const updateRailTooltipPosition = () => {
      const tooltip = railTooltipRef.current;
      if (!tooltip) return;

      const halfHeight = tooltip.offsetHeight / 2;
      const minTop = NAV_TOOLTIP_VIEWPORT_MARGIN + halfHeight;
      const maxTop = Math.max(
        minTop,
        window.innerHeight - NAV_TOOLTIP_VIEWPORT_MARGIN - halfHeight
      );
      const top = Math.min(maxTop, Math.max(minTop, railTooltip.anchorTop));

      setRailTooltip((current) => {
        if (!current || current.targetID !== railTooltip.targetID || current.top === top) {
          return current;
        }
        return { ...current, top };
      });
    };

    updateRailTooltipPosition();
    window.addEventListener('resize', updateRailTooltipPosition);
    return () => window.removeEventListener('resize', updateRailTooltipPosition);
  }, [railTooltip]);

  // Keep the content center available to bottom overlays that align with the main area.
  useLayoutEffect(() => {
    const updateContentCenter = () => {
      const el = contentRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const centerX = rect.left + rect.width / 2;
      document.documentElement.style.setProperty('--content-center-x', `${centerX}px`);
    };

    updateContentCenter();

    const resizeObserver =
      typeof ResizeObserver !== 'undefined' && contentRef.current
        ? new ResizeObserver(updateContentCenter)
        : null;

    if (resizeObserver && contentRef.current) {
      resizeObserver.observe(contentRef.current);
    }

    window.addEventListener('resize', updateContentCenter);

    return () => {
      if (resizeObserver) {
        resizeObserver.disconnect();
      }
      window.removeEventListener('resize', updateContentCenter);
      document.documentElement.style.removeProperty('--content-center-x');
    };
  }, []);

  const closeAccountMenu = useCallback(() => setAccountMenuOpen(false), []);
  useEffect(() => {
    if (sidebarCollapsed) setAccountMenuOpen(false);
  }, [sidebarCollapsed]);
  useMenuDismiss(accountMenuOpen, accountMenuRef, closeAccountMenu);

  const handleThemeSelect = useCallback(
    (nextTheme: Theme) => {
      setTheme(nextTheme);
    },
    [setTheme]
  );

  const handleLanguageSelect = useCallback(
    (nextLanguage: string) => {
      if (!isSupportedLanguage(nextLanguage)) {
        return;
      }
      setLanguage(nextLanguage);
    },
    [setLanguage]
  );

  useEffect(() => {
    fetchConfig().catch(() => {
      // Ignore the initial failure; the login flow shows the user-facing prompt.
    });
  }, [fetchConfig]);

  const loadPluginResources = useCallback(async () => {
    const requestID = ++pluginRequestRef.current;
    if (connectionStatus !== 'connected' || !supportsPlugin) {
      setPluginData(null);
      return;
    }

    try {
      const plugins = await pluginsApi.list();
      if (requestID !== pluginRequestRef.current) return;
      setPluginData({
        apiBase,
        resources: collectPluginResourceEntries(plugins.plugins),
        logos: collectPluginProviderLogos(plugins.plugins, apiBase),
      });
    } catch {
      if (requestID === pluginRequestRef.current) setPluginData(null);
    }
  }, [apiBase, connectionStatus, supportsPlugin]);

  const loadAuthFilesCount = useCallback(async () => {
    const requestID = ++authFilesCountRequestRef.current;
    if (connectionStatus !== 'connected') {
      setAuthFilesCount(null);
      return;
    }

    try {
      const response = await authFilesApi.list();
      if (requestID !== authFilesCountRequestRef.current) return;
      setAuthFilesCount(Array.isArray(response?.files) ? response.files.length : null);
    } catch {
      if (requestID !== authFilesCountRequestRef.current) return;
      setAuthFilesCount(null);
    }
  }, [connectionStatus]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadPluginResources();
      void loadAuthFilesCount();
    }, 0);

    window.addEventListener(PLUGIN_RESOURCES_REFRESH_EVENT, loadPluginResources);
    window.addEventListener(AUTH_FILES_CHANGED_EVENT, loadAuthFilesCount);

    return () => {
      pluginRequestRef.current += 1;
      authFilesCountRequestRef.current += 1;
      window.clearTimeout(timer);
      window.removeEventListener(PLUGIN_RESOURCES_REFRESH_EVENT, loadPluginResources);
      window.removeEventListener(AUTH_FILES_CHANGED_EVENT, loadAuthFilesCount);
    };
  }, [apiBase, loadPluginResources, loadAuthFilesCount]);

  const pluginResourceGroups = pluginResources.reduce<
    Array<{ pluginID: string; pluginTitle: string; entries: PluginResourceEntry[] }>
  >((groups, resource) => {
    const group = groups.find((item) => item.pluginID === resource.pluginID);
    if (group) {
      group.entries.push(resource);
      return groups;
    }

    groups.push({
      pluginID: resource.pluginID,
      pluginTitle: resource.pluginTitle,
      entries: [resource],
    });
    return groups;
  }, []);

  const pluginPageNavItems: SidebarNavItem[] = supportsPlugin
    ? pluginResourceGroups.flatMap((group): SidebarNavItem[] => {
        if (group.entries.length === 1) {
          const resource = group.entries[0];
          const pluginLogo = resolvePluginAssetURL(resource.pluginLogo, apiBase);
          return [
            {
              path: resource.route,
              label: resource.label,
              meta: resource.description,
              icon: <PluginSidebarIcon src={pluginLogo} />,
            },
          ];
        }

        const pluginLogo = resolvePluginAssetURL(group.entries[0]?.pluginLogo ?? '', apiBase);
        return [
          {
            kind: 'drawer',
            id: `plugin-pages-${group.pluginID}`,
            label: group.pluginTitle,
            meta: t('plugin_resource.page_count', { count: group.entries.length }),
            icon: <PluginSidebarIcon src={pluginLogo} />,
            children: group.entries.map((resource) => ({
              path: resource.route,
              label: resource.label,
              meta: resource.description,
              icon: <span className="nav-sub-dot" aria-hidden="true" />,
            })),
          },
        ];
      })
    : [];

  const navGroups: SidebarNavGroup[] = [
    {
      id: 'operate',
      labelKey: 'nav_groups.operate',
      items: [
        {
          path: '/',
          labelKey: 'nav.dashboard',
          metaKey: 'nav_meta.dashboard',
          icon: sidebarIcons.dashboard,
        },
      ],
    },
    {
      id: 'gateway',
      labelKey: 'nav_groups.gateway',
      items: [
        {
          path: '/api-keys',
          labelKey: 'nav.api_keys',
          metaKey: 'nav_meta.api_keys',
          icon: sidebarIcons.apiKeys,
        },
        {
          path: '/ai-providers',
          labelKey: 'nav.ai_providers',
          metaKey: 'nav_meta.ai_providers',
          icon: sidebarIcons.aiProviders,
        },
        {
          path: '/auth-files',
          labelKey: 'nav.auth_files',
          metaKey: 'nav_meta.auth_files',
          badge: authFilesCount ?? undefined,
          badgeLabel:
            typeof authFilesCount === 'number'
              ? t('sidebar.auth_files_count', { count: authFilesCount })
              : undefined,
          icon: sidebarIcons.authFiles,
        },
        {
          path: '/oauth',
          labelKey: 'nav.oauth',
          metaKey: 'nav_meta.oauth',
          icon: sidebarIcons.oauth,
        },
        {
          path: '/routing',
          labelKey: 'nav.routing',
          metaKey: 'nav_meta.routing',
          icon: sidebarIcons.routing,
        },
      ],
    },
    {
      id: 'observe',
      labelKey: 'nav_groups.observe',
      items: [
        {
          path: '/quota',
          labelKey: 'nav.quota_management',
          metaKey: 'nav_meta.quota_management',
          icon: sidebarIcons.quota,
        },
        {
          path: '/requests',
          labelKey: 'nav.requests',
          metaKey: 'nav_meta.requests',
          icon: sidebarIcons.requests,
        },
        {
          path: '/logs',
          labelKey: 'nav.logs',
          metaKey: 'nav_meta.logs',
          icon: sidebarIcons.logs,
        },
      ],
    },
    {
      id: 'control',
      labelKey: 'nav_groups.control',
      items: [
        {
          path: '/config',
          labelKey: 'nav.config_management',
          metaKey: 'nav_meta.config_management',
          icon: sidebarIcons.config,
        },
        ...(supportsPlugin
          ? [
              {
                path: '/plugins',
                labelKey: 'nav.plugins',
                metaKey: 'nav_meta.plugins',
                icon: sidebarIcons.plugins,
              },
            ]
          : []),
        {
          path: '/system',
          labelKey: 'nav.system_info',
          metaKey: 'nav_meta.system_info',
          icon: sidebarIcons.system,
        },
      ],
    },
    ...(pluginPageNavItems.length > 0
      ? [
          {
            id: 'plugin-pages',
            labelKey: 'nav_groups.plugin_pages',
            items: pluginPageNavItems,
          },
        ]
      : []),
  ];
  const navItems = navGroups.flatMap((group) => flattenNavItems(group.items));
  const activeNavItem = navItems
    .filter(
      (item) =>
        item.path === location.pathname ||
        (item.path !== '/' && location.pathname.startsWith(`${item.path}/`))
    )
    .sort((a, b) => b.path.length - a.path.length)[0];
  const activePageLabel = activeNavItem
    ? (activeNavItem.label ?? (activeNavItem.labelKey ? t(activeNavItem.labelKey) : ''))
    : '';

  // Name the current page in the browser tab, e.g. "Dashboard · CloudProxyz".
  useEffect(() => {
    document.title = activePageLabel ? `${activePageLabel} · ${BRAND_NAME}` : BRAND_NAME;
  }, [activePageLabel]);

  // Client-side navigation keeps focus on the clicked link; move it to the new page instead.
  useEffect(() => {
    if (isFirstRouteRef.current) {
      isFirstRouteRef.current = false;
      return;
    }
    mainRef.current?.focus({ preventScroll: true });
  }, [location.pathname]);
  const navOrder = navItems.map((item) => item.path);
  const getRouteOrder = (pathname: string) => {
    const trimmedPath =
      pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
    const normalizedPath = trimmedPath === '/dashboard' ? '/' : trimmedPath;

    const authFilesIndex = navOrder.indexOf('/auth-files');
    if (authFilesIndex !== -1) {
      if (normalizedPath === '/auth-files') return authFilesIndex;
      if (normalizedPath.startsWith('/auth-files/')) {
        if (normalizedPath.startsWith('/auth-files/oauth-excluded')) return authFilesIndex + 0.1;
        if (normalizedPath.startsWith('/auth-files/oauth-model-alias')) return authFilesIndex + 0.2;
        return authFilesIndex + 0.05;
      }
    }

    const exactIndex = navOrder.indexOf(normalizedPath);
    if (exactIndex !== -1) return exactIndex;
    const nestedIndex = navOrder.findIndex(
      (path) => path !== '/' && normalizedPath.startsWith(`${path}/`)
    );
    return nestedIndex === -1 ? null : nestedIndex;
  };

  const getTransitionVariant = useCallback((fromPathname: string, toPathname: string) => {
    const normalize = (pathname: string) => {
      const trimmed =
        pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
      return trimmed === '/dashboard' ? '/' : trimmed;
    };

    const from = normalize(fromPathname);
    const to = normalize(toPathname);
    const isAuthFiles = (pathname: string) =>
      pathname === '/auth-files' || pathname.startsWith('/auth-files/');
    if (isAuthFiles(from) && isAuthFiles(to)) return 'ios';
    return 'vertical';
  }, []);

  const handleRefreshAll = async () => {
    clearCache();
    const results = await Promise.allSettled([
      fetchConfig(true),
      loadPluginResources(),
      loadAuthFilesCount(),
      triggerHeaderRefresh(),
    ]);
    const rejected = results.find((result) => result.status === 'rejected');
    if (rejected && rejected.status === 'rejected') {
      const reason = rejected.reason;
      const message =
        typeof reason === 'string' ? reason : reason instanceof Error ? reason.message : '';
      showNotification(
        `${t('notification.refresh_failed')}${message ? `: ${message}` : ''}`,
        'error'
      );
      return;
    }
    showNotification(t('notification.data_refreshed'), 'success');
  };

  const togglePluginResourceDrawer = useCallback((drawerID: string) => {
    setExpandedPluginResourceIDs((current) => {
      const next = new Set(current);
      if (next.has(drawerID)) {
        next.delete(drawerID);
      } else {
        next.add(drawerID);
      }
      return next;
    });
  }, []);

  const showRailTooltip = useCallback(
    (event: SyntheticEvent<HTMLElement>, targetID: string, label: string, meta?: string) => {
      const rect = event.currentTarget.getBoundingClientRect();
      const anchorTop = rect.top + rect.height / 2;
      setRailTooltip({ targetID, label, meta, anchorTop, top: anchorTop });
    },
    []
  );
  const hideRailTooltip = useCallback(() => setRailTooltip(null), []);
  const handleRailTooltipMouseEnter = useCallback(
    (event: ReactMouseEvent<HTMLElement>, targetID: string, label: string, meta?: string) => {
      const focusedItem = focusedRailItemRef.current;
      if (focusedItem && focusedItem !== event.currentTarget) return;
      showRailTooltip(event, targetID, label, meta);
    },
    [showRailTooltip]
  );
  const handleRailTooltipMouseLeave = useCallback(() => {
    if (!focusedRailItemRef.current) hideRailTooltip();
  }, [hideRailTooltip]);
  const handleRailTooltipFocus = useCallback(
    (event: SyntheticEvent<HTMLElement>, targetID: string, label: string, meta?: string) => {
      focusedRailItemRef.current = event.currentTarget;
      showRailTooltip(event, targetID, label, meta);
    },
    [showRailTooltip]
  );
  const handleRailTooltipBlur = useCallback(
    (event: SyntheticEvent<HTMLElement>, targetID: string, label: string, meta?: string) => {
      if (focusedRailItemRef.current === event.currentTarget) {
        focusedRailItemRef.current = null;
      }
      if (event.currentTarget.matches(':hover')) {
        showRailTooltip(event, targetID, label, meta);
      } else {
        hideRailTooltip();
      }
    },
    [hideRailTooltip, showRailTooltip]
  );

  const isMac = useMemo(() => {
    if (typeof navigator === 'undefined') return false;
    const platform =
      (navigator as unknown as { userAgentData?: { platform?: string } }).userAgentData?.platform ||
      navigator.platform ||
      navigator.userAgent ||
      '';
    return /(Mac|iPhone|iPod|iPad)/i.test(platform);
  }, []);

  const shortcutText = getSidebarShortcutLabel(isMac);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isSidebarToggleShortcut(event)) {
        event.preventDefault();
        hideRailTooltip();
        setSidebarCollapsed((prev) => !prev);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [hideRailTooltip]);

  // Rows that can move without the active page changing: collapse, labels, drawers, the nav itself.
  const navLayoutKey = [
    sidebarCollapsed,
    showSidebarLabels,
    sidebarOpen,
    Array.from(expandedPluginResourceIDs).join(','),
    navGroups
      .map((group) =>
        group.items.map((item) => (item.kind === 'drawer' ? item.id : item.path)).join(',')
      )
      .join('|'),
  ].join(':');
  const { containerRef: navSectionRef, indicator: navIndicator } =
    useSidebarNavIndicator<HTMLElement>(location.pathname, navLayoutKey);

  const renderNavBadge = (badge?: number, badgeLabel?: string) =>
    typeof badge === 'number' ? (
      <>
        {badge > 0 ? (
          <span className="nav-badge" aria-hidden="true">
            {badge}
          </span>
        ) : null}
        {badgeLabel ? <span className="nav-badge-sr-only">{badgeLabel}</span> : null}
      </>
    ) : null;

  const renderNavLink = (item: SidebarNavLinkItem, className = 'nav-item') => {
    const itemLabel = item.label ?? (item.labelKey ? t(item.labelKey) : '');
    const itemMeta = item.meta ?? (item.metaKey ? t(item.metaKey) : '');
    const accessibleLabel = item.badgeLabel ? `${itemLabel}, ${item.badgeLabel}` : itemLabel;

    return (
      <NavLink
        key={item.path}
        to={item.path}
        className={({ isActive }) => `${className} ${isActive ? 'active' : ''}`}
        onClick={() => {
          focusedRailItemRef.current = null;
          setSidebarOpen(false);
          hideRailTooltip();
        }}
        aria-label={showSidebarLabels ? undefined : accessibleLabel}
        aria-describedby={
          !showSidebarLabels && itemMeta && railTooltip?.targetID === item.path
            ? NAV_TOOLTIP_ID
            : undefined
        }
        onMouseEnter={
          showSidebarLabels
            ? undefined
            : (event) => handleRailTooltipMouseEnter(event, item.path, itemLabel, itemMeta)
        }
        onMouseLeave={showSidebarLabels ? undefined : handleRailTooltipMouseLeave}
        onFocus={
          showSidebarLabels
            ? undefined
            : (event) => handleRailTooltipFocus(event, item.path, itemLabel, itemMeta)
        }
        onBlur={
          showSidebarLabels
            ? undefined
            : (event) => handleRailTooltipBlur(event, item.path, itemLabel, itemMeta)
        }
      >
        <span className="nav-icon">{item.icon}</span>
        {showSidebarLabels ? (
          <>
            <span className="nav-text">
              <span className="nav-label">{itemLabel}</span>
            </span>
            {renderNavBadge(item.badge, item.badgeLabel)}
          </>
        ) : (
          renderNavBadge(item.badge)
        )}
      </NavLink>
    );
  };

  const renderNavItem = (item: SidebarNavItem) => {
    if (item.kind !== 'drawer') {
      return renderNavLink(item);
    }

    const isActive = item.children.some((child) => child.path === location.pathname);
    const isOpen = isActive || expandedPluginResourceIDs.has(item.id);

    return (
      <div className={`nav-drawer ${isOpen ? 'open' : ''}`} key={item.id}>
        <button
          type="button"
          className={`nav-item nav-drawer-toggle ${isActive ? 'active' : ''} ${
            isOpen ? 'open' : ''
          }`}
          onClick={() => togglePluginResourceDrawer(item.id)}
          aria-label={showSidebarLabels ? undefined : item.label}
          aria-describedby={
            !showSidebarLabels && item.meta && railTooltip?.targetID === item.id
              ? NAV_TOOLTIP_ID
              : undefined
          }
          aria-expanded={isOpen}
          onMouseEnter={
            showSidebarLabels
              ? undefined
              : (event) => handleRailTooltipMouseEnter(event, item.id, item.label, item.meta)
          }
          onMouseLeave={showSidebarLabels ? undefined : handleRailTooltipMouseLeave}
          onFocus={
            showSidebarLabels
              ? undefined
              : (event) => handleRailTooltipFocus(event, item.id, item.label, item.meta)
          }
          onBlur={
            showSidebarLabels
              ? undefined
              : (event) => handleRailTooltipBlur(event, item.id, item.label, item.meta)
          }
        >
          <span className="nav-icon">{item.icon}</span>
          {showSidebarLabels && (
            <>
              <span className="nav-text">
                <span className="nav-label">{item.label}</span>
              </span>
              <span className="nav-drawer-caret" aria-hidden="true">
                <IconChevronDown size={14} />
              </span>
            </>
          )}
        </button>
        {isOpen ? (
          <div className="nav-sub-list">
            {item.children.map((child) => renderNavLink(child, 'nav-item nav-sub-item'))}
          </div>
        ) : null}
      </div>
    );
  };

  const mobileSidebarToggleLabel = sidebarOpen
    ? t('sidebar.toggle_collapse', { defaultValue: 'Close navigation' })
    : t('sidebar.toggle_expand', { defaultValue: 'Open navigation' });

  const sidebarToggleLabel = sidebarCollapsed ? t('sidebar.expand') : t('sidebar.collapse');

  const activeGroup = activeNavItem
    ? navGroups.find((group) =>
        flattenNavItems(group.items).some((item) => item.path === activeNavItem.path)
      )
    : undefined;

  const apiHost = (() => {
    try {
      return new URL(apiBase).host;
    } catch {
      return apiBase;
    }
  })();

  const connectionLabel =
    connectionStatus === 'connected'
      ? t('common.connected')
      : connectionStatus === 'connecting'
        ? t('common.connecting')
        : t('common.disconnected');

  return (
    <div
      className={`app-shell ${sidebarCollapsed ? 'sidebar-is-collapsed' : ''} ${
        isPluginResourcePage ? 'plugin-resource-shell' : ''
      }`}
    >
      <a
        className="skip-link"
        href="#main-content"
        onClick={(event) => {
          // Hash routing owns the URL fragment, so move focus directly.
          event.preventDefault();
          mainRef.current?.focus();
        }}
      >
        {t('common.skip_to_content')}
      </a>

      <button
        type="button"
        className={`sidebar-backdrop ${sidebarOpen ? 'visible' : ''}`}
        onClick={() => setSidebarOpen(false)}
        aria-label={t('common.close')}
        aria-hidden={!sidebarOpen}
        tabIndex={sidebarOpen ? 0 : -1}
      />

      <aside
        className={`sidebar ${sidebarOpen ? 'open' : ''} ${sidebarCollapsed ? 'collapsed' : ''}`}
      >
        <div className="sidebar-header">
          {showSidebarLabels ? (
            <>
              <div className="workspace-menu" ref={accountMenuRef}>
                <button
                  type="button"
                  className="workspace-trigger"
                  onClick={() => setAccountMenuOpen((prev) => !prev)}
                  aria-expanded={accountMenuOpen}
                  aria-controls="workspace-menu-popover"
                  title={fullBrandName}
                >
                  <span className="workspace-mark">
                    <BrandMark size={18} />
                  </span>
                  {showSidebarLabels && (
                    <>
                      <span className="workspace-text">
                        <span className="workspace-name">{abbrBrandName}</span>
                        <span className="workspace-host">{apiHost}</span>
                      </span>
                      <span className="workspace-caret" aria-hidden="true">
                        {headerIcons.chevronUpDown}
                      </span>
                    </>
                  )}
                </button>
                {accountMenuOpen && (
                  <div
                    id="workspace-menu-popover"
                    className="workspace-popover"
                    role="group"
                    aria-label={t('sidebar.workspace_menu')}
                  >
                    <div className="workspace-popover-section">
                      <div className="workspace-popover-label" id="workspace-theme-label">
                        {t('theme.switch')}
                      </div>
                      <div
                        className="theme-grid"
                        role="radiogroup"
                        aria-labelledby="workspace-theme-label"
                      >
                        {THEME_OPTIONS.map((option) => (
                          <button
                            key={option.key}
                            type="button"
                            role="radio"
                            aria-checked={theme === option.key}
                            className={`theme-tile ${theme === option.key ? 'selected' : ''}`}
                            onClick={() => handleThemeSelect(option.key)}
                          >
                            <span className="theme-tile-icon" aria-hidden="true">
                              {option.icon}
                            </span>
                            <span className="theme-tile-label">{t(option.labelKey)}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="workspace-popover-section">
                      <div className="workspace-popover-label" id="workspace-language-label">
                        {t('language.switch')}
                      </div>
                      <div
                        className="option-group"
                        role="radiogroup"
                        aria-labelledby="workspace-language-label"
                      >
                        {LANGUAGE_ORDER.map((lang) => (
                          <button
                            key={lang}
                            type="button"
                            role="radio"
                            aria-checked={language === lang}
                            className={`option-row ${language === lang ? 'selected' : ''}`}
                            onClick={() => handleLanguageSelect(lang)}
                          >
                            <span className="option-radio" aria-hidden="true" />
                            <span className="option-label">{t(LANGUAGE_LABEL_KEYS[lang])}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="workspace-popover-footer">
                      <button
                        type="button"
                        className="workspace-popover-action"
                        onClick={() => {
                          setAccountMenuOpen(false);
                          logout();
                        }}
                      >
                        {headerIcons.logout}
                        <span>{t('header.logout')}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
              <button
                type="button"
                className="sidebar-collapse-toggle"
                onClick={() => {
                  hideRailTooltip();
                  setSidebarCollapsed((prev) => !prev);
                }}
                onMouseEnter={(event) =>
                  handleRailTooltipMouseEnter(
                    event,
                    'sidebar-toggle',
                    sidebarToggleLabel,
                    shortcutText
                  )
                }
                onMouseLeave={handleRailTooltipMouseLeave}
                onFocus={(event) =>
                  handleRailTooltipFocus(event, 'sidebar-toggle', sidebarToggleLabel, shortcutText)
                }
                onBlur={(event) =>
                  handleRailTooltipBlur(event, 'sidebar-toggle', sidebarToggleLabel, shortcutText)
                }
                aria-label={`${sidebarToggleLabel} (${shortcutText})`}
                aria-expanded={!sidebarCollapsed}
                aria-describedby={
                  railTooltip?.targetID === 'sidebar-toggle' ? NAV_TOOLTIP_ID : undefined
                }
              >
                {headerIcons.panelLeft}
              </button>
            </>
          ) : (
            <button
              type="button"
              className="sidebar-expand-toggle"
              onClick={() => {
                hideRailTooltip();
                setSidebarCollapsed(false);
              }}
              onMouseEnter={(event) =>
                handleRailTooltipMouseEnter(
                  event,
                  'sidebar-toggle',
                  sidebarToggleLabel,
                  shortcutText
                )
              }
              onMouseLeave={handleRailTooltipMouseLeave}
              onFocus={(event) =>
                handleRailTooltipFocus(event, 'sidebar-toggle', sidebarToggleLabel, shortcutText)
              }
              onBlur={(event) =>
                handleRailTooltipBlur(event, 'sidebar-toggle', sidebarToggleLabel, shortcutText)
              }
              aria-label={`${sidebarToggleLabel} (${shortcutText})`}
              aria-expanded={false}
              aria-describedby={
                railTooltip?.targetID === 'sidebar-toggle' ? NAV_TOOLTIP_ID : undefined
              }
            >
              <span className="workspace-mark sidebar-expand-mark" aria-hidden="true">
                <BrandMark size={18} />
              </span>
              <span className="sidebar-expand-icon" aria-hidden="true">
                {headerIcons.panelLeft}
              </span>
            </button>
          )}
        </div>

        <nav
          ref={navSectionRef}
          className={`nav-section${navIndicator.style ? ' has-indicator' : ''}`}
          aria-label={t('sidebar.nav_label')}
          data-fade-start={navIndicator.fadeStart || undefined}
          data-fade-end={navIndicator.fadeEnd || undefined}
        >
          {navIndicator.style ? (
            <span
              className="nav-indicator"
              aria-hidden="true"
              data-animate={navIndicator.animate || undefined}
              style={navIndicator.style}
            />
          ) : null}
          {navGroups.map((group, idx) => (
            <div className="nav-group" key={group.id}>
              {showSidebarLabels
                ? idx > 0 && <div className="nav-group-label">{t(group.labelKey)}</div>
                : idx > 0 && <div className="nav-group-divider" aria-hidden="true" />}
              <ul className="nav-list">
                {group.items.map((item) => (
                  <li key={item.kind === 'drawer' ? item.id : item.path}>{renderNavItem(item)}</li>
                ))}
              </ul>
            </div>
          ))}
        </nav>

        <div className="sidebar-footer">
          <div
            className={`connection-pill status-${connectionStatus}`}
            title={`${connectionLabel} · ${apiHost}`}
          >
            <span className="connection-dot" aria-hidden="true" />
            {showSidebarLabels ? (
              <span className="connection-text">{connectionLabel}</span>
            ) : (
              <span className="nav-badge-sr-only">{connectionLabel}</span>
            )}
          </div>
        </div>
      </aside>

      {railTooltip && (
        <div
          ref={railTooltipRef}
          id={NAV_TOOLTIP_ID}
          className="nav-tooltip"
          role="tooltip"
          style={{ top: railTooltip.top }}
        >
          <span className="nav-tooltip-label" aria-hidden="true">
            {railTooltip.label}
          </span>
          {railTooltip.meta ? <span className="nav-tooltip-meta">{railTooltip.meta}</span> : null}
        </div>
      )}

      <div
        className={`content${isLogsPage ? ' content-logs' : ''}${
          isPluginResourcePage ? ' content-plugin-resource' : ''
        }`}
        ref={contentRef}
      >
        <header className="topbar" ref={headerRef}>
          <button
            type="button"
            className="topbar-icon-btn mobile-menu-btn"
            onClick={() => setSidebarOpen((prev) => !prev)}
            aria-label={mobileSidebarToggleLabel}
            aria-expanded={sidebarOpen}
          >
            {sidebarOpen ? headerIcons.close : headerIcons.menu}
          </button>
          <nav className="topbar-crumbs" aria-label={t('sidebar.breadcrumb')}>
            {activeGroup && activeGroup.id !== 'operate' ? (
              <>
                <span className="topbar-crumb-muted">{t(activeGroup.labelKey)}</span>
                <span className="topbar-crumb-sep" aria-hidden="true">
                  /
                </span>
              </>
            ) : null}
            <span className="topbar-crumb-current" aria-current="page">
              {activePageLabel || BRAND_NAME}
            </span>
          </nav>
          <div className="topbar-actions">
            <button
              type="button"
              className="topbar-icon-btn"
              onClick={handleRefreshAll}
              title={t('header.refresh_all')}
              aria-label={t('header.refresh_all')}
            >
              {headerIcons.refresh}
            </button>
          </div>
        </header>
        <main
          id="main-content"
          ref={mainRef}
          tabIndex={-1}
          className={`main-content${isLogsPage ? ' main-content-logs' : ''}${
            isPluginResourcePage ? ' main-content-plugin-resource' : ''
          }`}
        >
          <PluginProviderLogos.Provider value={currentPluginData?.logos ?? EMPTY_PROVIDER_LOGOS}>
            <PageTransition
              render={(location) => <MainRoutes location={location} />}
              getRouteOrder={getRouteOrder}
              getTransitionVariant={getTransitionVariant}
              scrollContainerRef={contentRef}
            />
          </PluginProviderLogos.Provider>
        </main>
      </div>
    </div>
  );
}
