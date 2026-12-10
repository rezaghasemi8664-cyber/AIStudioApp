import React, {
  useState,
  useEffect,
  useCallback,
  useRef,
  useMemo,
  Suspense,
  lazy,
  Component,
  type ErrorInfo,
  type ReactNode,
} from 'react';

import Login from './components/Login';
import Clock from './components/Clock';
import MarketIndex from './components/MarketIndex';
import Dashboard from './components/Dashboard';
import LoadingSpinner from './components/LoadingSpinner';
import RequestActivityIndicator from './components/RequestActivityIndicator';
import WelcomeBanner from './components/WelcomeBanner';
import ComprehensiveGuide from './components/ComprehensiveGuide';

import * as authServiceModule from './services/authService';
import type { StoredUser } from './services/authService';
import * as notificationServiceModule from './services/notificationService';
import { parseSqlServerTehranDate } from './utils/sqlServerTehranDate';
import * as messageServiceModule from './services/messageService';
import * as themeServiceModule from './services/themeService';
import * as apiConfigServiceModule from './services/apiConfigService';
import * as storageServiceModule from './services/storageService';
import * as apiEndpointServiceModule from './services/apiEndpointService';
import * as gapgptServiceModule from './services/gapgptService';
import * as socketServiceModule from './services/socketService';
import { getTodaySiteAnalytics, recordSiteVisit, sendSiteHeartbeat } from './services/siteAnalyticsService';
import { globalSettings } from './services/settingsService';

import { useNotification } from './components/NotificationSystem';

import {
  ChartBarIcon,
  MagnifyingGlassIcon,
  BriefcaseIcon,
  RoniaLogo,
  UserGroupIcon,
  Cog6ToothIcon,
  ArrowRightOnRectangleIcon,
  GlobeAltIcon,
  WifiSlashIcon,
  MegaphoneIcon,
  BellIcon,
  UserCircleIcon,
  XMarkIcon,
  ExclamationTriangleIcon,
  ChevronDownIcon,
  PresentationChartLineIcon,
  ClipboardDocumentIcon,
  CalendarDaysIcon,
  LockClosedIcon,
  PaperclipIcon,
  Squares2X2Icon,
  ScaleIcon,
  BuildingLibraryIcon,
  SparklesIcon,
  BoltIcon,
  ClipboardDocumentListIcon,
  ArrowsPointingOutIcon,
  CpuChipIcon,
  FunnelIcon,
  ListBulletIcon,
  WrenchIcon,
} from './components/Icons';

import type { PortfolioAlertType, AppNotification } from './types';

function logAsyncError(scope: string, error: unknown): void {
  console.error(`[${scope}]`, error);
}

const authService = (authServiceModule || {}) as typeof authServiceModule;
const notificationService = (notificationServiceModule || {}) as typeof notificationServiceModule;
const messageService = (messageServiceModule || {}) as typeof messageServiceModule;
const themeService = (themeServiceModule || {}) as typeof themeServiceModule;
const apiConfigService = (apiConfigServiceModule || {}) as typeof apiConfigServiceModule;
const storageService = (storageServiceModule || {}) as typeof storageServiceModule;
const apiEndpointService = (apiEndpointServiceModule || {}) as typeof apiEndpointServiceModule;
const gapgptService = (gapgptServiceModule || {}) as typeof gapgptServiceModule;
const socketService = (socketServiceModule || {}) as typeof socketServiceModule;

const StockAnalysis = lazy(() => import('./components/StockAnalysis'));
const Scalping = lazy(() => import('./components/Scalping'));
const Portfolio = lazy(() => import('./components/PortfolioEnhanced'));
const TraderJournal = lazy(() => import('./components/TraderJournal'));
const CodalIntelligence = lazy(() => import('./components/CodalIntelligence'));
const StockComparison = lazy(() => import('./components/StockComparison'));
const DailyFilters = lazy(() => import('./components/DailyFilters'));
const UserProfile = lazy(() => import('./components/UserProfile'));
const UserManagement = lazy(() => import('./components/UserManagement'));
const NotificationsManagement = lazy(() => import('./components/NotificationsManagement'));
const Settings = lazy(() => import('./components/Settings'));
const MarketIndicesDashboard = lazy(() => import('./components/MarketIndicesDashboard'));
const HiddenOpportunitiesRadar = lazy(() => import('./components/HiddenOpportunitiesRadar'));
const StrategyLab = lazy(() => import('./components/StrategyLab'));
const PaperTrading = lazy(() => import('./components/PaperTrading'));
const TraderPerformance = lazy(() => import('./components/TraderPerformance'));
const RoniaAssistant = lazy(() => import('./components/RoniaAssistant'));
const OptionsMarket = lazy(() => import('./components/OptionsMarket'));
const Commodity = lazy(() => import('./components/Commodity'));
const AdminPanel = lazy(() => import('./components/AdminPanel'));

type Tab =
  | 'dashboard'
  | 'analysis'
  | 'scalping'
  | 'portfolio'
  | 'traderJournal'
  | 'codalIntelligence'
  | 'comparison'
  | 'dailyFilters'
  | 'users'
  | 'settings'
  | 'notifications'
  | 'profile'
  | 'marketIndices'
  | 'hiddenRadar'
  | 'strategyLab'
  | 'paperTrading'
  | 'traderPerformance'
  | 'roniaAssistant'
  | 'optionsMarket'
  | 'commodity'
  | 'comprehensiveGuide';

const SUBSCRIPTION_RESTRICTED_TABS: Tab[] = ['analysis', 'scalping', 'comparison', 'dailyFilters', 'optionsMarket', 'strategyLab'];
const isSubscriptionRestrictedTab = (tab: Tab): boolean => SUBSCRIPTION_RESTRICTED_TABS.includes(tab);

const TIMING = {
  PRESENCE_INTERVAL: 15_000,
  SCAN_CHECK_INTERVAL: 60_000,
  MARKET_CHECK_INTERVAL: 60_000,
  NOTIFICATION_REFRESH_INTERVAL: 30_000,
  LOCK_TIMEOUT: 2 * 60_000,
} as const;

interface ErrorBoundaryProps {
  children: ReactNode;
  fallback?: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

class LazyErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    console.error('[LazyErrorBoundary] Component failed to load:', error, errorInfo);
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        this.props.fallback || (
          <div className="flex flex-col items-center justify-center h-64 text-center">
            <ExclamationTriangleIcon className="h-12 w-12 text-yellow-500 mb-4" />
            <h3 className="text-lg font-bold text-gray-700 dark:text-gray-300">خطا در بارگذاری بخش</h3>
            <p className="text-sm text-gray-500 mt-2">
              {this.state.error?.message || 'لطفاً صفحه را مجدداً بارگذاری کنید.'}
            </p>
            <button
              onClick={() => {
                this.setState({ hasError: false, error: null });
                window.location.reload();
              }}
              className="mt-4 px-4 py-2 bg-cyan-600 text-white rounded-lg hover:bg-cyan-700 text-sm"
            >
              تلاش مجدد
            </button>
          </div>
        )
      );
    }

    return this.props.children;
  }
}

const OfflineBanner: React.FC = () => (
  <div className="bg-red-600 text-white text-center py-2 px-4 fixed top-0 left-0 right-0 z-50 flex items-center justify-center gap-2 flex-row-reverse">
    <WifiSlashIcon />
    <span>شما آفلاین هستید. برخی از امکانات غیرفعال شده‌اند.</span>
  </div>
);

const SplashScreen: React.FC = () => (
  <div className="fixed inset-0 z-[9999] flex flex-col items-center justify-center bg-[var(--app-bg)] text-[var(--app-color)] transition-colors duration-300">
    <RoniaLogo className="h-24 w-24 text-cyan-500 dark:text-cyan-400 mb-6 animate-pulse" />
    <h1 className="text-2xl font-bold mb-4">تحلیلگر هوشمند بورس رونیا</h1>
    <div className="flex items-center gap-2 text-gray-500 dark:text-gray-400 text-sm">
      <div className="w-2 h-2 bg-cyan-500 rounded-full animate-bounce" style={{ animationDelay: '0s' }} />
      <div className="w-2 h-2 bg-cyan-500 rounded-full animate-bounce" style={{ animationDelay: '0.2s' }} />
      <div className="w-2 h-2 bg-cyan-500 rounded-full animate-bounce" style={{ animationDelay: '0.4s' }} />
      <span>در حال بارگذاری...</span>
    </div>
  </div>
);

const AccessDenied: React.FC = () => (
  <div className="flex flex-col items-center justify-center h-full text-center text-gray-500 py-16">
    <LockClosedIcon className="h-12 w-12 text-yellow-500 mb-4" />
    <h3 className="text-xl font-bold">دسترسی محدود شده است</h3>
    <p className="mt-2 max-w-md">
      اعتبار حساب کاربری شما به پایان رسیده است. برای دسترسی به این بخش، لطفاً از طریق تب
      پروفایل، درخواست تمدید اعتبار ارسال نمایید.
    </p>
  </div>
);

