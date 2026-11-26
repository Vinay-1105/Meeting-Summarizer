import React from 'react';
import { Mic, Cpu, Zap, PlusCircle, BarChart3, ListChecks, LayoutDashboard } from 'lucide-react';

export default function Navbar({
  onReset,
  activeView = 'workspace',
  onNavigateView,
  pendingActionItemsCount = 0,
}) {
  const navItems = [
    { id: 'workspace', label: 'Workspace', icon: LayoutDashboard },
    { id: 'analytics', label: 'Analytics', icon: BarChart3 },
    { id: 'action_items', label: 'All Action Items', icon: ListChecks, badge: pendingActionItemsCount },
  ];

  return (
    <header className="sticky top-0 z-30 border-b border-obsidian-700/80 bg-obsidian-950/85 backdrop-blur-md">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2.5 sm:py-0 sm:h-16 flex flex-wrap items-center justify-between gap-2">
        {/* Brand */}
        <button
          type="button"
          onClick={onReset}
          aria-label="Meeting Assistant — Return to upload view"
          className="flex items-center space-x-3 cursor-pointer group select-none text-left focus:outline-none focus:ring-2 focus:ring-indigo-500/60 rounded-xl p-1 -ml-1"
        >
          <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-gradient-to-tr from-indigo-600 via-violet-600 to-coral-500 p-0.5 shadow-lg shadow-indigo-500/25 group-hover:scale-105 transition-transform duration-200">
            <div className="w-full h-full bg-obsidian-950 rounded-[10px] flex items-center justify-center">
              <Mic className="w-4 h-4 sm:w-5 sm:h-5 text-indigo-400 group-hover:text-coral-400 transition-colors" />
            </div>
          </div>
          <div>
            <div className="flex items-center space-x-2">
              <span className="font-bold text-base sm:text-lg text-white tracking-tight">Meeting Assistant</span>
            </div>
            <p className="text-[11px] text-slate-400 hidden lg:block">Turn conversations into clear decisions & next steps</p>
          </div>
        </button>

        {/* Primary View Switcher */}
        {onNavigateView && (
          <nav aria-label="Primary sections" className="order-3 sm:order-2 w-full sm:w-auto flex items-center space-x-1 p-1 rounded-2xl bg-obsidian-900/90 border border-obsidian-700">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => onNavigateView(item.id)}
                  className={`flex-1 sm:flex-initial px-3 py-1.5 rounded-xl text-xs font-medium flex items-center justify-center space-x-1.5 transition-all ${
                    isActive
                      ? 'bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-sm shadow-indigo-500/25'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-obsidian-800/70'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 flex-shrink-0" />
                  <span className="whitespace-nowrap">{item.label}</span>
                  {typeof item.badge === 'number' && item.badge > 0 && (
                    <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                      isActive
                        ? 'bg-white/20 text-white'
                        : 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/30'
                    }`}>
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        )}

        {/* Tech Badges & Actions */}
        <div className="order-2 sm:order-3 flex items-center space-x-2 text-xs">
          <div className="hidden xl:flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg bg-obsidian-850 border border-obsidian-700 text-indigo-300">
            <Cpu className="w-3.5 h-3.5 text-indigo-400" />
            <span>Whisper Turbo</span>
          </div>

          <div className="hidden xl:flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg bg-obsidian-850 border border-obsidian-700 text-amber-300">
            <Zap className="w-3.5 h-3.5 text-amber-400" />
            <span>GPT-OSS 120B</span>
          </div>

          <button
            type="button"
            onClick={onReset}
            className="px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-indigo-600/20 to-violet-600/20 hover:from-indigo-600/30 hover:to-violet-600/30 text-indigo-200 border border-indigo-500/35 text-xs font-medium transition-all flex items-center space-x-1.5 shadow-sm hover:shadow-indigo-500/20 active:scale-95"
          >
            <PlusCircle className="w-3.5 h-3.5 text-coral-400" />
            <span>New Meeting</span>
          </button>
        </div>
      </div>
    </header>
  );
}
