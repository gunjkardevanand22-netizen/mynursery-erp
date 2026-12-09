import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  LayoutDashboard,
  Boxes,
  ShoppingBag,
  Sprout,
  Users,
  ReceiptIndianRupee,
  Tractor,
  FileText,
  CalendarClock,
  ListTodo,
  BarChart3,
  Settings,
  Bell,
  Globe,
  Menu,
  X,
  ChevronDown,
  ChevronRight,
  PanelLeftClose,
  PanelLeftOpen,
  LogOut,
  Plus,
} from 'lucide-react';
import { apiFetch, setAuthToken } from './lib/api.ts';
import { tr, type Lang, type TranslationKey } from './i18n/translations.ts';
import { LoginScreen, type AuthUser } from './components/LoginScreen.tsx';
import { SuperAdminDashboard } from './components/SuperAdminDashboard.tsx';
import {
  LicenseActivationScreen,
  type LicenseStatusResponse,
} from './components/LicenseActivationScreen.tsx';
import { DashboardPage } from './components/DashboardPage.tsx';
import { StockAndProductsPage } from './components/StockAndProductsPage.tsx';
import { PurchaseAndSuppliersPage } from './components/PurchaseAndSuppliersPage.tsx';
import { ProductionPage } from './components/ProductionPage.tsx';
import { LabourAndExpensesPage } from './components/LabourAndExpensesPage.tsx';
import { AttendancePayrollPage } from './components/AttendancePayrollPage.tsx';
import { SeedPacketsManagementPage } from './components/SeedPacketsManagementPage.tsx';
import { SalesBillingAndFarmersPage } from './components/SalesBillingAndFarmersPage.tsx';
import { BookingsPage } from './components/BookingsPage.tsx';
import { TasksPage } from './components/TasksPage.tsx';
import { HarvestRemindersPage } from './components/HarvestRemindersPage.tsx';
import { ReportsAndSettingsPage } from './components/ReportsAndSettingsPage.tsx';
import {
  OfflineBanner,
  PWAInstallButton,
  ToastContainer,
  type ToastMessage,
} from './components/PWAComponents.tsx';

type SectionId =
  | 'dashboard'
  | 'stock'
  | 'purchase'
  | 'production'
  | 'labour'
  | 'expenses'
  | 'farmers'
  | 'sales'
  | 'harvest'
  | 'tasks'
  | 'reports'
  | 'notifications'
  | 'settings';

interface NavGroupConfig {
  id: SectionId;
  labelKey: TranslationKey;
  icon: React.FC<{ className?: string }>;
  defaultSub: string;
  children?: Array<{ sub: string; labelKey: TranslationKey }>;
}

