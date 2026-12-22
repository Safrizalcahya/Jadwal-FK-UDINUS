import { Eye, EyeOff } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  COHORT_LIST,
  COHORT_MAP,
  type CohortId,
  type ParsedSchedule,
  type ScheduleEvent,
} from '../lib/scheduleTypes.ts';

interface MatrixViewProps {
  schedule: ParsedSchedule;
  onSelectEvent: (event: ScheduleEvent) => void;
}

export function MatrixView({ schedule, onSelectEvent }: MatrixViewProps) {
  const [selectedWeek, setSelectedWeek] = useState<string>('all');
  const [hideEmptySlots, setHideEmptySlots] = useState(true);
  const [visibleScope, setVisibleScope] = useState<'all' | 'main4'>('all');

  const visibleCohorts = useMemo(
    () => (visibleScope === 'main4' ? COHORT_LIST.filter((c) => c.isMainFour) : COHORT_LIST),
    [visibleScope]
  );

  const visibleRows = useMemo(() => {
    return schedule.matrixRows.filter((row) => {
      if (selectedWeek !== 'all' && row.weekKey !== selectedWeek) return false;
      if (row.kind === 'slot' && hideEmptySlots) {
        const hasVisibleEvent = visibleCohorts.some((c) => Boolean(row.cells[c.id]));
        if (!hasVisibleEvent) return false;
      }
      return true;
    });
  }, [schedule.matrixRows, selectedWeek, hideEmptySlots, visibleCohorts]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 text-balance">
            Matriks Penggunaan Gedung L
          </h1>
          <p className="text-sm text-slate-600">
            Tampilan tabular identik dengan struktur spreadsheet sumber, termasuk baris header blok dan pergantian blok tengah minggu.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
            <button
              type="button"
              onClick={() => setVisibleScope('all')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                visibleScope === 'all'
                  ? 'bg-white text-[#0B3B6E] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Semua Kolom (6)
            </button>
            <button
              type="button"
              onClick={() => setVisibleScope('main4')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                visibleScope === 'main4'
                  ? 'bg-white text-[#0B3B6E] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              4 Angkatan (2026–2023)
            </button>
          </div>

          <select
            aria-label="Filter minggu matriks"
            value={selectedWeek}
            onChange={(e) => setSelectedWeek(e.target.value)}
            className="h-9 px-3 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0B3B6E]/25"
          >
            <option value="all">Semua Minggu</option>
            {schedule.weeks.map((w) => (
              <option key={w.weekKey} value={w.weekKey}>
                {w.weekLabel} ({w.dateRangeLabel})
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setHideEmptySlots((v) => !v)}
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 whitespace-nowrap cursor-pointer"
          >
            {hideEmptySlots ? (
              <>
                <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Tampilkan Slot Kosong</span>
              </>
            ) : (
              <>
                <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Ringkas Slot Kosong</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Spreadsheet Matrix Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto max-h-[72vh] matrix-scroll">
          <table className="w-full border-collapse min-w-[1060px]">
            <thead className="sticky top-0 z-20 bg-[#0B3B6E] text-white">
              <tr>
                <th className="sticky left-0 z-30 bg-[#0B3B6E] px-3 py-3 text-left text-xs font-semibold w-44 border-r border-white/15 whitespace-nowrap">
                  Hari / Tanggal
                </th>
                <th className="px-3 py-3 text-left text-xs font-semibold w-28 border-r border-white/15 whitespace-nowrap">
                  Jam
                </th>
                {visibleCohorts.map((c) => (
                  <th
                    key={c.id}
                    className="px-3 py-3 text-left text-xs font-semibold border-r last:border-r-0 border-white/15 min-w-[190px]"
                  >
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {visibleRows.map((row, idx) => {
                if (row.kind === 'week-header' || row.kind === 'block-update') {
                  const isWeek = row.kind === 'week-header';
                  return (
                    <tr
                      key={`${row.kind}-${row.sourceLine}-${idx}`}
                      className={isWeek ? 'bg-slate-100 font-semibold' : 'bg-indigo-50/70'}
                    >
                      <td
                        className={`sticky left-0 z-10 px-3 py-2.5 border-r border-slate-200 ${
                          isWeek
                            ? 'bg-slate-100 text-slate-900 font-bold'
                            : 'bg-indigo-50/95 text-indigo-900 font-semibold'
                        }`}
                        colSpan={2}
                      >
                        {row.label}
                      </td>
                      {visibleCohorts.map((c) => {
                        const blockText = row.blocks[c.id as CohortId];
                        return (
                          <td
                            key={c.id}
                            className="px-3 py-2.5 border-r last:border-r-0 border-slate-200 text-slate-700 leading-snug"
                          >
                            {blockText || ''}
                          </td>
                        );
                      })}
                    </tr>
                  );
                }

                // Slot row
                if (row.kind !== 'slot') return null;
                const prevRow = visibleRows[idx - 1];
                const showDate =
                  !prevRow ||
                  prevRow.kind !== 'slot' ||
                  prevRow.dateIso !== row.dateIso;

                return (
                  <tr
                    key={`slot-${row.sourceLine}-${idx}`}
                    className="hover:bg-slate-50/70 transition-colors align-top"
                  >
                    <td
                      className={`sticky left-0 z-10 bg-white px-3 py-2.5 border-r border-slate-200 whitespace-nowrap ${
                        showDate ? 'font-semibold text-slate-900' : ''
                      }`}
                    >
                      {showDate ? row.dateRaw : ''}
                    </td>
                    <td className="px-3 py-2.5 border-r border-slate-200 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {row.timeSlot}
                    </td>
                    {visibleCohorts.map((c) => {
                      const ev = row.cells[c.id];
                      if (!ev) {
                        return (
                          <td
                            key={c.id}
                            className="px-3 py-2.5 border-r last:border-r-0 border-slate-200"
                          />
                        );
                      }
                      const cohortMeta = COHORT_MAP[ev.cohort];
                      const isHoliday = ev.category === 'Libur';
                      return (
                        <td
                          key={c.id}
                          className="p-1.5 border-r last:border-r-0 border-slate-200"
                        >
                          <button
                            type="button"
                            onClick={() => onSelectEvent(ev)}
                            className={`w-full text-left px-2.5 py-2 rounded-md border leading-snug transition-colors cursor-pointer ${
                              isHoliday
                                ? 'bg-red-50 border-red-200 text-red-900 hover:bg-red-100/70 font-semibold'
                                : `${cohortMeta.softBgClass} ${cohortMeta.borderClass} ${cohortMeta.textClass} hover:brightness-95`
                            }`}
                          >
                            <div>{ev.rawText}</div>
                            {ev.note && (
                              <div className="text-[11px] opacity-75 mt-1">
                                Baris sumber {ev.sourceLine}
                              </div>
                            )}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