interface TabButtonProps {
  tab: Tab;
  label: string;
  icon: React.ReactElement;
  alertType: 'none' | 'cyan' | 'green' | 'red';
  disabled?: boolean;
  locked?: boolean;
  activeTab: Tab;
  onTabClick: (tab: Tab) => void;
  mobile?: boolean;
}

const TabButton: React.FC<TabButtonProps> = React.memo(
  ({ tab, label, icon, alertType, disabled = false, locked = false, activeTab, onTabClick, mobile = false }) => {
    const alertClasses: Record<string, string> = {
      none: '',
      cyan: 'animate-flash-cyan',
      green: 'animate-flash-green',
      red: 'animate-flash-red',
    };

    const isActive = activeTab === tab;
    const styleId = isActive ? 'tab-active' : 'tab-inactive';
    const hoverBg = isActive ? '' : 'hover:bg-[var(--tab-inactive-hover-bg)]';
    const border = isActive ? (mobile ? 'ring-1 ring-[var(--tab-active-border-color)]' : 'border-b-2 border-[var(--tab-active-border-color)]') : '';

    return (
      <button
        onClick={() => onTabClick(tab)}
        disabled={disabled}
        data-style-id={styleId}
        data-style-name={`تب ${label}`}
        className={`flex items-center gap-2 text-sm font-semibold transition-all duration-200 focus:outline-none ${mobile ? 'w-full justify-start rounded-lg px-3 py-3 text-right' : 'shrink-0 px-4 py-3 whitespace-nowrap rounded-t-lg'} ${alertClasses[alertType]} ${hoverBg} ${border} ${disabled || locked ? 'opacity-50 cursor-not-allowed' : ''}`}
        style={{
          backgroundColor: `var(--${styleId}-bg)`,
          color: `var(--${styleId}-color)`,
          fontFamily: `var(--${styleId}-font-family)`,
          fontSize: `var(--${styleId}-font-size)`,
        }}
      >
        {icon}
        {label}
        {locked && <LockClosedIcon className="w-3 h-3 mr-1" />}
      </button>
    );
  },
);

TabButton.displayName = 'TabButton';

interface ValidityBadgeProps {
  validityInfo: {
    daysRemaining: number | null;
    isExpired: boolean;
    expiryDate: string | null;
  } | null;
}

const ValidityBadge: React.FC<ValidityBadgeProps> = ({ validityInfo }) => {
  if (!validityInfo) return null;

  if (validityInfo.isExpired) {
    return (
      <span className="text-xs bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400 px-2 py-0.5 rounded-full">
        اعتبار پایان یافته
      </span>
    );
  }

  if ((validityInfo.daysRemaining ?? 0) <= 7) {
    return (
      <span className="text-xs bg-yellow-100 dark:bg-yellow-900/30 text-yellow-600 dark:text-yellow-400 px-2 py-0.5 rounded-full">
        {(validityInfo.daysRemaining ?? 0).toLocaleString('fa-IR')} روز باقیمانده
      </span>
    );
  }

  return (
    <span className="text-xs bg-green-100 dark:bg-green-900/30 text-green-600 dark:text-green-400 px-2 py-0.5 rounded-full">
      {(validityInfo.daysRemaining ?? 0).toLocaleString('fa-IR')} روز اعتبار
    </span>
  );
};

const formatRelativeTime = (timestamp: number): string => {
  try {
    const now = new Date();
    const notificationDate = new Date(timestamp);
    const diffInSeconds = Math.floor((now.getTime() - notificationDate.getTime()) / 1000);
    const rtf = new Intl.RelativeTimeFormat('fa-IR', { numeric: 'auto' });

    if (diffInSeconds < 60) return rtf.format(-diffInSeconds, 'second');
    const diffInMinutes = Math.floor(diffInSeconds / 60);
    if (diffInMinutes < 60) return rtf.format(-diffInMinutes, 'minute');
    const diffInHours = Math.floor(diffInMinutes / 60);
    if (diffInHours < 24) return rtf.format(-diffInHours, 'hour');
    const diffInDays = Math.floor(diffInHours / 24);
    return rtf.format(-diffInDays, 'day');
  } catch {
    return '';
  }
};

const playNotificationSound = (): void => {
  const AudioContextClass =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

  if (!AudioContextClass) return;

  try {
    const audioContext = new AudioContextClass();
    const oscillator = audioContext.createOscillator();
    const gainNode = audioContext.createGain();

    oscillator.connect(gainNode);
    gainNode.connect(audioContext.destination);

    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(880, audioContext.currentTime);
    gainNode.gain.setValueAtTime(0.3, audioContext.currentTime);

    oscillator.start(audioContext.currentTime);
    oscillator.stop(audioContext.currentTime + 0.2);
  } catch (error) {
    console.error('Could not play notification sound:', error);
  }
};

const BackgroundTabLoader: React.FC<{
  currentUser: StoredUser;
  isOnline: boolean;
  activeTab: Tab;
  isExpired: boolean;
  onProfileUpdate: (user: StoredUser) => void;
  onPasswordChange: (oldPassword: string, newPassword: string) => Promise<void>;
  onAlertChange: (type: PortfolioAlertType) => void;
  onNavigate: (tab: Tab) => void;
}> = ({
  currentUser,
  isOnline,
  activeTab,
  isExpired,
  onProfileUpdate,
  onPasswordChange,
  onAlertChange,
  onNavigate,
}) => {
  const [ready, setReady] = useState(false);

  const preloadItems = useMemo<Array<{ key: Tab; node: React.ReactNode }>>(
    () => [
      { key: 'analysis', node: <StockAnalysis /> },
      { key: 'scalping', node: <Scalping isOnline={isOnline} /> },
      { key: 'portfolio', node: <Portfolio onAlertChange={onAlertChange} currentUser={currentUser} isOnline={isOnline} /> },
      { key: 'traderJournal', node: <TraderJournal /> },
      { key: 'codalIntelligence', node: <CodalIntelligence isOnline={isOnline} /> },
      { key: 'comparison', node: <StockComparison currentUser={currentUser} isOnline={isOnline} /> },
      { key: 'marketIndices', node: <MarketIndicesDashboard /> },
      { key: 'hiddenRadar', node: <HiddenOpportunitiesRadar /> },
      { key: 'strategyLab', node: <StrategyLab isOnline={isOnline} /> },
      { key: 'paperTrading', node: <PaperTrading isOnline={isOnline} /> },
      { key: 'traderPerformance', node: <TraderPerformance /> },
      { key: 'roniaAssistant', node: <RoniaAssistant isOnline={isOnline} onNavigate={(tab) => onNavigate(tab as Tab)} /> },
      { key: 'optionsMarket', node: <OptionsMarket /> },
      { key: 'dailyFilters', node: <DailyFilters /> },
      { key: 'profile', node: <UserProfile currentUser={currentUser} onProfileUpdate={onProfileUpdate} onPasswordChange={onPasswordChange} /> },
      ...(currentUser.isAdmin ? [
        { key: 'users' as Tab, node: <AdminPanel isOnline={isOnline} onMessageUpdate={() => undefined} onlineCount={0} /> },
        { key: 'notifications' as Tab, node: <NotificationsManagement isOnline={isOnline} /> },
      ] : []),
    ],
    [currentUser, isOnline, onAlertChange, onNavigate, onPasswordChange, onProfileUpdate],
  );

  useEffect(() => {
    if (isExpired) {
      setReady(false);
      return;
    }

    const timer = window.setTimeout(() => setReady(true), 1200);
    return () => window.clearTimeout(timer);
  }, [isExpired]);

  if (isExpired || !ready) return null;

  const hiddenStyle: React.CSSProperties = {
    position: 'fixed',
    insetInlineStart: '-10000px',
    top: 0,
    width: '1px',
    height: '1px',
    overflow: 'hidden',
    opacity: 0,
    pointerEvents: 'none',
    zIndex: -1,
  };

  return (
    <div aria-hidden="true" style={hiddenStyle} data-background-tab-loader="true">
      {preloadItems
        .filter(item => item.key !== activeTab)
        .map(item => (
          <div key={item.key} data-preloaded-tab={item.key}>
            <LazyErrorBoundary fallback={null}>
              <Suspense fallback={null}>{item.node}</Suspense>
            </LazyErrorBoundary>
          </div>
        ))}
    </div>
  );
};

