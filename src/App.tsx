import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  Briefcase,
  Building2,
  ChefHat,
  Clock,
  Flame,
  Globe,
  Layers,
  LayoutDashboard,
  Lock,
  Moon,
  Network,
  RefreshCw,
  Settings,
  ShoppingBag,
  Sun,
  Truck,
  Users,
  UtensilsCrossed,
} from 'lucide-react';
import {
  api,
  canAccessPage,
  clearAuthToken,
  getAuthToken,
  getDefaultPageForRole,
  getServerBaseUrl,
  setAuthToken,
} from './api';
import { DICT, pickName, type Lang } from './i18n';
import { SetupWizardView } from './views/SetupWizardView';
import { PinLockView } from './views/PinLockView';

// Lazy-loaded route chunks for fast initial startup & instant mobile QR Menu loading
const DashboardView = lazy(() => import('./views/DashboardView').then((m) => ({ default: m.DashboardView })));
const PosView = lazy(() => import('./views/PosView').then((m) => ({ default: m.PosView })));
const KitchenView = lazy(() => import('./views/KitchenView').then((m) => ({ default: m.KitchenView })));
const MenuCatalogView = lazy(() => import('./views/MenuCatalogView').then((m) => ({ default: m.MenuCatalogView })));
const CustomersView = lazy(() => import('./views/CustomersView').then((m) => ({ default: m.CustomersView })));
const CustomerDisplayView = lazy(() => import('./views/CustomerDisplayView').then((m) => ({ default: m.CustomerDisplayView })));
const PickupQueueView = lazy(() => import('./views/PickupQueueView').then((m) => ({ default: m.PickupQueueView })));
const QrMenuOrderView = lazy(() => import('./views/QrMenuOrderView').then((m) => ({ default: m.QrMenuOrderView })));
const OperationsHubView = lazy(() => import('./views/OperationsHubView').then((m) => ({ default: m.OperationsHubView })));
const BranchesView = lazy(() => import('./views/BranchesView').then((m) => ({ default: m.BranchesView })));
const ReportsView = lazy(() => import('./views/ReportsView').then((m) => ({ default: m.ReportsView })));
const AccountingView = lazy(() => import('./views/AccountingView').then((m) => ({ default: m.AccountingView })));
const InventoryView = lazy(() => import('./views/InventoryView').then((m) => ({ default: m.InventoryView })));
const PurchasesView = lazy(() => import('./views/PurchasesView').then((m) => ({ default: m.PurchasesView })));
const ShiftsView = lazy(() => import('./views/ShiftsView').then((m) => ({ default: m.ShiftsView })));
const SettingsView = lazy(() => import('./views/SettingsView').then((m) => ({ default: m.SettingsView })));

type PageId =
  | 'dashboard'
  | 'pos'
  | 'kds'
  | 'catalog'
  | 'tables'
  | 'customers'
  | 'operations'
  | 'branches'
  | 'reports'
  | 'accounting'
  | 'inventory'
  | 'purchases'
  | 'shifts'
  | 'settings';

const THEME_STORAGE_KEY = 'mahmoud_theme';

function LazyFallback({ label }: { label?: string }) {
  return (
    <div style={{ padding: 36, textAlign: 'center', color: 'var(--text-secondary)', fontWeight: 600 }}>
      {label || 'جاري التحميل...'}
    </div>
  );
}

