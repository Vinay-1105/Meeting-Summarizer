import React, { useEffect } from 'react';
import {
  Plus,
  BarChart3,
  ListChecks,
  LayoutDashboard,
  PanelLeftClose,
  PanelLeftOpen,
  History,
  Menu,
  X,
} from 'lucide-react';
import MeetwiseBrand, {
  MeetwiseMark,
  MEETWISE_NAME,
  MEETWISE_TAGLINE,
} from './MeetwiseBrand';
import ThemeSelector from './ThemeSelector';

export default function Navbar({
  onReset,
  activeView = 'workspace',
  onNavigateView,
  pendingActionItemsCount = 0,
  isCollapsed = false,
  onToggleCollapse,
  isMobileOpen = false,
  onOpenMobile,
  onCloseMobile,
  historyCount = 0,
  themeMode = 'system',
  effectiveTheme = 'dark',
  onChangeTheme,
  children,
}) {
  const navItems = [
    { id: 'workspace', label: 'Workspace', icon: LayoutDashboard },
    { id: 'analytics', label: 'Analytics', icon: BarChart3 },
    { id: 'action_items', label: 'All Action Items', icon: ListChecks, badge: pendingActionItemsCount },
  ];

  // Lock background page scroll and close on Escape while mobile drawer is open
  useEffect(() => {
    if (!isMobileOpen) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        onCloseMobile?.();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isMobileOpen, onCloseMobile]);

  const handleSelectNav = (viewId) => {
    onNavigateView?.(viewId);
    onCloseMobile?.();
  };

  const handleNewMeeting = () => {
    onReset?.();
    onCloseMobile?.();
  };

  return (
    <>
      {/* Mobile / Tablet Compact Header */}
      <header className="lg:hidden sticky top-0 z-30 border-b border-line bg-canvas">
        <div className="min-h-[3.25rem] px-3 sm:px-4 py-2 flex items-center justify-between gap-2">
          <div className="flex items-center space-x-2 min-w-0">
            {onOpenMobile && (
              <button
                type="button"
                onClick={onOpenMobile}
                aria-label="Open navigation and meeting history"
                aria-expanded={isMobileOpen}
                className="p-1.5 -ml-1 rounded-lg text-secondary hover:text-ink hover:bg-elevated border border-transparent hover:border-line transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 flex-shrink-0"
              >
                <Menu className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              onClick={handleNewMeeting}
              aria-label={`${MEETWISE_NAME} — Return to upload view`}
              title={`${MEETWISE_NAME} — ${MEETWISE_TAGLINE}`}
              className="flex items-center text-left min-w-0 rounded-lg py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
            >
              <MeetwiseBrand size="sm" showWordmark />
            </button>
          </div>

          <div className="flex items-center space-x-1.5 flex-shrink-0">
            {onOpenMobile && (
              <button
                type="button"
                onClick={onOpenMobile}
                aria-label="Open meeting history drawer"
                className="h-8 px-2.5 rounded-lg bg-surface hover:bg-elevated border border-line text-xs font-medium text-body hover:text-ink transition-colors duration-150 inline-flex items-center space-x-1"
              >
                <History className="w-3.5 h-3.5 text-secondary" />
                <span className="tabular-nums">{historyCount}</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleNewMeeting}
              className="h-8 px-2.5 sm:px-3 rounded-lg bg-accent hover:bg-accent-hover active:scale-[0.98] text-accent-contrast text-xs font-semibold transition-all duration-150 inline-flex items-center space-x-1"
            >
              <Plus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">New Meeting</span>
              <span className="sm:hidden">New</span>
            </button>
          </div>
        </div>

        {/* Compact mobile section switcher */}
        {onNavigateView && (
          <div className="px-3 sm:px-4 pb-2 flex items-center space-x-1 border-t border-line-subtle pt-1.5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectNav(item.id)}
                  className={`flex-1 min-w-0 px-2 py-1.5 rounded-lg text-xs font-medium flex items-center justify-center space-x-1.5 transition-colors duration-150 ${
                    isActive
                      ? 'bg-elevated text-ink border border-line'
                      : 'text-secondary hover:text-ink hover:bg-surface border border-transparent'
                  }`}
                >
                  <Icon className={`w-3.5 h-3.5 flex-shrink-0 ${isActive ? 'text-accent' : ''}`} />
                  <span className="truncate">{item.id === 'action_items' ? 'Tasks' : item.label}</span>
                  {typeof item.badge === 'number' && item.badge > 0 && (
                    <span className="text-[11px] font-medium text-accent tabular-nums flex-shrink-0">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </header>

      {/* Mobile Drawer Backdrop */}
      {isMobileOpen && (
        <div
          onClick={onCloseMobile}
          aria-hidden="true"
          className="fixed inset-0 z-40 bg-overlay/75 lg:hidden"
        />
      )}

      {/* Collapsible Desktop Sidebar + Mobile Slide-Over Drawer (no CSS transform so child modals stay viewport-fixed) */}
      <aside
        aria-label="Application navigation and meeting history"
        className={`${
          isMobileOpen
            ? 'fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] shadow-2xl'
            : 'hidden lg:flex'
        } ${
          isCollapsed ? 'lg:w-16' : 'lg:w-72'
        } lg:sticky lg:top-0 lg:h-screen flex-shrink-0 flex-col bg-sidebar border-r border-line transition-[width] duration-150`}
      >
        {/* Sidebar Brand & Collapse Control */}
        <div
          className={`px-3 border-b border-line-subtle flex items-center flex-shrink-0 ${
            isCollapsed
              ? 'h-14 justify-between lg:h-auto lg:py-3 lg:flex-col lg:gap-2'
              : 'h-[3.75rem] justify-between'
          }`}
        >
          <button
            type="button"
            onClick={handleNewMeeting}
            aria-label={`${MEETWISE_NAME} — Return to upload view`}
            title={`${MEETWISE_NAME} — ${MEETWISE_TAGLINE}`}
            className="flex items-center text-left rounded-lg py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 min-w-0"
          >
            {isCollapsed ? (
              <>
                <span className="lg:hidden">
                  <MeetwiseBrand size="md" showWordmark showTagline />
                </span>
                <span className="hidden lg:inline-flex">
                  <MeetwiseMark className="w-7 h-7" />
                </span>
              </>
            ) : (
              <MeetwiseBrand size="md" showWordmark showTagline />
            )}
          </button>

          {onToggleCollapse && (
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              title={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="hidden lg:inline-flex p-1.5 rounded-lg text-secondary hover:text-ink hover:bg-elevated transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 flex-shrink-0"
            >
              {isCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
            </button>
          )}

          {onCloseMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close navigation drawer"
              className="lg:hidden p-1.5 rounded-lg text-secondary hover:text-ink hover:bg-elevated transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* New Meeting Action */}
        <div className="px-3 pt-3 pb-2 flex-shrink-0">
          <button
            type="button"
            onClick={handleNewMeeting}
            aria-label="New Meeting"
            title="New Meeting (N)"
            className={`w-full rounded-lg bg-accent hover:bg-accent-hover active:scale-[0.99] text-accent-contrast text-xs font-semibold transition-all duration-150 inline-flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar ${
              isCollapsed ? 'lg:h-9 lg:px-0 py-2 px-3 space-x-1.5 lg:space-x-0' : 'h-9 px-3 space-x-1.5'
            }`}
          >
            <Plus className="w-4 h-4 flex-shrink-0" />
            <span className={isCollapsed ? 'lg:hidden' : ''}>New Meeting</span>
          </button>
        </div>

        {/* Primary View Switcher */}
        {onNavigateView && (
          <nav aria-label="Primary sections" className="px-2.5 py-1.5 space-y-0.5 flex-shrink-0">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeView === item.id;
              const collapsedTitle =
                item.badge && item.badge > 0
                  ? `${item.label} (${item.badge} pending)`
                  : item.label;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={isActive ? 'page' : undefined}
                  title={isCollapsed ? collapsedTitle : undefined}
                  onClick={() => handleSelectNav(item.id)}
                  className={`relative w-full h-9 rounded-lg text-xs font-medium flex items-center transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 ${
                    isCollapsed ? 'lg:justify-center lg:px-0 px-3' : 'justify-between px-3'
                  } ${
                    isActive
                      ? 'bg-elevated text-ink border border-line/80'
                      : 'text-secondary hover:text-ink hover:bg-elevated/50 border border-transparent'
                  }`}
                >
                  <span className={`flex items-center ${isCollapsed ? 'lg:space-x-0 space-x-2.5' : 'space-x-2.5'} min-w-0`}>
                    <Icon className={`w-4 h-4 flex-shrink-0 ${isActive ? 'text-accent' : ''}`} />
                    <span className={`truncate ${isCollapsed ? 'lg:hidden' : ''}`}>{item.label}</span>
                  </span>
                  {typeof item.badge === 'number' && item.badge > 0 && (
                    <>
                      <span
                        title={`${item.badge} pending action items`}
                        aria-label={`${item.badge} pending`}
                        className={`px-1.5 py-0.5 rounded text-[11px] font-medium tabular-nums ${
                          isCollapsed ? 'lg:hidden' : ''
                        } ${
                          isActive
                            ? 'bg-accent/15 text-accent'
                            : 'bg-elevated text-body border border-line-subtle'
                        }`}
                      >
                        {item.badge}
                      </span>
                      {isCollapsed && (
                        <span
                          aria-hidden="true"
                          className="hidden lg:block absolute top-1.5 right-2.5 w-1.5 h-1.5 rounded-full bg-accent"
                        />
                      )}
                    </>
                  )}
                </button>
              );
            })}

            {/* Collapsed rail quick-access to expand Meeting History */}
            {onToggleCollapse && isCollapsed && children && (
              <button
                type="button"
                onClick={onToggleCollapse}
                aria-label="Expand sidebar to view meeting history"
                title={`Meeting History${historyCount > 0 ? ` (${historyCount})` : ''}`}
                className="hidden lg:flex w-full h-9 items-center justify-center rounded-lg text-secondary hover:text-ink hover:bg-elevated/50 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
              >
                <History className="w-4 h-4" />
              </button>
            )}
          </nav>
        )}

        {/* Sidebar History Slot (single vertical scroll owner lives in MeetingHistory list) */}
        {children && (
          <div className={`mt-2 border-t border-line-subtle flex-1 min-h-0 flex flex-col overflow-hidden ${isCollapsed ? 'lg:hidden' : ''}`}>
            {children}
          </div>
        )}

        {/* Mobile Drawer Theme Selector */}
        {onChangeTheme && (
          <div className="lg:hidden px-3 py-2.5 border-t border-line-subtle bg-sidebar flex items-center justify-between gap-2 flex-shrink-0">
            <span className="text-[11px] font-medium text-secondary">Appearance</span>
            <ThemeSelector
              themeMode={themeMode}
              effectiveTheme={effectiveTheme}
              onChangeTheme={onChangeTheme}
            />
          </div>
        )}
      </aside>
    </>
  );
}
