import { CalendarPlus, Menu, X } from 'lucide-react';
import { useState } from 'react';

export type AppTab =
  | 'jadwal'
  | 'matriks'
  | 'ruang'
  | 'tabrakan'
  | 'krm'
  | 'sinkronisasi';

interface TopBarProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  onOpenExport: () => void;
}

const NAV_ITEMS: { id: AppTab; label: string }[] = [
  { id: 'jadwal', label: 'Jadwal' },
  { id: 'matriks', label: 'Matriks' },
  { id: 'ruang', label: 'Ruang & Lab' },
  { id: 'tabrakan', label: 'Tabrakan' },
  { id: 'krm', label: 'KRM Dosen' },
  { id: 'sinkronisasi', label: 'Sinkronisasi' },
];

export function TopBar({ activeTab, onSelectTab, onOpenExport }: TopBarProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-sm border-b border-slate-200">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Single text element wordmark */}
        <button
          type="button"
          onClick={() => onSelectTab('jadwal')}
          className="text-lg font-bold tracking-tight text-[#0B3B6E] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0B3B6E]/40 rounded-sm"
        >
          Jadwal FK Udinus
        </button>

        {/* Zone 2: 4 concise single-line text nav links */}
        <nav
          aria-label="Navigasi utama"
          className="hidden md:flex items-center gap-7 text-sm font-medium"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`relative py-5 whitespace-nowrap shrink-0 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0B3B6E]/40 rounded-sm ${
                  isActive
                    ? 'text-[#0B3B6E] font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {item.label}
                {isActive && (
                  <span className="absolute inset-x-0 bottom-0 h-0.5 bg-[#0B3B6E]" />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: 1 primary action */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenExport}
            className="hidden sm:inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#0B3B6E] hover:bg-[#082D54] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0B3B6E]/50 focus-visible:ring-offset-2"
          >
            <CalendarPlus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Ekspor Kalender</span>
          </button>

          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-label={mobileOpen ? 'Tutup menu' : 'Buka menu'}
            className="md:hidden inline-flex items-center justify-center w-10 h-10 rounded-md text-slate-700 hover:bg-slate-100 transition-colors"
          >
            {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Mobile navigation drawer */}
      {mobileOpen && (
        <div className="md:hidden border-t border-slate-200 bg-white px-4 py-3 space-y-1">
          {NAV_ITEMS.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectTab(item.id);
                  setMobileOpen(false);
                }}
                className={`w-full text-left px-3 py-2.5 rounded-md text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-[#EFF6FF] text-[#0B3B6E] font-semibold'
                    : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                {item.label}
              </button>
            );
          })}
          <div className="pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => {
                setMobileOpen(false);
                onOpenExport();
              }}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#0B3B6E] hover:bg-[#082D54] rounded-md"
            >
              <CalendarPlus className="w-4 h-4" aria-hidden="true" />
              <span>Ekspor Kalender</span>
            </button>
          </div>
        </div>
      )}
    </header>
  );
}