export function App() {
  const urlParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const displayMode = urlParams?.get('display');
  const qrTableCode = urlParams?.get('qr');
  const qrTablePin = urlParams?.get('k') || '';

  if (displayMode === 'customer') {
    return (
      <Suspense fallback={<LazyFallback />}>
        <CustomerDisplayView />
      </Suspense>
    );
  }
  if (displayMode === 'queue') {
    return (
      <Suspense fallback={<LazyFallback />}>
        <PickupQueueView />
      </Suspense>
    );
  }
  if (displayMode === 'waiter' || qrTableCode) {
    return (
      <Suspense fallback={<LazyFallback />}>
        <QrMenuOrderView
          initialTableCode={qrTableCode || ''}
          initialQrPin={qrTablePin}
          isWaiterMode={displayMode === 'waiter'}
        />
      </Suspense>
    );
  }

  const [lang, setLang] = useState<Lang>('ar');
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      return localStorage.getItem(THEME_STORAGE_KEY) === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });
  const [activePage, setActivePage] = useState<PageId>('dashboard');
  const [settings, setSettings] = useState<any>(null);
  const [users, setUsers] = useState<any[]>([]);
  const [currentUser, setCurrentUser] = useState<any>(null);
  const [openShift, setOpenShift] = useState<any>(null);
  const [kdsActiveCount, setKdsActiveCount] = useState<number>(0);
  const [refreshTick, setRefreshTick] = useState(0);
  const [toast, setToast] = useState<{ msg: string; isError: boolean } | null>(null);

  // OOBE Setup Wizard & Startup PIN Lock (always locked on fresh app launch once setup is done!)
  const [bootLoading, setBootLoading] = useState(true);
  const [setupCompleted, setSetupCompleted] = useState(true);
  const [locked, setLocked] = useState(true);
  const authenticatedThisSession = useRef(false);

  const remoteServerUrl = getServerBaseUrl();
  const t = DICT[lang];

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [lang]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore storage error
    }
  }, [theme]);

  useEffect(() => {
    const onExpired = () => {
      authenticatedThisSession.current = false;
      setLocked(true);
    };
    window.addEventListener('mahmoud-auth-expired', onExpired);
    return () => window.removeEventListener('mahmoud-auth-expired', onExpired);
  }, []);

  const loadBootstrap = async () => {
    try {
      const setupRes = await api('/api/setup/status');
      const completed = Boolean(setupRes.setup_completed);
      const requirePin = setupRes.settings?.require_pin_on_startup !== 0;

      setSettings(setupRes.settings);
      setSetupCompleted(completed);
      setUsers(setupRes.users || []);

      if (!completed) {
        setBootLoading(false);
        return;
      }

      // Ensure we have a valid Bearer session token before loading protected routes
      let hasValidToken = Boolean(getAuthToken());
      if (hasValidToken) {
        try {
          const me = await api('/api/auth/me');
          if (me?.user) {
            setCurrentUser(me.user);
            if (!requirePin) {
              authenticatedThisSession.current = true;
            }
          }
        } catch {
          clearAuthToken();
          hasValidToken = false;
        }
      }

      if (!hasValidToken && !requirePin) {
        try {
          const autoRes = await api('/api/auth/auto-login', { method: 'POST' });
          if (autoRes?.token) {
            setAuthToken(autoRes.token);
            setCurrentUser(autoRes);
            authenticatedThisSession.current = true;
            hasValidToken = true;
          }
        } catch {
          // Fallback to PIN screen if remote LAN client
        }
      }

      // Enforce PIN lock on every fresh app startup when setup is completed & requirePin is ON
      if (requirePin && !authenticatedThisSession.current) {
        setLocked(true);
        setBootLoading(false);
        return;
      }

      if (!hasValidToken) {
        setLocked(true);
        setBootLoading(false);
        return;
      }

      setLocked(false);
      const [u, sh, kdsRes] = await Promise.all([
        api('/api/users').catch(() => setupRes.users || []),
        api('/api/shifts/current').catch(() => null),
        api('/api/kds/orders?include_served=0').catch(() => []),
      ]);
      setUsers(u || []);
      setCurrentUser((prev: any) => prev || u?.[0] || null);
      setOpenShift(sh);
      setKdsActiveCount(Array.isArray(kdsRes) ? kdsRes.length : 0);
    } catch (e: any) {
      showToast(e.message, true);
    } finally {
      setBootLoading(false);
    }
  };

  useEffect(() => {
    loadBootstrap();
  }, [refreshTick]);

  const showToast = (msg: string, isError = false) => {
    setToast({ msg, isError });
    setTimeout(() => setToast(null), 3600);
  };

  const handleLockAndLogout = async () => {
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    clearAuthToken();
    authenticatedThisSession.current = false;
    setLocked(true);
  };

  if (bootLoading) {
    return (
      <div className="wizard-screen">
        <div style={{ textAlign: 'center', fontWeight: 700, color: 'var(--text-secondary)' }}>
          <img
            src="./logo.png"
            alt="Mahmoud restaurant"
            style={{ width: 64, height: 64, borderRadius: 16, margin: '0 auto 10px', display: 'block' }}
          />
          {lang === 'ar' ? 'جاري تشغيل Mahmoud restaurant...' : 'Starting Mahmoud restaurant...'}
        </div>
      </div>
    );
  }

  // First-Run Phone-Style Setup Wizard (OOBE)
  if (!setupCompleted) {
    return (
      <SetupWizardView
        lang={lang}
        onChangeLang={setLang}
        initialSettings={settings}
        onCompleted={async (result) => {
          if (result?.token) setAuthToken(result.token);
          authenticatedThisSession.current = true;
          setSettings(result.settings);
          setUsers(result.users || []);
          setCurrentUser(result.adminUser || result.users?.[0] || null);
          setSetupCompleted(true);
          setLocked(false);
          setActivePage('dashboard');
          await loadBootstrap();
          showToast(
            lang === 'ar'
              ? `أهلاً بك في ${result.settings.restaurant_name_ar}! تم تفعيل النظام بنجاح.`
              : `Welcome to ${result.settings.restaurant_name_en}! System is ready.`,
          );
        }}
      />
    );
  }

  // PIN Passcode Lock / Login Screen (shown on every app reopen & manual lock)
  if (locked) {
    return (
      <PinLockView
        lang={lang}
        onChangeLang={setLang}
        settings={settings}
        users={users}
        onUnlocked={async (user) => {
          if (user?.token) setAuthToken(user.token);
          authenticatedThisSession.current = true;
          setCurrentUser(user);
          setLocked(false);
          if (user.role === 'chef') {
            setActivePage('kds');
          } else if (user.role === 'cashier' || user.role === 'waiter') {
            setActivePage('pos');
          } else if (!canAccessPage(user.role, activePage)) {
            setActivePage(getDefaultPageForRole(user.role) as PageId);
          }
          await loadBootstrap();
          showToast(
            lang === 'ar'
              ? `تم تسجيل الدخول: ${pickName(user, lang)} (${t[`role_${user.role}` as keyof typeof t] || user.role})`
              : `Signed in as ${pickName(user, lang)} (${t[`role_${user.role}` as keyof typeof t] || user.role})`,
          );
        }}
      />
    );
  }

  const currencySymbol = settings
    ? lang === 'ar'
      ? settings.currency_symbol_ar
      : settings.currency_symbol_en
    : 'SAR';

  const hideTablesNav = settings?.business_type === 'cloud_kitchen';

  const allNavItems: Array<{
    section: 'main' | 'finance' | 'system';
    id: PageId;
    label: string;
    icon: any;
    badgeCount?: number;
  }> = [
    { section: 'main', id: 'dashboard', label: t.dashboard, icon: LayoutDashboard },
    { section: 'main', id: 'pos', label: t.pos, icon: ShoppingBag },
    { section: 'main', id: 'kds', label: t.kds, icon: Flame, badgeCount: kdsActiveCount },
    { section: 'main', id: 'catalog', label: t.catalog, icon: Layers },
    ...(!hideTablesNav ? [{ section: 'main' as const, id: 'tables' as PageId, label: t.tables, icon: UtensilsCrossed }] : []),
    { section: 'main', id: 'customers', label: t.customers, icon: Users },
    {
      section: 'finance',
      id: 'operations',
      label: lang === 'ar' ? 'الموظفون والخزائن والتطبيقات' : 'HR, Treasury & Apps',
      icon: Briefcase,
    },
    {
      section: 'finance',
      id: 'branches',
      label: lang === 'ar' ? 'الفروع والمطبخ المركزي' : 'Branches & Central Kitchen',
      icon: Building2,
    },
    { section: 'finance', id: 'reports', label: t.reports, icon: BarChart3 },
    { section: 'finance', id: 'accounting', label: t.accounting, icon: BookOpen },
    { section: 'finance', id: 'inventory', label: t.inventory, icon: ChefHat },
    { section: 'finance', id: 'purchases', label: t.purchases, icon: Truck },
    { section: 'finance', id: 'shifts', label: t.shifts, icon: Clock },
    { section: 'system', id: 'settings', label: t.settings, icon: Settings },
  ];

  const navItems = allNavItems.filter((n) => canAccessPage(currentUser?.role, n.id));
  const mainNav = navItems.filter((n) => n.section === 'main');
  const financeNav = navItems.filter((n) => n.section === 'finance');
  const systemNav = navItems.filter((n) => n.section === 'system');

  const effectivePage: PageId = canAccessPage(currentUser?.role, activePage)
    ? activePage
    : (getDefaultPageForRole(currentUser?.role) as PageId);

  const pageTitles: Record<PageId, string> = {
    dashboard: t.dashboard,
    pos: t.pos,
    kds: t.kds,
    catalog: t.catalog,
    tables: t.tables,
    customers: t.customers,
    operations: lang === 'ar' ? 'الإدارة التشغيلية' : 'Operations Hub',
    branches: lang === 'ar' ? 'الفروع والمطبخ المركزي' : 'Branches',
    reports: t.reports,
    accounting: t.accounting,
    inventory: t.inventory,
    purchases: t.purchases,
    shifts: t.shifts,
    settings: t.settings,
  };

  const handleSafeNavigate = (target: string) => {
    if (canAccessPage(currentUser?.role, target)) {
      setActivePage(target as PageId);
    } else {
      showToast(
        lang === 'ar'
          ? 'ليس لديك صلاحية للوصول إلى هذا القسم بحسابك الحالي'
          : 'Your role does not have permission to open this section',
        true,
      );
    }
  };

  return (
    <div className="app-shell">
      {/* SIDEBAR */}
      <aside className="sidebar">
        <div className="sidebar-brand">
          <img
            src="./logo.png"
            alt={t.brandName}
            className="brand-logo-img"
            style={{ width: 42, height: 42 }}
          />
          <div className="brand-text">
            <div className="brand-title">
              {t.brandName}{' '}
              <span style={{ fontSize: 10.5, fontWeight: 700, opacity: 0.65 }} className="mono">
                v4.0.0
              </span>
            </div>
            <div className="brand-sub">{t.brandSub}</div>
          </div>
        </div>

        <nav className="sidebar-nav" aria-label="Main navigation">
          {mainNav.length > 0 && (
            <>
              <div className="nav-section-label">{t.navMain}</div>
              {mainNav.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    id={`nav-${item.id}`}
                    className={`nav-item ${effectivePage === item.id ? 'active' : ''}`}
                    onClick={() => setActivePage(item.id)}
                  >
                    <Icon size={18} />
                    <span className="nav-label" style={{ flex: 1, textAlign: 'start' }}>
                      {item.label}
                    </span>
                    {item.badgeCount && item.badgeCount > 0 ? (
                      <span className="nav-kds-badge num">{item.badgeCount}</span>
                    ) : null}
                  </button>
                );
              })}
            </>
          )}

          {financeNav.length > 0 && (
            <>
              <div className="nav-section-label">{t.navFinance}</div>
              {financeNav.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    id={`nav-${item.id}`}
                    className={`nav-item ${effectivePage === item.id ? 'active' : ''}`}
                    onClick={() => setActivePage(item.id)}
                  >
                    <Icon size={18} />
                    <span className="nav-label">{item.label}</span>
                  </button>
                );
              })}
            </>
          )}

          {systemNav.length > 0 && (
            <>
              <div className="nav-section-label">{t.navSystem}</div>
              {systemNav.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    id={`nav-${item.id}`}
                    className={`nav-item ${effectivePage === item.id ? 'active' : ''}`}
                    onClick={() => setActivePage(item.id)}
                  >
                    <Icon size={18} />
                    <span className="nav-label">{item.label}</span>
                  </button>
                );
              })}
            </>
          )}
        </nav>

        <div className="sidebar-footer">
          {currentUser && (
            <div className="user-pill">
              <div className="user-pill-info" style={{ flex: 1, minWidth: 0 }}>
                <div className="user-pill-name">{pickName(currentUser, lang)}</div>
                <div className="user-pill-role">
                  {t[`role_${currentUser.role}` as keyof typeof t] || currentUser.role}
                </div>
              </div>
              <button
                id="sidebar-lock-btn"
                className="btn btn-sm"
                style={{
                  background: 'rgba(255,255,255,0.1)',
                  borderColor: 'rgba(255,255,255,0.16)',
                  color: '#fff',
                  padding: '5px 8px',
                }}
                onClick={handleLockAndLogout}
                title={lang === 'ar' ? 'قفل / تبديل المستخدم بالرقم السري' : 'Lock / Switch User with PIN'}
              >
                <Lock size={13} />
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* MAIN AREA */}
      <main className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <h1 className="page-title">{pageTitles[effectivePage]}</h1>
            {settings && (
              <span className="badge badge-neutral">
                {lang === 'ar' ? settings.restaurant_name_ar : settings.restaurant_name_en} •{' '}
                {settings.currency_code} (
                {settings.tax_enabled === 0
                  ? lang === 'ar' ? 'بدون ضريبة' : 'Tax-Free'
                  : `${settings.tax_rate}%`}
                )
              </span>
            )}
            {remoteServerUrl && (
              <span className="badge badge-blue" title={remoteServerUrl}>
                <Network size={12} />
                {lang === 'ar' ? 'عميل متصل بالسيرفر' : 'LAN Client'}
              </span>
            )}
          </div>

          <div className="topbar-right">
            {canAccessPage(currentUser?.role, 'shifts') && (
              <button
                className={`shift-indicator ${openShift ? 'open' : 'closed'}`}
                onClick={() => setActivePage('shifts')}
              >
                <span className="shift-dot" />
                {openShift ? `${t.shiftOpen} (${openShift.shift_no})` : t.shiftClosed}
              </button>
            )}

            <button
              id="theme-toggle-btn"
              className="btn btn-sm"
              onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
              title={theme === 'dark' ? t.lightMode : t.darkMode}
            >
              {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
              {theme === 'dark' ? t.lightMode : t.darkMode}
            </button>

            <button
              id="lock-screen-btn"
              className="btn btn-sm"
              onClick={handleLockAndLogout}
            >
              <Lock size={14} />
              {lang === 'ar' ? 'قفل / تبديل' : 'Lock'}
            </button>

            <button
              id="lang-toggle-btn"
              className="btn btn-sm"
              onClick={() => setLang((prev) => (prev === 'ar' ? 'en' : 'ar'))}
            >
              <Globe size={14} />
              {t.switchLang}
            </button>

            <button
              id="refresh-btn"
              className="btn btn-sm"
              onClick={() => setRefreshTick((x) => x + 1)}
              title={t.refresh}
            >
              <RefreshCw size={14} />
            </button>
          </div>
        </header>

        <div className="content-scroll">
          <Suspense fallback={<LazyFallback label={lang === 'ar' ? 'جاري تحميل الشاشة...' : 'Loading...'} />}>
          {effectivePage === 'dashboard' && (
            <DashboardView
              key={`dash-${refreshTick}`}
              lang={lang}
              currencySymbol={currencySymbol}
              onNavigate={handleSafeNavigate}
            />
          )}
          {(effectivePage === 'pos' || effectivePage === 'tables') && (
            <PosView
              lang={lang}
              settings={settings}
              currentUser={currentUser}
              initialSubTab={effectivePage === 'tables' ? 'tables' : 'terminal'}
              onToast={showToast}
              onDataChanged={() => loadBootstrap()}
              onNavigateCatalog={
                canAccessPage(currentUser?.role, 'catalog')
                  ? () => setActivePage('catalog')
                  : undefined
              }
              onNavigateShifts={
                canAccessPage(currentUser?.role, 'shifts')
                  ? () => setActivePage('shifts')
                  : undefined
              }
            />
          )}
          {effectivePage === 'kds' && (
            <KitchenView
              lang={lang}
              settings={settings}
              onToast={showToast}
              onDataChanged={() => loadBootstrap()}
            />
          )}
          {effectivePage === 'catalog' && (
            <MenuCatalogView
              lang={lang}
              settings={settings}
              onToast={showToast}
              onDataChanged={() => loadBootstrap()}
            />
          )}
          {effectivePage === 'customers' && (
            <CustomersView
              lang={lang}
              settings={settings}
              currentUser={currentUser}
              onToast={showToast}
            />
          )}
          {effectivePage === 'operations' && (
            <OperationsHubView
              lang={lang}
              settings={settings}
              currentUser={currentUser}
              onToast={showToast}
              onDataChanged={() => loadBootstrap()}
            />
          )}
          {effectivePage === 'branches' && (
            <BranchesView
              lang={lang}
              settings={settings}
              onSettingsSaved={() => loadBootstrap()}
              onToast={showToast}
            />
          )}
          {effectivePage === 'reports' && (
            <ReportsView
              key={`rep-${refreshTick}`}
              lang={lang}
              settings={settings}
              onToast={showToast}
            />
          )}
          {effectivePage === 'accounting' && (
            <AccountingView
              lang={lang}
              settings={settings}
              onToast={showToast}
              onDataChanged={() => loadBootstrap()}
            />
          )}
          {effectivePage === 'inventory' && (
            <InventoryView
              lang={lang}
              settings={settings}
              onToast={showToast}
              onDataChanged={() => loadBootstrap()}
            />
          )}
          {effectivePage === 'purchases' && (
            <PurchasesView
              lang={lang}
              settings={settings}
              onToast={showToast}
              onDataChanged={() => loadBootstrap()}
            />
          )}
          {effectivePage === 'shifts' && (
            <ShiftsView
              lang={lang}
              settings={settings}
              currentUser={currentUser}
              onToast={showToast}
              onDataChanged={() => loadBootstrap()}
            />
          )}
          {effectivePage === 'settings' && (
            <SettingsView
              lang={lang}
              settings={settings}
              onSettingsUpdated={(s) => {
                setSettings(s);
                loadBootstrap();
              }}
              onRerunWizard={async () => {
                await api('/api/setup/reset-wizard', { method: 'POST' });
                setSetupCompleted(false);
              }}
              onDataCleaned={(wasFactoryReset) => {
                if (wasFactoryReset) {
                  setSetupCompleted(false);
                } else {
                  setRefreshTick((x) => x + 1);
                }
              }}
              onToast={showToast}
            />
          )}
          </Suspense>
        </div>
      </main>

      {toast && (
        <div className={`toast ${toast.isError ? 'error' : ''}`} role="status">
          {toast.msg}
        </div>
      )}
    </div>
  );
}

export default App;