const NAV_GROUPS: NavGroupConfig[] = [
  {
    id: 'dashboard',
    labelKey: 'navDashboard',
    icon: LayoutDashboard,
    defaultSub: 'overview',
  },
  {
    id: 'stock',
    labelKey: 'navStock',
    icon: Boxes,
    defaultSub: 'all_stock',
    children: [
      { sub: 'all_stock', labelKey: 'navAllStock' },
      { sub: 'plants', labelKey: 'navPlants' },
      { sub: 'seeds', labelKey: 'navSeeds' },
      { sub: 'seed_packets', labelKey: 'navSeedPackets' },
      { sub: 'growing_materials', labelKey: 'navGrowingMaterials' },
      { sub: 'fertilizers', labelKey: 'navFertilizersChemicals' },
      { sub: 'trays', labelKey: 'navTraysContainers' },
      { sub: 'other_materials', labelKey: 'navOtherMaterials' },
      { sub: 'transactions', labelKey: 'navStockTransactions' },
      { sub: 'adjustments', labelKey: 'navStockAdjustment' },
      { sub: 'low_stock', labelKey: 'navLowStock' },
      { sub: 'expiring_stock', labelKey: 'navExpiringStock' },
      { sub: 'products', labelKey: 'navProductMaster' },
      { sub: 'units', labelKey: 'navUnits' },
    ],
  },
  {
    id: 'purchase',
    labelKey: 'navPurchase',
    icon: ShoppingBag,
    defaultSub: 'plant_purchase',
    children: [
      { sub: 'plant_purchase', labelKey: 'navPlantPurchase' },
      { sub: 'new_purchase', labelKey: 'navNewPurchase' },
      { sub: 'purchase_history', labelKey: 'navPurchaseHistory' },
      { sub: 'purchase_returns', labelKey: 'navPurchaseReturns' },
      { sub: 'suppliers', labelKey: 'navSuppliers' },
    ],
  },
  {
    id: 'production',
    labelKey: 'navProduction',
    icon: Sprout,
    defaultSub: 'batches',
    children: [
      { sub: 'sowing', labelKey: 'navSowing' },
      { sub: 'batches', labelKey: 'navProductionBatches' },
      { sub: 'ready_plants', labelKey: 'navReadyPlants' },
    ],
  },
  {
    id: 'labour',
    labelKey: 'navLabour',
    icon: Users,
    defaultSub: 'labour_list',
    children: [
      { sub: 'labour_list', labelKey: 'navLabourList' },
      { sub: 'labour_entry', labelKey: 'navDailyLabour' },
      { sub: 'labour_payments', labelKey: 'navLabourPayments' },
      { sub: 'attendance', labelKey: 'navAttendance' },
    ],
  },
  {
    id: 'expenses',
    labelKey: 'navExpenses',
    icon: ReceiptIndianRupee,
    defaultSub: 'new_expense',
    children: [
      { sub: 'new_expense', labelKey: 'navNewExpense' },
      { sub: 'expense_categories', labelKey: 'navExpenseCategories' },
      { sub: 'expense_history', labelKey: 'navExpenseHistory' },
    ],
  },
  {
    id: 'farmers',
    labelKey: 'navFarmers',
    icon: Tractor,
    defaultSub: 'farmers',
    children: [
      { sub: 'farmers', labelKey: 'navFarmerRecords' },
      { sub: 'farmer_ledger', labelKey: 'navFarmerLedger' },
    ],
  },
  {
    id: 'sales',
    labelKey: 'navSalesBilling',
    icon: FileText,
    defaultSub: 'new_invoice',
    children: [
      { sub: 'new_invoice', labelKey: 'navNewInvoice' },
      { sub: 'bookings', labelKey: 'navAdvanceBookings' },
      { sub: 'all_invoices', labelKey: 'navAllInvoices' },
      { sub: 'payments', labelKey: 'navPayments' },
      { sub: 'outstanding', labelKey: 'navOutstanding' },
      { sub: 'sales_returns', labelKey: 'navSalesReturns' },
    ],
  },
  {
    id: 'harvest',
    labelKey: 'navHarvest',
    icon: CalendarClock,
    defaultSub: 'today',
    children: [
      { sub: 'today', labelKey: 'navTodayReminders' },
      { sub: 'upcoming', labelKey: 'navUpcomingHarvest' },
      { sub: 'overdue', labelKey: 'navOverdueFollowups' },
      { sub: 'completed', labelKey: 'navCompletedFollowups' },
      { sub: 'follow_up_history', labelKey: 'navFollowupHistory' },
    ],
  },
  {
    id: 'tasks',
    labelKey: 'navTasks',
    icon: ListTodo,
    defaultSub: 'my',
  },
  {
    id: 'reports',
    labelKey: 'navReports',
    icon: BarChart3,
    defaultSub: 'pnl',
  },
  {
    id: 'notifications',
    labelKey: 'navNotifications',
    icon: Bell,
    defaultSub: 'all',
  },
  {
    id: 'settings',
    labelKey: 'navSettings',
    icon: Settings,
    defaultSub: 'profile',
  },
];

