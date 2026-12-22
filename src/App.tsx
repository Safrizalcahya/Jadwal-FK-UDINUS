import { AlertCircle, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { CalendarExportModal } from './components/CalendarExportModal.tsx';
import { ConflictView } from './components/ConflictView.tsx';
import { EventDetailDrawer } from './components/EventDetailDrawer.tsx';
import { KrmView } from './components/KrmView.tsx';
import { MatrixView } from './components/MatrixView.tsx';
import { RoomView } from './components/RoomView.tsx';
import { ScheduleView } from './components/ScheduleView.tsx';
import { SyncView } from './components/SyncView.tsx';
import { TopBar, type AppTab } from './components/TopBar.tsx';
import { loadScheduleData } from './lib/scheduleClient.ts';
import type {
  CohortId,
  ScheduleApiResponse,
  ScheduleEvent,
} from './lib/scheduleTypes.ts';

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('jadwal');
  const [selectedCohort, setSelectedCohort] = useState<'all' | CohortId>('all');
  const [data, setData] = useState<ScheduleApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedEvent, setSelectedEvent] = useState<ScheduleEvent | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportCohort, setExportCohort] = useState<string>('all');

  const fetchSchedule = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const json = await loadScheduleData();
      setData(json);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Gagal memuat jadwal. Silakan coba lagi.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSchedule();
  }, [fetchSchedule]);

  const handleOpenExport = (cohort?: string) => {
    setExportCohort(cohort ?? selectedCohort);
    setExportOpen(true);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-slate-900">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onOpenExport={() => handleOpenExport(selectedCohort)}
      />

      <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
        {loading ? (
          <div className="space-y-6 animate-pulse" aria-label="Memuat jadwal">
            <div className="space-y-2">
              <div className="h-8 w-80 bg-slate-200 rounded-md" />
              <div className="h-4 w-96 max-w-full bg-slate-200/80 rounded-md" />
            </div>
            <div className="h-10 w-full max-w-xl bg-slate-200/80 rounded-lg" />
            <div className="grid grid-cols-2 lg:grid-cols-4 border-y border-slate-200 bg-white">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="px-5 py-4 space-y-2">
                  <div className="h-3 w-20 bg-slate-200 rounded" />
                  <div className="h-7 w-14 bg-slate-200 rounded" />
                  <div className="h-3 w-28 bg-slate-100 rounded" />
                </div>
              ))}
            </div>
            <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100">
              {[0, 1, 2, 3, 4].map((i) => (
                <div key={i} className="px-5 py-4 flex items-center gap-5">
                  <div className="h-4 w-24 bg-slate-200 rounded" />
                  <div className="flex-1 space-y-2">
                    <div className="h-3 w-40 bg-slate-100 rounded" />
                    <div className="h-4 w-3/4 bg-slate-200 rounded" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : error || !data ? (
          <div className="bg-white border border-slate-200 rounded-lg p-8 max-w-lg mx-auto mt-12 text-center space-y-4">
            <AlertCircle className="w-8 h-8 text-red-600 mx-auto" aria-hidden="true" />
            <div className="space-y-1">
              <h1 className="text-lg font-bold text-slate-900">
                Gagal memuat data jadwal
              </h1>
              <p className="text-sm text-slate-600">{error}</p>
            </div>
            <button
              type="button"
              onClick={fetchSchedule}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-[#0B3B6E] hover:bg-[#082D54] text-white text-xs font-semibold cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Muat Ulang</span>
            </button>
          </div>
        ) : (
          <>
            {activeTab === 'jadwal' && (
              <ScheduleView
                schedule={data.schedule}
                selectedCohort={selectedCohort}
                onSelectCohort={setSelectedCohort}
                onSelectEvent={setSelectedEvent}
                onOpenExportForCohort={handleOpenExport}
                sourceLabel={data.sourceLabel}
                lastSyncedAt={data.lastSyncedAt}
              />
            )}

            {activeTab === 'matriks' && (
              <MatrixView
                schedule={data.schedule}
                onSelectEvent={setSelectedEvent}
              />
            )}

            {activeTab === 'ruang' && (
              <RoomView
                schedule={data.schedule}
                onSelectEvent={setSelectedEvent}
              />
            )}

            {activeTab === 'tabrakan' && (
              <ConflictView
                schedule={data.schedule}
                onSelectEvent={setSelectedEvent}
              />
            )}

            {activeTab === 'krm' && (
              <KrmView schedule={data.schedule} onDataUpdated={setData} />
            )}

            {activeTab === 'sinkronisasi' && (
              <SyncView data={data} onDataUpdated={setData} />
            )}
          </>
        )}
      </main>

      <footer className="border-t border-slate-200 bg-white mt-12">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs text-slate-500">
          <div>
            Fakultas Kedokteran · Universitas Dian Nuswantoro · Gedung L
          </div>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => setActiveTab('matriks')}
              className="hover:text-slate-800 transition-colors cursor-pointer"
            >
              Matriks Sumber
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('sinkronisasi')}
              className="hover:text-slate-800 transition-colors cursor-pointer"
            >
              Sinkronisasi Kalender
            </button>
          </div>
        </div>
      </footer>

      <EventDetailDrawer
        event={selectedEvent}
        sequence={data?.sequence ?? 1}
        onClose={() => setSelectedEvent(null)}
      />

      <CalendarExportModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        events={data?.schedule.events ?? []}
        sequence={data?.sequence ?? 1}
        initialCohort={exportCohort}
      />
    </div>
  );
}
