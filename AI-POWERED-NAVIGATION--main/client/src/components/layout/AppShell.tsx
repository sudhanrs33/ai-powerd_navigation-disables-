import React, { useEffect, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Bell,
  BookOpen,
  Camera,
  Contrast,
  Download,
  History,
  LayoutDashboard,
  LogOut,
  MapPin,
  Menu,
  MessageSquare,
  MessageSquareWarning,
  Moon,
  Navigation,
  Route,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sun,
  Type,
  Volume2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { clsx } from 'clsx';
import { useAuth } from '../../contexts/AuthContext';
import { useAssistant } from '../../contexts/AssistantContext';
import {
  useAccessibility,
  useAccessibilityConfig,
  useNotificationEngine,
} from '../../contexts/AccessibilityContext';
import { useNetwork } from '../../contexts/NetworkContext';
import { speakText } from '../../lib/speech';
import { AiAssistantWidget } from '../assistant/AiAssistantWidget';
import { NaviGuideLogo } from '../brand/NaviGuideLogo';
import { Badge, Button } from '../ui/Primitives';

interface NavItem {
  to: string;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
  adminOnly?: boolean;
}

const BASE_NAV_ITEMS: NavItem[] = [
  { to: '/dashboard', label: 'Dashboard', shortLabel: 'Home', icon: LayoutDashboard },
  { to: '/routes', label: 'Route Planner', shortLabel: 'Routes', icon: Route },
  { to: '/navigate', label: 'Live Navigation', shortLabel: 'Navigate', icon: Navigation },
  { to: '/vision', label: 'AI Vision Assistant', shortLabel: 'Vision', icon: Camera },
  { to: '/facilities', label: 'Nearby Facilities', shortLabel: 'Places', icon: MapPin },
  { to: '/sign-language', label: 'Sign Language Guide', shortLabel: 'Signs', icon: BookOpen },
  { to: '/emergency', label: 'Emergency SOS', shortLabel: 'SOS', icon: ShieldAlert },
  { to: '/reports', label: 'Community Reports', shortLabel: 'Reports', icon: MessageSquareWarning },
  { to: '/history', label: 'Navigation History', shortLabel: 'History', icon: History },
  { to: '/settings', label: 'Profile & Settings', shortLabel: 'Settings', icon: Settings },
  { to: '/admin', label: 'Admin Dashboard', shortLabel: 'Admin', icon: ShieldCheck, adminOnly: true },
];

const QUICK_COMM_GLOBAL = [
  'I need help.',
  'Please guide me.',
  'I cannot speak. Please communicate using text.',
  'I need medical assistance.',
];

export function AppShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  const { user, logout, updatePreferences } = useAuth();
  const { preferences, resolvedExperience, setPreferencesLocal, announce } =
    useAccessibility();
  const config = useAccessibilityConfig();
  const { notify, activeVisualAlert, alertHistory, acknowledgeAlert, clearAlertHistory } =
    useNotificationEngine();
  const { isOnline, pendingReportsCount, canInstallPwa, promptInstallPwa } =
    useNetwork();
  const {
    highlightedNavRoute,
    highlightedSection,
    stopWakeListener,
    nextWalkthroughSection,
    stopWalkthrough,
  } = useAssistant();
  const navigate = useNavigate();
  const location = useLocation();

  const [showAlertsPanel, setShowAlertsPanel] = useState(false);
  const [showGlobalCommCard, setShowGlobalCommCard] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [globalCommText, setGlobalCommText] = useState(QUICK_COMM_GLOBAL[0]);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (config.isBlind && config.spokenAlerts === 'enabled') {
      announce(`${title}. ${subtitle ?? ''}`, { speak: false });
    }
  }, [location.pathname, title, subtitle, config.isBlind, config.spokenAlerts, announce]);

  async function toggleQuickPreference(patch: Partial<typeof preferences>) {
    if (user) {
      try {
        await updatePreferences(patch);
      } catch (err) {
        notify({
          title: 'Could Not Save Setting',
          message:
            err instanceof Error
              ? `${err.message} Previous configuration preserved.`
              : 'Unable to update preference on server.',
          priority: 'MEDIUM',
          category: 'SYSTEM',
        });
      }
      return;
    }
    setPreferencesLocal(patch);
  }

  const showSignLanguageNav =
    config.isDeaf || Boolean(preferences.hearingPreferences?.usesSignLanguage);
  const showVisionNav =
    config.isBlind ||
    config.cameraAssistance === 'enabled' ||
    Boolean(preferences.visionPreferences?.autoObstacleWarnings);

  const orderedItems = [...BASE_NAV_ITEMS]
    .filter((item) => {
      if (item.adminOnly && user?.role !== 'ADMIN') return false;
      if (item.to === '/sign-language' && !showSignLanguageNav) return false;
      if (item.to === '/vision' && !showVisionNav) return false;
      return true;
    })
    .map((item) => {
      if (item.to === '/dashboard') {
        if (resolvedExperience === 'BLIND') {
          return { ...item, label: 'Audio Home', shortLabel: 'Audio' };
        }
        if (resolvedExperience === 'DEAF') {
          return { ...item, label: 'Visual Hub', shortLabel: 'Visual' };
        }
        if (resolvedExperience === 'NON_SPEAKING') {
          return { ...item, label: 'Comm Board', shortLabel: 'Speak' };
        }
      }
      if (item.to === '/vision' && config.isBlind) {
        return { ...item, label: 'AI Camera Alerts', shortLabel: 'Camera' };
      }
      return item;
    })
    .sort((a, b) => {
      const idxA = config.navOrder.indexOf(a.to);
      const idxB = config.navOrder.indexOf(b.to);
      return (idxA === -1 ? 99 : idxA) - (idxB === -1 ? 99 : idxB);
    });

  const mobileItems = orderedItems.slice(0, 5);

  const modeTone =
    resolvedExperience === 'BLIND'
      ? 'blue'
      : resolvedExperience === 'DEAF'
        ? 'orange'
        : resolvedExperience === 'NON_SPEAKING'
          ? 'teal'
          : resolvedExperience === 'COMBINED'
            ? 'purple'
            : 'slate';

  const renderNavLinks = () => (
    <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1" aria-label="Sidebar Links">
      {orderedItems.map((item) => {
        const Icon = item.icon;
        return (
          <NavLink
            key={item.to}
            to={item.to}
            data-nav-route={item.to}
            className={({ isActive }) =>
              clsx(
                'flex items-center gap-3 rounded-xl px-4 text-sm font-semibold transition-all duration-150',
                config.isBlind ? 'py-3.5 min-h-[50px] text-base' : 'py-2.5 min-h-[44px]',
                isActive
                  ? 'bg-[#1D4ED8] text-white'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white',
                highlightedNavRoute === item.to && 'navi-highlight-ring'
              )
            }
          >
            <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span>{item.label}</span>
          </NavLink>
        );
      })}
    </nav>
  );

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[var(--bg-page)] text-[var(--text-primary)] page-mesh-tint">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      {/* Desktop Sidebar */}
      <aside
        className="hidden lg:flex lg:w-72 lg:flex-col lg:fixed lg:inset-y-0 bg-[#0F172A] text-white border-r border-slate-800"
        aria-label="Primary Navigation"
      >
        <div className="px-5 py-5 border-b border-white/10">
          <Link to="/" className="inline-block">
            <NaviGuideLogo
              size="sm"
              showWordmark
              wordmarkTone="light"
              subtitle={`${config.interfaceMode} mode`}
            />
          </Link>
        </div>

        {renderNavLinks()}

        <div className="p-4 border-t border-white/10 space-y-3 bg-[#0C1531]/80">
          {user ? (
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-white">{user.fullName}</p>
                <p className="truncate text-xs text-slate-300">{user.email}</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  stopWakeListener();
                  logout();
                  navigate('/');
                }}
                aria-label="Sign out"
                title="Sign out"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-300 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
              >
                <LogOut className="h-5 w-5" />
              </button>
            </div>
          ) : (
            <Button
              variant="primary"
              className="w-full"
              onClick={() => navigate('/auth', { state: { from: location.pathname } })}
            >
              Sign In / Register
            </Button>
          )}
        </div>
      </aside>

      {/* Mobile Slide-Out Drawer */}
      {mobileMenuOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 flex"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile Navigation Drawer"
        >
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] bg-[#101B3D] text-white flex flex-col h-full shadow-2xl">
            <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
              <NaviGuideLogo size="sm" showWordmark wordmarkTone="light" />
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-slate-300 hover:bg-white/10 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {renderNavLinks()}
            <div className="p-4 border-t border-white/10">
              {user ? (
                <Button
                  variant="outline"
                  className="w-full !bg-white/10 !text-white !border-white/20"
                  onClick={() => {
                    stopWakeListener();
                    logout();
                    navigate('/');
                  }}
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  Sign Out ({user.fullName.split(' ')[0]})
                </Button>
              ) : (
                <Button
                  variant="primary"
                  className="w-full"
                  onClick={() => navigate('/auth', { state: { from: location.pathname } })}
                >
                  Sign In / Register
                </Button>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-72 flex flex-col min-w-0 pb-24 lg:pb-10">
        <header className="sticky top-0 z-30 border-b border-[var(--border-subtle)] glass-surface px-4 sm:px-6 py-3.5">
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Open navigation menu"
                className="lg:hidden min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-[var(--border-subtle)] surface-card cursor-pointer"
              >
                <Menu className="h-5 w-5" aria-hidden="true" />
              </button>
              <Link
                to="/"
                className="lg:hidden shrink-0"
                aria-label="NAVIGUIDE AI Home"
              >
                <NaviGuideLogo size="xs" animated={false} />
              </Link>
              <div className="min-w-0">
                <h1 className="text-lg sm:text-xl font-extrabold leading-tight truncate">
                  {title}
                </h1>
                {subtitle && (
                  <p className="text-xs sm:text-sm text-[var(--text-secondary)] truncate">
                    {subtitle}
                  </p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Link to="/settings" title="Edit accessibility profile and preferences">
                <Badge tone={modeTone}>
                  {resolvedExperience.replace(/_/g, ' ')} MODE
                </Badge>
              </Link>
              <Badge tone={isOnline ? 'teal' : 'amber'}>
                {isOnline ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
                <span className="hidden sm:inline">{isOnline ? 'Online' : 'Offline Mode'}</span>
              </Badge>

              {pendingReportsCount > 0 && (
                <Badge tone="amber">{pendingReportsCount} queued</Badge>
              )}

              {canInstallPwa && (
                <Button size="sm" variant="outline" onClick={promptInstallPwa}>
                  <Download className="h-4 w-4" />
                  <span className="hidden sm:inline">Install App</span>
                </Button>
              )}

              {config.isBlind && (
                <Button
                  size="sm"
                  variant="primary"
                  aria-label="Read current page title and active profile aloud"
                  onClick={() =>
                    announce(`${title}. ${subtitle ?? ''} ${config.summaryLabel}.`, {
                      speak: true,
                      interrupt: true,
                    })
                  }
                >
                  <Volume2 className="h-4 w-4" aria-hidden="true" />
                  <span className="hidden sm:inline">Read Page</span>
                </Button>
              )}

              {config.isNonSpeaking && (
                <Button
                  size="sm"
                  variant="accent"
                  aria-label="Open quick communication card"
                  onClick={() => setShowGlobalCommCard(true)}
                >
                  <MessageSquare className="h-4 w-4" aria-hidden="true" />
                  <span className="hidden sm:inline">Quick Speak</span>
                </Button>
              )}

              <button
                type="button"
                onClick={() => setShowAlertsPanel((v) => !v)}
                aria-label={`Notification history (${alertHistory.length} alerts)`}
                aria-expanded={showAlertsPanel}
                title="Alert History"
                className={clsx(
                  'min-h-[42px] px-3 inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] cursor-pointer text-xs font-bold transition-colors',
                  activeVisualAlert
                    ? 'bg-[#FF9B54] text-slate-950 border-amber-600'
                    : 'surface-card hover:border-[#3867FF]/50'
                )}
              >
                <Bell className="h-4 w-4" aria-hidden="true" />
                <span>{alertHistory.length}</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  void toggleQuickPreference({ highContrast: !preferences.highContrast })
                }
                aria-pressed={preferences.highContrast}
                aria-label="Toggle high contrast mode"
                title="High Contrast"
                className={clsx(
                  'min-h-[42px] min-w-[42px] inline-flex items-center justify-center rounded-xl border border-[var(--border-subtle)] cursor-pointer transition-colors',
                  preferences.highContrast
                    ? 'bg-[#1D4ED8] text-white'
                    : 'surface-card hover:border-[#1D4ED8]/50'
                )}
              >
                <Contrast className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => {
                  const nextLarge = !preferences.largeText;
                  void toggleQuickPreference({
                    largeText: nextLarge,
                    textSize: nextLarge ? 'large' : 'normal',
                  });
                }}
                aria-pressed={preferences.largeText}
                aria-label="Toggle large text mode"
                title="Large Text"
                className={clsx(
                  'min-h-[42px] min-w-[42px] inline-flex items-center justify-center rounded-xl border border-[var(--border-subtle)] cursor-pointer transition-colors',
                  preferences.largeText
                    ? 'bg-[#1D4ED8] text-white'
                    : 'surface-card hover:border-[#1D4ED8]/50'
                )}
              >
                <Type className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() =>
                  void toggleQuickPreference({
                    theme: preferences.theme === 'dark' ? 'light' : 'dark',
                  })
                }
                aria-label="Toggle dark or light theme"
                title="Theme"
                className="min-h-[42px] min-w-[42px] inline-flex items-center justify-center rounded-xl border border-[var(--border-subtle)] surface-card hover:border-[#3867FF]/50 cursor-pointer transition-colors"
              >
                {preferences.theme === 'dark' ? (
                  <Sun className="h-4 w-4 text-[#FF9B54]" />
                ) : (
                  <Moon className="h-4 w-4 text-[#3867FF]" />
                )}
              </button>
            </div>
          </div>
        </header>

        {/* Global Centralized Dynamic Notification Banner */}
        {activeVisualAlert && (config.visualAlerts !== 'disabled' || config.isBlind) && (
          <div className="px-4 sm:px-6 pt-4 max-w-7xl w-full mx-auto page-enter">
            <div
              role="alert"
              aria-live={activeVisualAlert.priority === 'CRITICAL' ? 'assertive' : 'polite'}
              className={clsx(
                'rounded-2xl border-2 p-4 flex flex-wrap items-center justify-between gap-3 shadow-lg',
                config.isDeaf && preferences.alertSettings?.flashBanner !== false && 'alert-flash-ring',
                activeVisualAlert.priority === 'CRITICAL' || activeVisualAlert.severity === 'HIGH'
                  ? 'border-red-700 bg-red-600 text-white'
                  : activeVisualAlert.severity === 'MEDIUM'
                    ? 'border-amber-600 bg-amber-500 text-slate-950'
                    : 'border-blue-700 bg-[#1D4ED8] text-white'
              )}
            >
              <div className="flex items-start gap-3">
                <AlertTriangle className="h-6 w-6 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-extrabold uppercase tracking-wider px-2 py-0.5 rounded bg-black/20">
                      {activeVisualAlert.priority} &bull; {activeVisualAlert.category}
                    </span>
                    <span className="text-xs opacity-90">
                      Channels: {activeVisualAlert.channels.join(', ')}
                    </span>
                  </div>
                  <p className="text-lg font-extrabold mt-1">{activeVisualAlert.title}</p>
                  <p className="text-sm opacity-95">{activeVisualAlert.message}</p>
                </div>
              </div>
              <Button
                size="sm"
                variant="outline"
                className="!bg-white !text-slate-900 !border-white font-bold"
                onClick={() => acknowledgeAlert(activeVisualAlert.id)}
              >
                Acknowledge &amp; Dismiss
              </Button>
            </div>
          </div>
        )}

        {/* Alert History Drawer */}
        {showAlertsPanel && (
          <div className="px-4 sm:px-6 pt-4 max-w-7xl w-full mx-auto page-enter">
            <section
              aria-label="Notification Alert History"
              className="surface-card rounded-2xl p-4 space-y-3 border-2 border-[#3867FF]/40"
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold">
                    Dynamic Notification History ({alertHistory.length})
                  </h2>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Adapted for {config.summaryLabel}
                  </p>
                </div>
                <div className="flex gap-2">
                  {alertHistory.length > 0 && (
                    <Button size="sm" variant="outline" onClick={clearAlertHistory}>
                      Clear All
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setShowAlertsPanel(false)}
                    aria-label="Close alert history"
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              </div>
              {alertHistory.length === 0 ? (
                <p className="text-sm text-[var(--text-secondary)]">
                  No notifications recorded in this session yet.
                </p>
              ) : (
                <ul className="space-y-2 max-h-60 overflow-y-auto">
                  {alertHistory.map((item) => (
                    <li
                      key={item.id}
                      className="elevated-card rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div>
                        <span className="font-bold">
                          [{item.priority}] {item.title}
                        </span>{' '}
                        &mdash; {item.message}
                        <p className="text-[var(--text-secondary)] mt-0.5">
                          {new Date(item.createdAt).toLocaleTimeString()} &bull; Channels:{' '}
                          {item.channels.join(', ')}
                        </p>
                      </div>
                      {!item.acknowledged && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => acknowledgeAlert(item.id)}
                        >
                          Acknowledge
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}

        <main
          id="main-content"
          key={location.pathname}
          data-navi-section="main-workspace"
          className="flex-1 px-4 sm:px-6 py-6 max-w-7xl w-full mx-auto page-enter"
        >
          {highlightedSection && (
            <div
              role="region"
              aria-label="NAVI Page Walkthrough"
              className="mb-4 rounded-2xl border-2 border-[#3867FF] bg-[#3867FF]/10 p-4 flex flex-wrap items-center justify-between gap-3 navi-section-active"
            >
              <div>
                <p className="text-xs font-extrabold uppercase tracking-wider text-[#3867FF]">
                  NAVI Page Guide &bull; Section {highlightedSection.index + 1} of {highlightedSection.total}
                </p>
                <p className="text-sm font-bold text-[var(--text-primary)]">{highlightedSection.title}</p>
                <p className="text-xs text-[var(--text-secondary)]">{highlightedSection.summary}</p>
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="outline" onClick={() => nextWalkthroughSection()}>
                  {highlightedSection.index + 1 >= highlightedSection.total ? 'Finish Guide' : 'Next / Skip'}
                </Button>
                <Button size="sm" variant="ghost" onClick={stopWalkthrough}>
                  Stop Guide
                </Button>
              </div>
            </div>
          )}
          {children}
        </main>
      </div>

      {/* Global Non-Speaking Quick Communication Card Modal */}
      {showGlobalCommCard && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Quick Communication Card"
          className="fixed inset-0 z-50 hero-mesh-bg text-white p-6 flex flex-col items-center justify-center gap-5 page-enter"
        >
          <div className="w-full max-w-2xl space-y-4 text-center">
            <p className="text-xs font-extrabold uppercase tracking-widest text-[#5EEAD4]">
              NAVIGUIDE AI &bull; QUICK COMMUNICATION CARD
            </p>
            <textarea
              rows={3}
              value={globalCommText}
              onChange={(e) => setGlobalCommText(e.target.value)}
              aria-label="Communication message"
              className="w-full rounded-2xl border-2 border-[#12BFA5]/60 bg-[#0B1431]/90 p-4 text-2xl font-bold text-white text-center focus:outline-none focus:border-[#25C9E8]"
            />
            <div className="flex flex-wrap justify-center gap-2">
              {QUICK_COMM_GLOBAL.map((phrase) => (
                <button
                  key={phrase}
                  type="button"
                  onClick={() => setGlobalCommText(phrase)}
                  className="rounded-xl border border-white/20 bg-white/10 px-3.5 py-2 text-xs font-semibold hover:bg-white/20 cursor-pointer"
                >
                  {phrase}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap justify-center gap-3 pt-2">
              <Button
                size="lg"
                variant="primary"
                onClick={() =>
                  speakText(globalCommText, {
                    volume: preferences.alertVolume,
                    lang: preferences.preferredLanguage,
                    rate: preferences.communicationPreferences?.speechRate ?? 0.98,
                  })
                }
              >
                <Volume2 className="h-5 w-5" aria-hidden="true" />
                Speak Aloud
              </Button>
              <Button
                size="lg"
                variant="outline"
                className="!bg-white/10 !text-white !border-white/30"
                onClick={() => setShowGlobalCommCard(false)}
              >
                <X className="h-5 w-5" aria-hidden="true" />
                Close
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Floating Gemini-Powered AI Assistant */}
      <AiAssistantWidget />

      {/* Mobile Bottom Navigation */}
      <nav
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 border-t border-[var(--border-subtle)] glass-surface"
        aria-label="Mobile Navigation"
      >
        <div className="grid grid-cols-5">
          {mobileItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                data-nav-route={item.to}
                className={({ isActive }) =>
                  clsx(
                    'flex flex-col items-center justify-center py-2 text-[11px] font-bold min-h-[58px] transition-colors',
                    isActive
                      ? 'text-[#3867FF]'
                      : 'text-[var(--text-secondary)]',
                    highlightedNavRoute === item.to && 'navi-highlight-ring'
                  )
                }
              >
                <Icon className="h-5 w-5 mb-0.5" aria-hidden="true" />
                <span className="truncate max-w-full px-1">{item.shortLabel}</span>
              </NavLink>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