export default function App() {
  const [authStatusLoading, setAuthStatusLoading] = useState(true);
  const [licenseStatus, setLicenseStatus] = useState<LicenseStatusResponse | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);

  const [lang, setLang] = useState<Lang>('en');
  const [nurseryName, setNurseryName] = useState('My Nursery');
  const [section, setSection] = useState<SectionId>('dashboard');
  const [subView, setSubView] = useState<string>('overview');

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [expandedGroup, setExpandedGroup] = useState<SectionId | null>('stock');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [unreadCount, setUnreadCount] = useState(0);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const toastSeq = useRef(1);

  const notify = useCallback((type: 'success' | 'error', text: string) => {
    const id = toastSeq.current++;
    setToasts((prev) => [...prev, { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const fetchAuthStatus = useCallback(async () => {
    setAuthStatusLoading(true);
    try {
      const lic = await apiFetch<LicenseStatusResponse>('/api/license/status').catch(() => null);
      if (lic) {
        setLicenseStatus(lic);
        if (lic.required && !lic.valid) {
          return;
        }
      }
    } catch {
      // ignore initial offline error
    } finally {
      setAuthStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAuthStatus();
  }, [fetchAuthStatus]);

  const loadHeaderContext = useCallback(async () => {
    if (!user) return;
    try {
      if (user.role === 'super_admin') return;
      const [sRes, nRes] = await Promise.all([
        apiFetch<{ settings: { nursery_name?: string; default_language?: Lang } }>('/api/settings'),
        apiFetch<{ unreadCount: number }>('/api/notifications'),
      ]);
      if (sRes.settings?.nursery_name) {
        setNurseryName(sRes.settings.nursery_name);
      }
      setUnreadCount(Number(nRes.unreadCount ?? 0));
    } catch {
      // handled silently
    }
  }, [user]);

  useEffect(() => {
    loadHeaderContext();
  }, [loadHeaderContext, section]);

  const handleAuthenticated = (authedUser?: AuthUser | null) => {
    if (!authedUser) return;
    setUser(authedUser);
    if (authedUser.nurseryName) setNurseryName(authedUser.nurseryName);
    if (authedUser?.language === 'mr' || authedUser?.language === 'en') {
      setLang(authedUser.language);
    }
  };

  const handleSignOut = () => {
    setAuthToken(null);
    setUser(null);
    setSection('dashboard');
    setSubView('overview');
    setMobileMenuOpen(false);
  };

  const navigateTo = useCallback((nextSection: string, nextSub?: string) => {
    const validGroup = NAV_GROUPS.find((g) => g.id === nextSection);
    if (!validGroup) return;
    setSection(validGroup.id);
    setSubView(nextSub || validGroup.defaultSub);
    if (validGroup.children) {
      setExpandedGroup(validGroup.id);
    }
    setMobileMenuOpen(false);
  }, []);

  if (authStatusLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-600">
        {tr('loading', lang)}
      </div>
    );
  }

  if (licenseStatus && licenseStatus.required && !licenseStatus.valid) {
    return (
      <>
        <OfflineBanner lang={lang} />
        <LicenseActivationScreen
          status={licenseStatus}
          lang={lang}
          onChangeLang={setLang}
          onActivated={(nextStatus) => {
            setLicenseStatus(nextStatus);
            if (nextStatus.valid) {
              fetchAuthStatus();
            }
          }}
        />
      </>
    );
  }

  if (!user) {
    return (
      <>
        <OfflineBanner lang={lang} />
        <LoginScreen
          lang={lang}
          onChangeLang={setLang}
          onAuthenticated={handleAuthenticated}
        />
      </>
    );
  }

  if (user.role === 'super_admin') {
    return (
      <SuperAdminDashboard
        user={user}
        lang={lang}
        onChangeLang={setLang}
        onSignOut={handleSignOut}
      />
    );
  }

  const activeGroup = NAV_GROUPS.find((g) => g.id === section) ?? NAV_GROUPS[0];

  const renderNavItems = (isMobileDrawer: boolean) => (
    <nav className="flex-1 overflow-y-auto py-3 px-2 space-y-1">
      {NAV_GROUPS.map((group) => {
        const Icon = group.icon;
        const isActive = section === group.id;
        const children = group.children?.filter((child) =>
          user?.role === 'nursery_admin'
          || group.id !== 'labour'
          || !['labour_entry', 'labour_payments'].includes(child.sub)
        );
        const hasChildren = Boolean(children?.length);
        const isExpanded = expandedGroup === group.id;

        return (
          <div key={group.id}>
            <button
              type="button"
              onClick={() => {
                if (hasChildren && !sidebarCollapsed) {
                  setExpandedGroup(isExpanded && isActive ? null : group.id);
                  if (!isActive) {
                    navigateTo(group.id, group.defaultSub);
                  }
                } else {
                  navigateTo(group.id, group.defaultSub);
                }
              }}
              className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-lg text-xs font-medium transition-colors min-h-[40px] ${
                isActive
                  ? 'bg-green-700 text-white'
                  : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
              }`}
              title={tr(group.labelKey, lang)}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon className="w-4 h-4 shrink-0" />
                {(!sidebarCollapsed || isMobileDrawer) && (
                  <span className="truncate">{tr(group.labelKey, lang)}</span>
                )}
              </span>

              {(!sidebarCollapsed || isMobileDrawer) && (
                <span className="flex items-center gap-1.5 shrink-0">
                  {group.id === 'notifications' && unreadCount > 0 && (
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold ${
                        isActive ? 'bg-white text-green-800' : 'bg-red-600 text-white'
                      }`}
                    >
                      {unreadCount}
                    </span>
                  )}
                  {hasChildren &&
                    (isExpanded ? (
                      <ChevronDown className="w-3.5 h-3.5 opacity-80" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 opacity-80" />
                    ))}
                </span>
              )}
            </button>

            {hasChildren && isExpanded && (!sidebarCollapsed || isMobileDrawer) && (
              <div className="mt-1 ml-4 pl-3 border-l border-slate-200 space-y-0.5">
                {children!.map((child) => {
                  const subActive = isActive && subView === child.sub;
                  return (
                    <button
                      key={child.sub}
                      type="button"
                      onClick={() => navigateTo(group.id, child.sub)}
                      className={`w-full text-left px-2.5 py-1.5 rounded-md text-xs transition-colors min-h-[34px] ${
                        subActive
                          ? 'bg-green-50 text-green-800 font-semibold'
                          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                    >
                      {tr(child.labelKey, lang)}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {/* Desktop Left Sidebar */}
      <aside
        className={`no-print hidden md:flex flex-col bg-white border-r border-slate-200 sticky top-0 h-screen shrink-0 transition-all duration-200 ${
          sidebarCollapsed ? 'w-16' : 'w-64'
        }`}
      >
        <div className="h-14 px-3 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
          {!sidebarCollapsed && (
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-green-700 text-white flex items-center justify-center shrink-0">
                <Sprout className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-900 truncate">{nurseryName}</div>
                <div className="text-[11px] text-slate-500 truncate">{tr('appSubtitle', lang)}</div>
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 shrink-0 mx-auto"
            aria-label="Toggle Sidebar"
          >
            {sidebarCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
          </button>
        </div>

        {renderNavItems(false)}

        <div className="p-2 border-t border-slate-200 shrink-0">
          <button
            type="button"
            onClick={handleSignOut}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-slate-600 hover:bg-red-50 hover:text-red-700 transition-colors min-h-[38px]"
            title={tr('logout', lang)}
          >
            <LogOut className="w-4 h-4 shrink-0" />
            {!sidebarCollapsed && (
              <span className="truncate">
                {tr('logout', lang)} ({user.name})
              </span>
            )}
          </button>
        </div>
      </aside>

      {/* Mobile Navigation Slide-over Drawer */}
      {mobileMenuOpen && (
        <div className="no-print fixed inset-0 z-50 md:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/50"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] bg-white h-full flex flex-col shadow-xl z-10">
            <div className="h-14 px-4 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-green-700 text-white flex items-center justify-center shrink-0">
                  <Sprout className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-900 truncate">{nurseryName}</div>
                  <div className="text-[11px] text-slate-500 truncate">{user.name}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {renderNavItems(true)}
            <div className="p-3 border-t border-slate-200">
              <button
                type="button"
                onClick={handleSignOut}
                className="w-full flex items-center justify-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs font-semibold text-red-700 min-h-[42px]"
              >
                <LogOut className="w-4 h-4" />
                <span>{tr('logout', lang)}</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col min-h-screen">
        <OfflineBanner lang={lang} />

        {/* Sticky Top Header */}
        <header className="no-print sticky top-0 z-30 h-14 bg-white border-b border-slate-200 px-3 sm:px-5 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="md:hidden p-2 rounded-lg text-slate-700 hover:bg-slate-100 min-w-[40px] min-h-[40px] flex items-center justify-center"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <div className="text-sm font-bold text-slate-900 truncate">
                {tr(activeGroup.labelKey, lang)}
              </div>
              <div className="hidden sm:block text-[11px] text-slate-500 truncate">
                {nurseryName} · {user.name}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => navigateTo('sales', 'new_invoice')}
              className="hidden sm:inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-3 py-2 text-xs font-semibold text-white hover:bg-green-800 min-h-[38px]"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{tr('navNewInvoice', lang)}</span>
            </button>

            <button
              type="button"
              onClick={() => setLang((prev) => (prev === 'en' ? 'mr' : 'en'))}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[38px]"
              title={lang === 'en' ? 'Switch to Marathi' : 'Switch to English'}
            >
              <Globe className="w-3.5 h-3.5 text-green-700" />
              <span>{lang === 'en' ? 'मराठी' : 'English'}</span>
            </button>

            <button
              type="button"
              onClick={() => navigateTo('notifications', 'all')}
              className="relative p-2 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 min-w-[38px] min-h-[38px] flex items-center justify-center"
              title={tr('navNotifications', lang)}
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-mono font-bold flex items-center justify-center">
                  {unreadCount > 99 ? '99+' : unreadCount}
                </span>
              )}
            </button>

            <div className="hidden sm:block">
              <PWAInstallButton lang={lang} compact />
            </div>
          </div>
        </header>

        {/* Active Page Body */}
        <main className="flex-1 p-3 sm:p-5 lg:p-6 pb-20 md:pb-8 max-w-[1440px] w-full mx-auto">
          {section === 'dashboard' && <DashboardPage lang={lang} onNavigate={navigateTo} />}

          {section === 'stock' && subView === 'seed_packets' && (
            <SeedPacketsManagementPage user={user} lang={lang} notify={notify} />
          )}

          {section === 'stock' && subView !== 'seed_packets' && (
            <StockAndProductsPage
              lang={lang}
              subView={subView}
              onSubViewChange={setSubView}
              notify={notify}
            />
          )}

          {section === 'purchase' && (
            <PurchaseAndSuppliersPage
              lang={lang}
              subView={subView}
              onSubViewChange={setSubView}
              notify={notify}
            />
          )}

          {section === 'production' && (
            <ProductionPage
              lang={lang}
              subView={subView}
              onSubViewChange={setSubView}
              notify={notify}
            />
          )}

          {section === 'labour' && subView !== 'attendance' && (
            <LabourAndExpensesPage
              mode="labour"
              lang={lang}
              isAdmin={user.role === 'nursery_admin'}
              subView={subView}
              onSubViewChange={setSubView}
              notify={notify}
            />
          )}

          {section === 'labour' && subView === 'attendance' && (
            <AttendancePayrollPage user={user} lang={lang} notify={notify} />
          )}

          {section === 'expenses' && (
            <LabourAndExpensesPage
              mode="expenses"
              lang={lang}
              isAdmin={user.role === 'nursery_admin'}
              subView={subView}
              onSubViewChange={setSubView}
              notify={notify}
            />
          )}

          {section === 'sales' && subView === 'bookings' && (
            <BookingsPage
              lang={lang}
              onOpenInvoices={() => setSubView('all_invoices')}
              notify={notify}
            />
          )}

          {(section === 'sales' || section === 'farmers') && !(section === 'sales' && subView === 'bookings') && (
            <SalesBillingAndFarmersPage
              mode={section === 'farmers' ? 'farmers' : 'sales'}
              lang={lang}
              subView={subView}
              onSubViewChange={setSubView}
              notify={notify}
            />
          )}

          {section === 'harvest' && (
            <HarvestRemindersPage
              lang={lang}
              subView={subView}
              onSubViewChange={setSubView}
              notify={notify}
            />
          )}

          {section === 'tasks' && <TasksPage user={user} lang={lang} notify={notify} />}

          {(section === 'reports' || section === 'notifications' || section === 'settings') && (
            <ReportsAndSettingsPage
              mode={section}
              role={user.role}
              lang={lang}
              onChangeLang={setLang}
              subView={subView}
              onSubViewChange={setSubView}
              notify={notify}
            />
          )}
        </main>

        {/* Compact Mobile Bottom Navigation Bar */}
        <nav className="no-print md:hidden fixed bottom-0 inset-x-0 z-30 h-14 bg-white border-t border-slate-200 grid grid-cols-5">
          <button
            type="button"
            onClick={() => navigateTo('dashboard', 'overview')}
            className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
              section === 'dashboard' ? 'text-green-700 font-semibold' : 'text-slate-600'
            }`}
          >
            <LayoutDashboard className="w-4 h-4" />
            <span className="truncate max-w-[68px]">{lang === 'mr' ? 'डॅशबोर्ड' : 'Home'}</span>
          </button>
          <button
            type="button"
            onClick={() => navigateTo('stock', 'all_stock')}
            className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
              section === 'stock' ? 'text-green-700 font-semibold' : 'text-slate-600'
            }`}
          >
            <Boxes className="w-4 h-4" />
            <span className="truncate max-w-[68px]">{lang === 'mr' ? 'साठा' : 'Stock'}</span>
          </button>
          <button
            type="button"
            onClick={() => navigateTo('sales', 'new_invoice')}
            className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
              section === 'sales' ? 'text-green-700 font-semibold' : 'text-slate-600'
            }`}
          >
            <FileText className="w-4 h-4" />
            <span className="truncate max-w-[68px]">{lang === 'mr' ? 'बिलिंग' : 'Bill'}</span>
          </button>
          <button
            type="button"
            onClick={() => navigateTo('harvest', 'today')}
            className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
              section === 'harvest' ? 'text-green-700 font-semibold' : 'text-slate-600'
            }`}
          >
            <CalendarClock className="w-4 h-4" />
            <span className="truncate max-w-[68px]">{lang === 'mr' ? 'काढणी' : 'Harvest'}</span>
          </button>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className="flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-slate-600"
          >
            <Menu className="w-4 h-4" />
            <span className="truncate max-w-[68px]">{lang === 'mr' ? 'मेनू' : 'Menu'}</span>
          </button>
        </nav>
      </div>

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