const App: React.FC = () => {
  const [isInitializing, setIsInitializing] = useState(true);
  const [maintenanceStatus, setMaintenanceStatus] = useState<{ enabled: boolean; allowAdmins: boolean; message: string } | null>(null);
  const [initError, setInitError] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<StoredUser | null>(null);
  const [activeTab, setActiveTab] = useState<Tab>('dashboard');
  const [scalpingAlert, setScalpingAlert] = useState(false);
  const [portfolioAlert, setPortfolioAlert] = useState<PortfolioAlertType>('none');
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [showWelcomeBanner, setShowWelcomeBanner] = useState(false);
  const [isExpired, setIsExpired] = useState(false);
  const [onlineUserCount, setOnlineUserCount] = useState(0);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [pendingWatchlistAlertId, setPendingWatchlistAlertId] = useState<string | null>(null);
  const [profileSubscriptionFocusRequest, setProfileSubscriptionFocusRequest] = useState(0);
  const [portfolioWatchlistFocusRequest, setPortfolioWatchlistFocusRequest] = useState(0);
  const [unreadCount, setUnreadCount] = useState(0);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);
  const [viewingNotification, setViewingNotification] = useState<AppNotification | null>(null);

  const notificationPanelRef = useRef<HTMLDivElement>(null);
  const scalpingCheckIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const marketIndexCheckIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const notificationRefreshIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const unsubscribeGlobalSettingsRef = useRef<(() => void) | null>(null);
  const siteVisitRecordedUserIdRef = useRef<string | null>(null);

  const { addNotification } = useNotification();

  const validityInfo = useMemo(() => {
    if (!currentUser) return null;

    try {
      return typeof authService.getUserValidityInfo === 'function'
        ? authService.getUserValidityInfo(currentUser)
        : null;
    } catch {
      return null;
    }
  }, [currentUser]);

  const refreshUnreadCount = useCallback(async (user: StoredUser | null) => {
    if (!user) {
      setUnreadCount(0);
      setNotifications([]);
      return;
    }

    try {
      const [countResult, notificationsResult] = await Promise.all([
        notificationService.getUnreadCount(),
        notificationService.getNotifications(),
      ]);

      if (countResult?.success) {
        setUnreadCount(Number(countResult.data ?? 0));
      }

      if (notificationsResult?.success && Array.isArray(notificationsResult.data)) {
        const mapped = notificationsResult.data.map(item => ({
          id: String(item.id),
          message: item.message,
          title: item.title,
          type: item.type,
          timestamp: parseSqlServerTehranDate(item.createdAt)?.getTime() || Date.now(),
          recipientUserId: user.id,
          read: item.read,
          attachment: item.attachment
            ? { name: item.attachment.name, type: item.attachment.type || 'file', data: item.attachment.url }
            : undefined,
        }));
        setNotifications(mapped);
      }
    } catch (error) {
      console.error('[refreshUnreadCount] Error:', error);
    }
  }, []);

  const handleLogout = useCallback(async () => {
    try {
      const user =
        typeof authService.getStoredCurrentUser === 'function' ? authService.getStoredCurrentUser() : null;

      if (user && typeof authService.removeUserPresence === 'function') {
        authService.removeUserPresence(user.id);
      }

      if (typeof socketService.disconnectSocket === 'function') {
        socketService.disconnectSocket();
      }

      if (typeof authService.logout === 'function') {
        await authService.logout();
      }
    } catch (error) {
      console.error('[handleLogout] Error during logout:', error);
    } finally {
      setCurrentUser(null);
      setNotifications([]);
      setUnreadCount(0);
      setIsExpired(false);
      setShowWelcomeBanner(false);
      setIsNotificationsOpen(false);
      setIsMobileNavOpen(false);
      setViewingNotification(null);
      setActiveTab('dashboard');
      setPortfolioAlert('none');
      setScalpingAlert(false);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    const userId = currentUser?.id == null ? null : String(currentUser.id);

    const visit = async () => {
      if (!mounted || !userId || siteVisitRecordedUserIdRef.current === userId) return;
      // Guard the authenticated session before the request so rerenders and StrictMode
      // effect replays cannot create duplicate visit records.
      siteVisitRecordedUserIdRef.current = userId;
      try {
        await recordSiteVisit();
      } catch (error) {
        if (siteVisitRecordedUserIdRef.current === userId) siteVisitRecordedUserIdRef.current = null;
        console.warn('[SiteAnalytics] visit failed:', error);
      }
    };
    const heartbeat = async () => {
      if (!mounted || !userId) return;
      try { await sendSiteHeartbeat(); } catch (error) { console.warn('[SiteAnalytics] heartbeat failed:', error); }
    };

    if (userId) {
      void visit();
      void heartbeat();
    } else {
      siteVisitRecordedUserIdRef.current = null;
    }

    const timer = window.setInterval(heartbeat, TIMING.PRESENCE_INTERVAL);
    return () => { mounted = false; window.clearInterval(timer); };
  }, [currentUser?.id]);

  useEffect(() => {
    const handleGlobalUnauthorized = () => {
      handleLogout();
      addNotification('نشست شما خاتمه یافته است. لطفا دوباره وارد شوید.', 'error');
    };

    window.addEventListener('auth:unauthorized', handleGlobalUnauthorized);
    return () => {
      window.removeEventListener('auth:unauthorized', handleGlobalUnauthorized);
    };
  }, [handleLogout, addNotification]);

  useEffect(() => {
    if (!currentUser || currentUser.isAdmin) return;
    const check = () => setIsExpired(typeof authService.isAccountExpired === 'function' ? authService.isAccountExpired(currentUser) : false);
    check();
    const timer = window.setInterval(check, 60000);
    return () => window.clearInterval(timer);
  }, [currentUser]);

  useEffect(() => {
    if (!currentUser || currentUser.isAdmin) return;

    let mounted = true;

    const refreshUserValidity = async () => {
      try {
        if (typeof authService.getMe !== 'function') return;
        const result = await authService.getMe();

        if (!mounted || !result?.success || !result.data) return;

        const freshUser = result.data;

        setCurrentUser((previous) => {
          if (!previous) return freshUser;
          return { ...previous, ...freshUser };
        });

        if (typeof authService.isAccountExpired === 'function') {
          setIsExpired(authService.isAccountExpired(freshUser));
        }
      } catch (error) {
        console.warn('[App] دریافت اعتبار به‌روز کاربر ناموفق بود:', error);
      }
    };

    refreshUserValidity();
    const timer = window.setInterval(refreshUserValidity, 60000);

    return () => {
      mounted = false;
      window.clearInterval(timer);
    };
  }, [currentUser?.id, currentUser?.isAdmin]);

  useEffect(() => {
    let mounted = true;

    const setUserState = (user: StoredUser | null) => {
      if (!mounted) return;

      if (!user) {
        setCurrentUser(null);
        setIsExpired(false);
        refreshUnreadCount(null);
        return;
      }

      setCurrentUser(user);

      if (typeof authService.isAccountExpired === 'function') {
        setIsExpired(authService.isAccountExpired(user));
      } else {
        setIsExpired(false);
      }

      void refreshUnreadCount(user);

      if (typeof notificationService.checkAndSendExpiryNotification === 'function') {
        try {
          notificationService.checkAndSendExpiryNotification(user);
        } catch (error) {
          logAsyncError('checkAndSendExpiryNotification failed', error);
        }
      }
    };

    const getCurrentSessionUser = (): StoredUser | null => {
      try {
        return typeof authService.getCurrentUser === 'function' ? authService.getCurrentUser() : null;
      } catch (error) {
        logAsyncError('getCurrentUser failed', error);
        return null;
      }
    };

    const restoreSessionUserQuickly = async () => {
      const storedUser = getCurrentSessionUser();
      const paymentParams = new URLSearchParams(window.location.search);
      const paymentStatus = paymentParams.get('payment');
      const isPaymentReturn = ['success', 'failed', 'cancelled', 'pending'].includes(paymentStatus || '');

      // Payment gateways perform a full-page redirect back to the application.
      // Restore the persisted session immediately so a successful payment return
      // never falls through to the login/introduction screen while the API refreshes.
      if (storedUser) {
        setUserState(storedUser);
        if (isPaymentReturn) setActiveTab('dashboard');
      }

      // Refresh the session from the server in the background. The persisted
      // session remains the fallback if the refresh is temporarily unavailable.
      try {
        const token = typeof authService.getToken === 'function' ? authService.getToken() : null;
        if (token && typeof authService.getMe === 'function') {
          const result = await authService.getMe();
          if (result?.success && result.data) {
            setUserState(result.data);
          }
        }
      } catch (error) {
        console.warn('[App] session restoration from token failed; persisted session retained:', error);
      }

      if (!storedUser && !authService.getToken?.()) {
        setUserState(null);
      }

      // The payment callback only needs to be consumed once. Never leave
      // payment parameters in the application URL after returning from the gateway.
      if (isPaymentReturn) {
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete('payment');
        cleanUrl.searchParams.delete('refId');
        window.history.replaceState({}, document.title, cleanUrl.pathname + cleanUrl.search + cleanUrl.hash);

        if (paymentStatus === 'success') {
          addNotification('پرداخت با موفقیت انجام شد و اشتراک شما فعال شد.', 'success');
        } else if (paymentStatus === 'cancelled') {
          addNotification('پرداخت لغو شد.', 'info');
        } else if (paymentStatus === 'failed') {
          addNotification('پرداخت ناموفق بود. لطفاً وضعیت تراکنش را بررسی کنید.', 'error');
        } else if (paymentStatus === 'pending') {
          addNotification('وضعیت پرداخت در انتظار تأیید است.', 'info');
        }
      }
    };

    const initializeNonBlockingServices = async () => {
      try {
        if (typeof apiEndpointService.initializeDefaults === 'function') {
          await apiEndpointService.initializeDefaults();
        }
      } catch (error) {
        logAsyncError('initializeDefaults failed', error);
      }

      try {
        if (typeof globalSettings.fetchGlobalSettings === 'function') {
          await globalSettings.fetchGlobalSettings();
        }
      } catch (error) {
        logAsyncError('fetchGlobalSettings failed', error);
      }

      try {
        if (!mounted) return;
        if (typeof themeService.initializeTheme === 'function') await themeService.initializeTheme();
      } catch (error) {
        logAsyncError('initializeTheme background refresh failed', error);
      }

      try {
        if (!mounted) return;
      } catch (error) {
        logAsyncError('initializeTseLinks failed', error);
      }
    };

    const initializeApp = async () => {
      try {
        if (typeof storageService.init === 'function') await storageService.init();
        if (!mounted) return;
        if (typeof themeService.initializeTheme === 'function') await themeService.initializeTheme();
        if (!mounted) return;
        // Restore authentication before loading any authenticated settings.
        // This is especially important after a payment-gateway full-page redirect.
        await restoreSessionUserQuickly();
        if (!mounted) return;

        if (typeof storageService.getItem === 'function' && storageService.getItem('ronia_new_scalping_alert') === 'true') {
          setScalpingAlert(true);
        }

        if (mounted) {
          setInitError(null);
          setIsInitializing(false);
        }
        void initializeNonBlockingServices();
      } catch (error) {
        console.error('App initialization failed:', error);
        if (mounted) {
          setInitError('خطا در بارگذاری برنامه. لطفاً صفحه را مجدداً بارگذاری کنید.');
          setIsInitializing(false);
        }
      }
    };

    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    const handleClickOutside = (event: MouseEvent) => {
      if (notificationPanelRef.current && !notificationPanelRef.current.contains(event.target as Node)) setIsNotificationsOpen(false);
    };

    const handleStorageChange = (event: StorageEvent) => {
      if (event.key === 'ronia_notifications') refreshUnreadCount(getCurrentSessionUser());
      if (event.key === 'ronia_new_scalping_alert' && event.newValue === 'true') {
        setScalpingAlert(true);
        playNotificationSound();
      }
    };

    const handleBeforeUnload = () => {
      try {
        const user = getCurrentSessionUser();
        if (user && typeof authService.removeUserPresence === 'function') authService.removeUserPresence(user.id);
      } catch {
        //
      }
    };

    void initializeApp();
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('storage', handleStorageChange);
    window.addEventListener('beforeunload', handleBeforeUnload);

    const presenceInterval = setInterval(() => {
      try {
        const user = getCurrentSessionUser();
        if (!user) return;
        if (typeof authService.updateUserPresence === 'function') authService.updateUserPresence(user.id);
        if (user.isAdmin) {
          void getTodaySiteAnalytics()
            .then((stats) => {
              if (stats && Number.isFinite(stats.onlineCount)) setOnlineUserCount(stats.onlineCount);
            })
            .catch(() => {
              // Keep the last known online count if analytics is temporarily unavailable.
            });
        }
      } catch {
        //
      }
    }, TIMING.PRESENCE_INTERVAL);

    return () => {
      mounted = false;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('storage', handleStorageChange);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      clearInterval(presenceInterval);
      if (scalpingCheckIntervalRef.current) clearInterval(scalpingCheckIntervalRef.current);
      if (marketIndexCheckIntervalRef.current) clearInterval(marketIndexCheckIntervalRef.current);
      if (notificationRefreshIntervalRef.current) clearInterval(notificationRefreshIntervalRef.current);
    };
  }, [refreshUnreadCount, handleLogout]);

  useEffect(() => {
    let mounted = true;
    const cleanupSubscription = () => {
      if (unsubscribeGlobalSettingsRef.current) {
        unsubscribeGlobalSettingsRef.current();
        unsubscribeGlobalSettingsRef.current = null;
      }
    };
    let notificationSocket: any = null;
    const refreshNotifications = () => {
      if (mounted && currentUser) void refreshUnreadCount(currentUser);
    };
    const disconnectSocket = () => {
      if (typeof socketService.disconnectSocket === 'function') socketService.disconnectSocket();
    };
    const refreshGlobalSettingsAndUi = async () => {
      try {
        if (typeof globalSettings.fetchGlobalSettings === 'function') await globalSettings.fetchGlobalSettings();
        if (!mounted) return;
        if (typeof themeService.initializeTheme === 'function') await themeService.initializeTheme();
        if (!mounted) return;
      } catch (error) {
        console.error('[App] Failed to refresh global settings from socket event:', error);
      }
    };
    cleanupSubscription();
    if (!currentUser) {
      disconnectSocket();
      return () => { mounted = false; cleanupSubscription(); disconnectSocket(); };
    }
    try {
      if (typeof socketService.initializeSocket === 'function') socketService.initializeSocket();
      notificationSocket = typeof socketService.getSocket === 'function' ? socketService.getSocket() : null;
      notificationSocket?.on('notifications:updated', refreshNotifications);
      if (typeof socketService.onGlobalSettingsUpdated === 'function') {
        unsubscribeGlobalSettingsRef.current = socketService.onGlobalSettingsUpdated(async () => {
          if (!mounted) return;
          await refreshGlobalSettingsAndUi();
        });
      }
    } catch (error) {
      console.error('[App] Failed to initialize socket or subscribe to settings events:', error);
    }
    return () => { mounted = false; notificationSocket?.off('notifications:updated', refreshNotifications); cleanupSubscription(); disconnectSocket(); };
  }, [currentUser, refreshUnreadCount]);

  useEffect(() => {
    if (notificationRefreshIntervalRef.current) {
      clearInterval(notificationRefreshIntervalRef.current);
      notificationRefreshIntervalRef.current = null;
    }
    if (!currentUser) {
      setUnreadCount(0);
      setNotifications([]);
      return;
    }
    const refreshNotifications = () => { void refreshUnreadCount(currentUser); };
    refreshNotifications();
    notificationRefreshIntervalRef.current = setInterval(refreshNotifications, TIMING.NOTIFICATION_REFRESH_INTERVAL);
    return () => {
      if (notificationRefreshIntervalRef.current) {
        clearInterval(notificationRefreshIntervalRef.current);
        notificationRefreshIntervalRef.current = null;
      }
    };
  }, [currentUser, refreshUnreadCount]);

  useEffect(() => {
    if (scalpingCheckIntervalRef.current) {
      clearInterval(scalpingCheckIntervalRef.current);
      scalpingCheckIntervalRef.current = null;
    }
    if (!currentUser || !isOnline || isExpired) return;
    let isCancelled = false;
    let scanInProgress = false;
    const checkScalping = async () => {
      if (isCancelled || scanInProgress) return;
      scanInProgress = true;
      try {
        if (typeof apiConfigService.getScalpingSchedule !== 'function') return;
        const schedule = apiConfigService.getScalpingSchedule();
        if (!schedule?.isEnabled) return;
        const now = new Date();
        if (!Array.isArray(schedule.days) || !schedule.days.includes(now.getDay())) return;
        const currentTime = now.toTimeString().slice(0, 5);
        if (!schedule.startTime || !schedule.endTime || currentTime < schedule.startTime || currentTime > schedule.endTime) return;
        const lockKey = 'ronia_scalping_scan_lock';
        const rawLockTimestamp = typeof storageService.getItem === 'function' ? storageService.getItem(lockKey) : null;
        const lockTimestamp = Number.parseInt(rawLockTimestamp || '0', 10);
        if (Number.isFinite(lockTimestamp) && Date.now() - lockTimestamp < TIMING.LOCK_TIMEOUT) return;
        if (typeof storageService.setItem === 'function') storageService.setItem(lockKey, Date.now().toString());
        try {
          if (typeof gapgptService.runAutomatedScalping === 'function') {
            const result = await gapgptService.runAutomatedScalping();
            if (isCancelled) return;
            if (result?.newOpportunitySymbols?.length > 0) {
              addNotification(`فرصت‌های جدید: ${result.newOpportunitySymbols.join(', ')}`, 'success');
              setScalpingAlert(true);
            }
          }
        } finally {
          if (typeof storageService.removeItem === 'function') storageService.removeItem(lockKey);
        }
      } catch (error) {
        console.error('Scalping scan failed:', error);
      } finally {
        scanInProgress = false;
      }
    };
    void checkScalping();
    scalpingCheckIntervalRef.current = setInterval(checkScalping, TIMING.SCAN_CHECK_INTERVAL);
    return () => {
      isCancelled = true;
      if (scalpingCheckIntervalRef.current) {
        clearInterval(scalpingCheckIntervalRef.current);
        scalpingCheckIntervalRef.current = null;
      }
    };
  }, [currentUser, isOnline, isExpired, addNotification]);

  // Handle the result of the ZarinPal browser redirect once the user returns to the app.
  useEffect(() => {
    if (!currentUser || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const payment = params.get('payment');
    if (!payment) return;

    const messages: Record<string, { text: string; type: 'success' | 'info' | 'error' }> = {
      success: { text: 'پرداخت با موفقیت تأیید شد و اشتراک شما فعال/تمدید شد.', type: 'success' },
      cancelled: { text: 'پرداخت توسط کاربر تکمیل نشد.', type: 'info' },
      pending: { text: 'وضعیت پرداخت هنوز نهایی نشده است. لطفاً وضعیت اشتراک را بررسی کنید.', type: 'info' },
      failed: { text: 'پرداخت یا تأیید تراکنش ناموفق بود. در صورت کسر وجه، وضعیت تراکنش را پیگیری کنید.', type: 'error' },
    };
    const result = messages[payment];
    if (result) addNotification(result.text, result.type);

    const cleanUrl = new URL(window.location.href);
    cleanUrl.searchParams.delete('payment');
    cleanUrl.searchParams.delete('refId');
    window.history.replaceState({}, document.title, cleanUrl.pathname + cleanUrl.search + cleanUrl.hash);
  }, [currentUser, addNotification]);

  useEffect(() => {
    if (marketIndexCheckIntervalRef.current) {
      clearInterval(marketIndexCheckIntervalRef.current);
      marketIndexCheckIntervalRef.current = null;
    }
    if (!currentUser || !isOnline) return;
    let isCancelled = false;
    let updateInProgress = false;
    const checkMarketIndex = async () => {
      if (isCancelled || updateInProgress) return;
      updateInProgress = true;
      try {
        if (typeof apiConfigService.getMarketIndexSchedule !== 'function') return;
        const schedule = apiConfigService.getMarketIndexSchedule();
        if (!schedule?.isEnabled) return;
        const now = new Date();
        if (!Array.isArray(schedule.days) || !schedule.days.includes(now.getDay())) return;
        if (typeof gapgptService.updateMarketIndex === 'function') await gapgptService.updateMarketIndex();
      } catch (error) {
        console.error('Market index update failed:', error);
      } finally {
        updateInProgress = false;
      }
    };
    void checkMarketIndex();
    marketIndexCheckIntervalRef.current = setInterval(checkMarketIndex, TIMING.MARKET_CHECK_INTERVAL);
    return () => {
      isCancelled = true;
      if (marketIndexCheckIntervalRef.current) {
        clearInterval(marketIndexCheckIntervalRef.current);
        marketIndexCheckIntervalRef.current = null;
      }
    };
  }, [currentUser, isOnline]);

  const buildSafeUser = useCallback((baseUser: StoredUser, incomingUser?: Partial<StoredUser> | null): StoredUser => ({
    ...baseUser,
    ...(incomingUser || {}),
    isAdmin: incomingUser?.isAdmin ?? baseUser.isAdmin ?? false,
    role: incomingUser?.role || baseUser.role || 'user',
    id: baseUser.id,
    username: baseUser.username,
  }), []);

  const persistUser = useCallback((user: StoredUser) => {
    if (typeof authService.setCurrentUser === 'function') authService.setCurrentUser(user);
    else localStorage.setItem('user', JSON.stringify(user));
  }, []);

  const handleLogin = useCallback(async (user: StoredUser) => {
    const safeUser = buildSafeUser(user);
    setCurrentUser(safeUser);
    persistUser(safeUser);
    if (typeof authService.isAccountExpired === 'function') setIsExpired(authService.isAccountExpired(safeUser));
    else setIsExpired(false);
    setActiveTab('dashboard');
    setIsMobileNavOpen(false);
    setInitError(null);
    setShowWelcomeBanner(true);
    setIsNotificationsOpen(false);
    setViewingNotification(null);
    if (typeof notificationService.checkAndSendExpiryNotification === 'function') {
      try { notificationService.checkAndSendExpiryNotification(safeUser); } catch (error) { console.error('[handleLogin] checkAndSendExpiryNotification failed:', error); }
    }
    void refreshUnreadCount(safeUser);
  }, [buildSafeUser, persistUser, refreshUnreadCount]);

  const handleTabClick = useCallback((tab: Tab) => {
    setIsMobileNavOpen(false);
    if (isExpired && !currentUser?.isAdmin && isSubscriptionRestrictedTab(tab)) {
      addNotification('کاربر گرامی مدت اشتراک شما به پایان رسیده است لطفا جهت استفاده از تمامی امکانات نرم افزار نسبت به تهیه اشتراک اقدام فرمایید', 'info');
      return;
    }
    setActiveTab(tab);
    if (tab === 'scalping') {
      setScalpingAlert(false);
      if (typeof storageService.removeItem === 'function') storageService.removeItem('ronia_new_scalping_alert');
    }
    if (tab !== 'notifications') setIsNotificationsOpen(false);
  }, [activeTab, addNotification, currentUser, isExpired]);

  const handlePasswordChange = useCallback(async (currentPass: string, newPass: string) => {
    if (!currentUser) throw new Error('کاربر وارد نشده است.');
    if (typeof authService.changePassword !== 'function') throw new Error('سرویس تغییر رمز عبور در دسترس نیست.');
    await authService.changePassword(currentPass, newPass);
    const freshUser = typeof authService.getCurrentUser === 'function' ? authService.getCurrentUser() : null;
    if (freshUser) {
      const safeUser = buildSafeUser(currentUser, freshUser);
      setCurrentUser(safeUser);
      persistUser(safeUser);
      if (typeof authService.isAccountExpired === 'function') setIsExpired(authService.isAccountExpired(safeUser));
    }
    handleLogout();
  }, [buildSafeUser, currentUser, persistUser, handleLogout]);

  const handleProfileUpdate = useCallback((updatedUser: StoredUser) => {
    if (!currentUser) return;
    const safeUser = buildSafeUser(currentUser, updatedUser);
    setCurrentUser(safeUser);
    persistUser(safeUser);
    if (typeof authService.isAccountExpired === 'function') setIsExpired(authService.isAccountExpired(safeUser));
  }, [buildSafeUser, currentUser, persistUser]);

  const handleToggleNotifications = useCallback(() => setIsNotificationsOpen(prev => !prev), []);

  const handleDashboardNavigate = useCallback((target: string) => {
    if (target === 'bell') {
      setIsNotificationsOpen(true);
      if (currentUser) void refreshUnreadCount(currentUser);
      return;
    }
    if (target === 'profileSubscription') {
      setProfileSubscriptionFocusRequest(value => value + 1);
      handleTabClick('profile');
      return;
    }
    if (target === 'portfolioWatchlist') {
      setPortfolioWatchlistFocusRequest(value => value + 1);
      handleTabClick('portfolio');
      return;
    }
    handleTabClick(target as Tab);
  }, [currentUser, handleTabClick, refreshUnreadCount]);

  const handleViewNotification = useCallback((notification: AppNotification) => {
    const watchlistAlertMatch = notification.type?.match(/^wa:(.+)$/);
    if (watchlistAlertMatch) {
      setPendingWatchlistAlertId(watchlistAlertMatch[1]);
      setIsNotificationsOpen(false);
      handleTabClick('portfolio');
    } else {
      setViewingNotification(notification);
    }
    if (!notification.read && currentUser) {
      if (typeof notificationService.markSingleNotificationAsRead === 'function') {
        void notificationService.markSingleNotificationAsRead(notification.id).then(() => {
          setNotifications(items => items.map(item => item.id === notification.id ? { ...item, read: true } : item));
          setViewingNotification(item => item?.id === notification.id ? { ...item, read: true } : item);
          void refreshUnreadCount(currentUser);
        });
      }
    }
  }, [currentUser, refreshUnreadCount, handleTabClick]);

  const handleDeleteNotification = useCallback(async (notificationId: string) => {
    if (!currentUser) return;
    try {
      const response = await notificationService.deleteNotification(notificationId);
      if (!response?.success) throw new Error(response?.message || 'حذف اطلاعیه ناموفق بود');
      setViewingNotification(null);
      setNotifications(items => items.filter(item => item.id !== notificationId));
      await refreshUnreadCount(currentUser);
    } catch (error) {
      console.error('[Notification] delete failed:', error);
      addNotification('حذف اطلاعیه ناموفق بود.', 'error');
    }
  }, [currentUser, refreshUnreadCount, addNotification]);

  const handleCloseNotificationModal = useCallback(() => setViewingNotification(null), []);
  const handleCloseWelcomeBanner = useCallback(() => setShowWelcomeBanner(false), []);

  const renderContent = useCallback(() => {
    if (!currentUser) return null;
    if (isExpired && isSubscriptionRestrictedTab(activeTab)) return <AccessDenied />;
    switch (activeTab) {
      case 'dashboard':
        return (
          <Dashboard
            isOnline={isOnline}
            unreadAlertCount={unreadCount}
            subscriptionDaysRemaining={validityInfo?.daysRemaining ?? null}
            subscriptionExpired={validityInfo?.isExpired ?? isExpired}
            onNavigate={handleDashboardNavigate}
          />
        );
      case 'analysis': return <StockAnalysis />;
      case 'scalping': return <Scalping isOnline={isOnline} />;
      case 'portfolio': return <Portfolio onAlertChange={setPortfolioAlert} currentUser={currentUser} isOnline={isOnline} focusWatchlistAlertId={pendingWatchlistAlertId} onWatchlistAlertFocused={() => setPendingWatchlistAlertId(null)} focusWatchlistRequest={portfolioWatchlistFocusRequest} />;
      case 'traderJournal': return <TraderJournal />;
      case 'codalIntelligence': return <CodalIntelligence isOnline={isOnline} />;
      case 'comparison': return <StockComparison currentUser={currentUser} isOnline={isOnline} />;
      case 'marketIndices': return <MarketIndicesDashboard />;
      case 'hiddenRadar': return <HiddenOpportunitiesRadar />;
      case 'optionsMarket': return <OptionsMarket />;
      case 'commodity': return <Commodity />;
      case 'strategyLab':
        return <StrategyLab isOnline={isOnline} />;
      case 'paperTrading':
        return <PaperTrading isOnline={isOnline} />;
      case 'traderPerformance':
        return <TraderPerformance />;
      case 'roniaAssistant': return <RoniaAssistant isOnline={isOnline} onNavigate={(tab) => handleTabClick(tab as Tab)} />;
      case 'dailyFilters': return <DailyFilters />;
      case 'comprehensiveGuide': return <ComprehensiveGuide />;
      case 'settings':
        return <Settings currentUser={currentUser} />;
      case 'profile': return <UserProfile currentUser={currentUser} onProfileUpdate={handleProfileUpdate} onPasswordChange={handlePasswordChange} focusSubscriptionRequest={profileSubscriptionFocusRequest} />;
      case 'users': return currentUser.isAdmin ? <AdminPanel isOnline={isOnline} onMessageUpdate={() => refreshUnreadCount(currentUser)} onlineCount={onlineUserCount} /> : <div className="text-center py-8 text-gray-500"><LockClosedIcon className="h-8 w-8 mx-auto mb-2" /><p>شما دسترسی ندارید.</p></div>;
      case 'notifications': return currentUser.isAdmin ? <NotificationsManagement isOnline={isOnline} /> : <div className="text-center py-8 text-gray-500"><LockClosedIcon className="h-8 w-8 mx-auto mb-2" /><p>شما دسترسی ندارید.</p></div>;
      default: return isExpired ? <AccessDenied /> : <StockAnalysis />;
    }
  }, [activeTab, currentUser, handlePasswordChange, handleProfileUpdate, handleTabClick, handleDashboardNavigate, isExpired, isOnline, onlineUserCount, refreshUnreadCount, unreadCount, validityInfo, profileSubscriptionFocusRequest]);

  useEffect(() => {
    let active = true;
    const loadMaintenanceStatus = async () => {
      try {
        const response = await fetch('/api/maintenance/status', { cache: 'no-store', credentials: 'same-origin' });
        if (!response.ok) return;
        const payload = await response.json();
        const data = payload?.data;
        if (active && payload?.success && data) {
          setMaintenanceStatus({
            enabled: data.enabled === true,
            allowAdmins: data.allowAdmins !== false,
            message: String(data.message || 'سامانه موقتاً در حال نگهداری است.'),
          });
        }
      } catch (error) {
        console.warn('[App] دریافت وضعیت تعمیرات ناموفق بود:', error);
      }
    };
    void loadMaintenanceStatus();
    const timer = window.setInterval(loadMaintenanceStatus, 30000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  if (isInitializing) return <SplashScreen />;
  if (initError) return <div className="min-h-screen flex items-center justify-center p-4"><div className="text-center"><ExclamationTriangleIcon className="h-16 w-16 text-yellow-500 mx-auto mb-4" /><p className="text-red-600 dark:text-red-400 mt-4">{initError}</p><button onClick={() => window.location.reload()} className="mt-4 px-6 py-2 bg-cyan-600 text-white rounded-lg hover:bg-cyan-700 transition-colors">بارگذاری مجدد</button></div></div>;
  if (maintenanceStatus?.enabled && !(currentUser?.isAdmin && maintenanceStatus.allowAdmins)) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-[var(--app-bg)] text-[var(--app-color)]" dir="rtl">
        <div className="w-full max-w-xl rounded-2xl border border-amber-500/30 bg-white dark:bg-gray-900 p-8 text-center shadow-xl">
          <ExclamationTriangleIcon className="h-16 w-16 text-amber-500 mx-auto mb-5" />
          <h1 className="text-2xl font-extrabold mb-3">سامانه در حال تعمیرات است</h1>
          <p className="text-base leading-8 whitespace-pre-wrap text-gray-600 dark:text-gray-300">{maintenanceStatus.message}</p>
          <p className="mt-5 text-sm text-gray-500">لطفاً پس از پایان عملیات تعمیرات دوباره مراجعه کنید.</p>
          {!currentUser && maintenanceStatus.allowAdmins && (
            <details className="mt-6 text-right">
              <summary className="cursor-pointer text-sm text-cyan-600">ورود مدیر سامانه</summary>
              <div className="mt-4"><Login onLogin={handleLogin} /></div>
            </details>
          )}
          <button onClick={() => window.location.reload()} className="mt-6 px-5 py-2 rounded-lg bg-cyan-600 text-white font-semibold">بررسی مجدد</button>
        </div>
      </div>
    );
  }
  if (!currentUser) return <Login onLogin={handleLogin} />;

  return (
    <LazyErrorBoundary
      fallback={
        <div className="min-h-screen flex items-center justify-center p-6 bg-[var(--app-bg)] text-[var(--app-color)]">
          <div className="w-full max-w-lg rounded-2xl border border-red-500/20 bg-red-500/10 p-6 text-center" dir="rtl">
            <ExclamationTriangleIcon className="h-14 w-14 text-yellow-500 mx-auto mb-4" />
            <h2 className="text-xl font-bold mb-2">خطا در بارگذاری محیط کاربری</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400 mb-5">
              یکی از اجزای محیط پس از ورود با خطای اجرایی مواجه شد. لطفاً صفحه را مجدداً بارگذاری کنید.
            </p>
            <button
              onClick={() => window.location.reload()}
              className="px-5 py-2 rounded-lg bg-cyan-600 text-white font-semibold"
            >
              بارگذاری مجدد
            </button>
          </div>
        </div>
      }
    >
      <>
      {showWelcomeBanner && <WelcomeBanner onClose={handleCloseWelcomeBanner} />}
      <div className={`app-shell min-h-screen text-[var(--app-color)] flex flex-col p-3 sm:p-4 lg:p-6 transition-colors duration-300 ${!isOnline && !currentUser.isAdmin ? 'pt-12' : ''}`}>
        {!isOnline && !currentUser.isAdmin && <OfflineBanner />}
        {activeTab === 'dashboard' && <header data-style-id="header" data-style-name="هدر اصلی" className="app-header -mx-3 sm:-mx-4 lg:-mx-6 mb-4 rounded-none sm:rounded-2xl border-b sm:border shadow-sm overflow-visible px-3 sm:px-5 lg:px-6 py-4 sm:py-5" style={{ backgroundColor: 'var(--header-bg)', borderColor: 'var(--header-border-color)' }}>
          <div className="flex flex-col gap-4 sm:gap-5">
            <div className="flex flex-wrap lg:flex-nowrap items-center justify-between gap-x-4 gap-y-3">
              <div className="brand-lockup flex min-w-0 flex-1 items-center gap-3">
                <img src="/2.png" alt="لوگوی رونیا" className="brand-logo h-14 w-14 sm:h-16 sm:w-16 object-contain shrink-0" />
                <div className="brand-copy min-w-0">
                  <h1 className="brand-title whitespace-nowrap text-base sm:text-lg lg:text-xl font-extrabold tracking-tight">تحلیلگر هوشمند بورس <span>رونیا</span></h1>
                  <p className="brand-subtitle hidden sm:block text-xs lg:text-sm mt-1">هوشمندی داده‌محور برای تصمیم‌گیری بهتر در بازار سرمایه</p>
                </div>
              </div>
              <div className="flex flex-wrap lg:flex-nowrap items-center justify-end gap-2 sm:gap-3 relative shrink-0">
                <div className="rounded-xl border px-3 py-2" style={{ borderColor: 'var(--header-border-color)', backgroundColor: 'var(--color-surface)' }}>
                  <ValidityBadge validityInfo={validityInfo} />
                </div>
                {currentUser.isAdmin && onlineUserCount > 0 && <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 px-3 py-2 text-xs font-semibold"><span className="h-2 w-2 rounded-full bg-blue-500" />{onlineUserCount} آنلاین</span>}
                <button onClick={handleToggleNotifications} className="relative p-2.5 rounded-xl border border-transparent hover:border-gray-200 dark:hover:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors" title="اطلاعیه‌ها" aria-label="اطلاعیه‌ها">
                  <BellIcon />
                  {unreadCount > 0 && <span className="absolute top-1 right-1 flex h-4 w-4"><span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" /><span className="relative inline-flex rounded-full h-3 w-3 bg-red-500 items-center justify-center text-white text-[10px] font-bold">{unreadCount > 9 ? '9+' : unreadCount}</span></span>}
                </button>
                {isNotificationsOpen && <div ref={notificationPanelRef} className="absolute top-12 left-0 w-80 max-w-[calc(100vw-2rem)] max-h-96 overflow-y-auto bg-white dark:bg-gray-800 rounded-xl shadow-2xl border border-gray-200 dark:border-gray-700 z-30"><div className="p-3 border-b border-gray-200 dark:border-gray-700 font-semibold flex justify-between items-center"><span>اطلاعیه‌ها</span>{unreadCount > 0 && <span className="text-xs bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400 px-2 py-0.5 rounded-full">{unreadCount} خوانده نشده</span>}</div>{notifications.length > 0 ? <ul>{notifications.map(n => <li key={n.id} onClick={() => handleViewNotification(n)} className={`p-3 border-b border-gray-100 dark:border-gray-700 cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors ${!n.read ? 'font-bold bg-blue-50/50 dark:bg-blue-900/10' : ''}`}><div className="flex items-start gap-2"><div className="min-w-0 flex-1 text-right">{n.title && <p className="text-sm font-black text-cyan-700 dark:text-cyan-300">{n.title}</p>}<p className="text-sm line-clamp-2 text-right">{n.message}</p><p className="text-xs text-gray-500 mt-1 text-right">{formatRelativeTime(n.timestamp)}</p></div><button type="button" onClick={event => { event.stopPropagation(); void handleDeleteNotification(n.id); }} className="shrink-0 rounded-md p-1.5 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30" title="حذف اعلان" aria-label="حذف اعلان"><XMarkIcon /></button></div></li>)}</ul> : <p className="p-4 text-sm text-center text-gray-500">اطلاعیه جدیدی وجود ندارد.</p>}</div>}
                <button onClick={() => handleTabClick('profile')} className="flex items-center gap-2 text-sm font-semibold p-2.5 rounded-xl border border-transparent hover:border-gray-200 dark:hover:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors" title="پروفایل">
                  <UserCircleIcon /><span className="hidden sm:inline">{currentUser.firstName || currentUser.username}</span>
                </button>
                <button onClick={handleLogout} className="p-2.5 rounded-xl border border-transparent hover:border-red-200 dark:hover:border-red-900/50 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors text-red-500 hover:text-red-600" title="خروج" aria-label="خروج"><ArrowRightOnRectangleIcon /></button>
              </div>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-[minmax(220px,0.28fr)_minmax(0,1fr)] items-stretch gap-3 sm:gap-4">
              <div className="flex w-full min-w-0 items-center justify-center rounded-xl border px-2 py-2 sm:px-3 lg:px-2" style={{ borderColor: 'var(--header-border-color)', backgroundColor: 'var(--color-surface)' }}>
                <Clock />
              </div>
              <div className="w-full min-w-0">
                <MarketIndex isOnline={isOnline} />
              </div>
            </div>
          </div>
        </header>}
        <nav className="app-nav min-w-0 -mx-3 sm:-mx-4 lg:-mx-6 mb-4 sm:mb-6" aria-label="ناوبری اصلی">
          <div className="hidden md:flex app-nav-scroll w-full max-w-full min-w-0 flex-nowrap items-center overflow-x-auto overflow-y-hidden overscroll-x-contain whitespace-nowrap border-b border-gray-200 dark:border-gray-700 [scrollbar-width:thin] [-webkit-overflow-scrolling:touch]">
            <TabButton tab="dashboard" label="داشبورد" icon={<Squares2X2Icon />} alertType="none" activeTab={activeTab} onTabClick={handleTabClick} />
            <TabButton tab="analysis" label="تحلیل سهام" icon={<MagnifyingGlassIcon />} alertType="none" locked={isExpired && isSubscriptionRestrictedTab('analysis')} activeTab={activeTab} onTabClick={handleTabClick} />
            <TabButton tab="marketIndices" label="شاخص‌های بازار" icon={<ChartBarIcon />} alertType="none" activeTab={activeTab} onTabClick={handleTabClick} />
            <TabButton tab="hiddenRadar" label="رادار فرصت‌های پنهان" icon={<PresentationChartLineIcon />} alertType="none" activeTab={activeTab} onTabClick={handleTabClick} />
            <TabButton tab="optionsMarket" label="بازار آپشن" icon={<ScaleIcon />} alertType="none" locked={isExpired && isSubscriptionRestrictedTab('optionsMarket')} activeTab={activeTab} onTabClick={handleTabClick} />
            <TabButton tab="commodity" label="کامودیتی" icon={<BuildingLibraryIcon />} alertType="none" activeTab={activeTab} onTabClick={handleTabClick} />
            <TabButton tab="roniaAssistant" label="دستیار رونیا" icon={<SparklesIcon />} alertType="none" activeTab={activeTab} onTabClick={handleTabClick} />
            <TabButton tab="scalping" label="نوسان‌گیری" icon={<BoltIcon />} alertType={scalpingAlert ? 'cyan' : 'none'} locked={isExpired && isSubscriptionRestrictedTab('scalping')} activeTab={activeTab} onTabClick={handleTabClick} />
            <TabButton tab="portfolio" label="سبد سهام" icon={<BriefcaseIcon />} alertType={portfolioAlert === 'buy' ? 'green' : portfolioAlert === 'sell' ? 'red' : 'none'} activeTab={activeTab} onTabClick={handleTabClick} />
            <TabButton tab="traderJournal" label="دفترچه معاملات" icon={<ClipboardDocumentListIcon />} alertType="none" activeTab={activeTab} onTabClick={handleTabClick} />
            <TabButton tab="codalIntelligence" label="مرکز رویداد کدال" icon={<CalendarDaysIcon />} alertType="none" activeTab={activeTab} onTabClick={handleTabClick} />
            <TabButton tab="comparison" label="مقایسه" icon={<ArrowsPointingOutIcon />} alertType="none" locked={isExpired && isSubscriptionRestrictedTab('comparison')} activeTab={activeTab} onTabClick={handleTabClick} />
            <TabButton tab="strategyLab" label="آزمایشگاه استراتژی" icon={<CpuChipIcon />} alertType="none" locked={isExpired && isSubscriptionRestrictedTab('strategyLab')} activeTab={activeTab} onTabClick={handleTabClick} />
            <TabButton tab="dailyFilters" label="فیلترهای روزانه" icon={<FunnelIcon />} alertType="none" locked={isExpired && isSubscriptionRestrictedTab('dailyFilters')} activeTab={activeTab} onTabClick={handleTabClick} />
            {currentUser.isAdmin && <><TabButton tab="users" label="پنل مدیریت" icon={<Cog6ToothIcon />} alertType="none" activeTab={activeTab} onTabClick={handleTabClick} /><TabButton tab="notifications" label="اطلاعیه‌ها" icon={<MegaphoneIcon />} alertType="none" activeTab={activeTab} onTabClick={handleTabClick} /></>}
            <TabButton tab="comprehensiveGuide" label="راهنمای جامع نرم‌افزار" icon={<ListBulletIcon />} alertType="none" activeTab={activeTab} onTabClick={handleTabClick} />
            <TabButton tab="profile" label="پروفایل" icon={<UserCircleIcon />} alertType="none" activeTab={activeTab} onTabClick={handleTabClick} /><TabButton tab="settings" label="تنظیمات" icon={<WrenchIcon />} alertType="none" activeTab={activeTab} onTabClick={handleTabClick} />
          </div>
          <div className="md:hidden px-3" dir="rtl">
            <button
              type="button"
              onClick={() => setIsMobileNavOpen(open => !open)}
              aria-expanded={isMobileNavOpen}
              aria-controls="mobile-main-tab-list"
              className="flex w-full items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm font-bold shadow-sm transition-colors"
              style={{ backgroundColor: 'var(--color-surface)', borderColor: 'var(--header-border-color)', color: 'var(--app-color)' }}
            >
              <span className="flex min-w-0 items-center gap-2">
                <span className="shrink-0 text-[var(--tab-active-color)]"><ChevronDownIcon className="h-4 w-4" /></span>
                <span className="truncate">{({
                  dashboard: 'داشبورد', analysis: 'تحلیل سهام', marketIndices: 'شاخص‌های بازار', hiddenRadar: 'رادار فرصت‌های پنهان',
                  optionsMarket: 'بازار آپشن', commodity: 'کامودیتی', roniaAssistant: 'دستیار رونیا', scalping: 'نوسان‌گیری',
                  portfolio: 'سبد سهام', traderJournal: 'دفترچه معاملات', codalIntelligence: 'مرکز رویداد کدال',
                  comparison: 'مقایسه', strategyLab: 'آزمایشگاه استراتژی', dailyFilters: 'فیلترهای روزانه',
                  users: 'پنل مدیریت', notifications: 'اطلاعیه‌ها', comprehensiveGuide: 'راهنمای جامع نرم‌افزار',
                  profile: 'پروفایل', settings: 'تنظیمات',
                } as Record<Tab, string>)[activeTab]}</span>
              </span>
              <ChevronDownIcon className={`h-5 w-5 shrink-0 transition-transform duration-200 ${isMobileNavOpen ? 'rotate-180' : ''}`} />
            </button>
            {isMobileNavOpen && (
              <div id="mobile-main-tab-list" className="mt-2 max-h-[60vh] overflow-y-auto overscroll-contain rounded-xl border p-2 shadow-lg" style={{ backgroundColor: 'var(--color-surface)', borderColor: 'var(--header-border-color)' }}>
                <TabButton tab="dashboard" label="داشبورد" icon={<Squares2X2Icon />} alertType="none" activeTab={activeTab} onTabClick={handleTabClick} mobile />
                <TabButton tab="analysis" label="تحلیل سهام" icon={<MagnifyingGlassIcon />} alertType="none" locked={isExpired && isSubscriptionRestrictedTab('analysis')} activeTab={activeTab} onTabClick={handleTabClick} mobile />
                <TabButton tab="marketIndices" label="شاخص‌های بازار" icon={<ChartBarIcon />} alertType="none" activeTab={activeTab} onTabClick={handleTabClick} mobile />
                <TabButton tab="hiddenRadar" label="رادار فرصت‌های پنهان" icon={<PresentationChartLineIcon />} alertType="none" activeTab={activeTab} onTabClick={handleTabClick} mobile />
                <TabButton tab="optionsMarket" label="بازار آپشن" icon={<ScaleIcon />} alertType="none" locked={isExpired && isSubscriptionRestrictedTab('optionsMarket')} activeTab={activeTab} onTabClick={handleTabClick} mobile />
                <TabButton tab="commodity" label="کامودیتی" icon={<BuildingLibraryIcon />} alertType="none" activeTab={activeTab} onTabClick={handleTabClick} mobile />
                <TabButton tab="roniaAssistant" label="دستیار رونیا" icon={<SparklesIcon />} alertType="none" activeTab={activeTab} onTabClick={handleTabClick} mobile />
                <TabButton tab="scalping" label="نوسان‌گیری" icon={<BoltIcon />} alertType={scalpingAlert ? 'cyan' : 'none'} locked={isExpired && isSubscriptionRestrictedTab('scalping')} activeTab={activeTab} onTabClick={handleTabClick} mobile />
                <TabButton tab="portfolio" label="سبد سهام" icon={<BriefcaseIcon />} alertType={portfolioAlert === 'buy' ? 'green' : portfolioAlert === 'sell' ? 'red' : 'none'} activeTab={activeTab} onTabClick={handleTabClick} mobile />
                <TabButton tab="traderJournal" label="دفترچه معاملات" icon={<ClipboardDocumentListIcon />} alertType="none" activeTab={activeTab} onTabClick={handleTabClick} mobile />
                <TabButton tab="codalIntelligence" label="مرکز رویداد کدال" icon={<CalendarDaysIcon />} alertType="none" activeTab={activeTab} onTabClick={handleTabClick} mobile />
                <TabButton tab="comparison" label="مقایسه" icon={<ArrowsPointingOutIcon />} alertType="none" locked={isExpired && isSubscriptionRestrictedTab('comparison')} activeTab={activeTab} onTabClick={handleTabClick} mobile />
                <TabButton tab="strategyLab" label="آزمایشگاه استراتژی" icon={<CpuChipIcon />} alertType="none" locked={isExpired && isSubscriptionRestrictedTab('strategyLab')} activeTab={activeTab} onTabClick={handleTabClick} mobile />
                <TabButton tab="dailyFilters" label="فیلترهای روزانه" icon={<FunnelIcon />} alertType="none" locked={isExpired && isSubscriptionRestrictedTab('dailyFilters')} activeTab={activeTab} onTabClick={handleTabClick} mobile />
                {currentUser.isAdmin && <><TabButton tab="users" label="پنل مدیریت" icon={<Cog6ToothIcon />} alertType="none" activeTab={activeTab} onTabClick={handleTabClick} mobile /><TabButton tab="notifications" label="اطلاعیه‌ها" icon={<MegaphoneIcon />} alertType="none" activeTab={activeTab} onTabClick={handleTabClick} mobile /></>}
                <TabButton tab="comprehensiveGuide" label="راهنمای جامع نرم‌افزار" icon={<ListBulletIcon />} alertType="none" activeTab={activeTab} onTabClick={handleTabClick} mobile />
                <TabButton tab="profile" label="پروفایل" icon={<UserCircleIcon />} alertType="none" activeTab={activeTab} onTabClick={handleTabClick} mobile />
                <TabButton tab="settings" label="تنظیمات" icon={<WrenchIcon />} alertType="none" activeTab={activeTab} onTabClick={handleTabClick} mobile />
              </div>
            )}
          </div>
        </nav>
        <RequestActivityIndicator />
        <main className="app-main flex-grow" data-page={activeTab}><LazyErrorBoundary><Suspense fallback={<LoadingSpinner />}>{renderContent()}</Suspense></LazyErrorBoundary></main>
      </div>
      {viewingNotification && <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4" onClick={handleCloseNotificationModal}><div className="bg-white dark:bg-gray-800 rounded-lg shadow-xl w-full max-w-lg" onClick={e => e.stopPropagation()}><div className="p-4 border-b border-gray-200 dark:border-gray-700 flex justify-between items-center"><h3 className="font-semibold text-gray-800 dark:text-white">جزئیات اطلاعیه</h3><button onClick={handleCloseNotificationModal} className="p-1 rounded-full hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors"><XMarkIcon className="h-5 w-5 text-gray-600 dark:text-gray-300" /></button></div><div className="p-6"><p className="text-sm text-gray-500 dark:text-gray-400 mb-4 text-right">{new Date(viewingNotification.timestamp).toLocaleString('fa-IR', { timeZone: 'Asia/Tehran' })}</p><p className="text-gray-700 dark:text-gray-300 leading-relaxed whitespace-pre-wrap text-right">{viewingNotification.message}</p>{viewingNotification.read && <div className="mt-6 flex justify-end"><button type="button" onClick={() => void handleDeleteNotification(viewingNotification.id)} className="px-4 py-2 rounded-lg bg-red-600 text-white hover:bg-red-700 transition-colors">حذف اطلاعیه</button></div>}{viewingNotification.attachment && <div className="mt-6 pt-4 border-t border-gray-200 dark:border-gray-700 text-right"><p className="text-sm font-semibold mb-2">پیوست:</p><a href={viewingNotification.attachment.data} download={viewingNotification.attachment.name} className="flex items-center gap-2 p-3 rounded-lg bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors text-cyan-600 dark:text-cyan-400 flex-row-reverse"><PaperclipIcon className="h-5 w-5" /><span className="text-sm underline">{viewingNotification.attachment.name}</span></a></div>}</div></div></div>}
      </>
    </LazyErrorBoundary>
  );
};

export default App;
