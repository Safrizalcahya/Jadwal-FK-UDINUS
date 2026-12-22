import {
  CalendarDays,
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  List,
  RotateCcw,
  Search,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { buildGoogleCalendarLink } from '../lib/calendarUtils.ts';
import {
  COHORT_LIST,
  COHORT_MAP,
  type CohortId,
  type EventCategory,
  type ParsedSchedule,
  type ScheduleEvent,
} from '../lib/scheduleTypes.ts';

interface ScheduleViewProps {
  schedule: ParsedSchedule;
  selectedCohort: 'all' | CohortId;
  onSelectCohort: (cohort: 'all' | CohortId) => void;
  onSelectEvent: (event: ScheduleEvent) => void;
  onOpenExportForCohort: (cohort: string) => void;
  sourceLabel: string;
  lastSyncedAt: string;
}

const CATEGORIES: ('all' | EventCategory)[] = [
  'all',
  'Ujian',
  'Remidi',
  'Seminar',
  'Perkuliahan',
  'Pembimbingan',
  'Kegiatan',
  'Libur',
];

const TIME_SLOTS_ORDER = [
  '07.00-07.50',
  '07.50-08.40',
  '08.40-09.30',
  '09.30-10.20',
  '10.20-11.10',
  '11.10-12.00',
  '12.00-13.00',
  '13.00-13.50',
  '13.50-14.40',
  '14.40-15.30',
  '15.30-16.20',
  '16.20-17.10',
  '17.10-18.00',
];

function formatSyncTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function ScheduleView({
  schedule,
  selectedCohort,
  onSelectCohort,
  onSelectEvent,
  onOpenExportForCohort,
  sourceLabel,
  lastSyncedAt,
}: ScheduleViewProps) {
  const [search, setSearch] = useState('');
  const [selectedWeek, setSelectedWeek] = useState<string>('all');
  const [selectedCategory, setSelectedCategory] = useState<'all' | EventCategory>('all');
  const [layoutMode, setLayoutMode] = useState<'list' | 'week'>('list');
  const [calendarWeekIdx, setCalendarWeekIdx] = useState(0);

  const filteredEvents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return schedule.events.filter((ev) => {
      if (selectedCohort !== 'all' && ev.cohort !== selectedCohort) return false;
      if (selectedWeek !== 'all' && ev.weekKey !== selectedWeek) return false;
      if (selectedCategory !== 'all' && ev.category !== selectedCategory) return false;
      if (q) {
        const hay = `${ev.rawText} ${ev.blockTitle} ${ev.locationRaw} ${ev.dateLabel} ${ev.dayName} ${ev.cohortLabel} ${ev.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [schedule.events, selectedCohort, selectedWeek, selectedCategory, search]);

  const groupedByDate = useMemo(() => {
    const map = new Map<
      string,
      {
        dateIso: string;
        dayName: string;
        dateLabel: string;
        weekLabel: string;
        events: ScheduleEvent[];
        holidayTitle?: string;
      }
    >();
    for (const ev of filteredEvents) {
      let group = map.get(ev.dateIso);
      if (!group) {
        group = {
          dateIso: ev.dateIso,
          dayName: ev.dayName,
          dateLabel: ev.dateLabel,
          weekLabel: ev.weekLabel,
          events: [],
        };
        map.set(ev.dateIso, group);
      }
      if (ev.category === 'Libur') {
        group.holidayTitle = ev.rawText;
      }
      group.events.push(ev);
    }
    return Array.from(map.values()).sort((a, b) => a.dateIso.localeCompare(b.dateIso));
  }, [filteredEvents]);

  // Metrics for clean 4-column summary strip
  const metrics = useMemo(() => {
    const examCount = filteredEvents.filter(
      (e) => e.category === 'Ujian' || e.category === 'Remidi'
    ).length;
    const seminarCount = filteredEvents.filter((e) => e.category === 'Seminar').length;
    const roomSet = new Set<string>();
    for (const e of filteredEvents) {
      for (const r of e.roomTokens) roomSet.add(r);
    }
    return {
      total: filteredEvents.length,
      days: groupedByDate.length,
      exams: examCount,
      seminars: seminarCount,
      rooms: roomSet.size,
    };
  }, [filteredEvents, groupedByDate.length]);

  const activeCalendarWeek = schedule.weeks[calendarWeekIdx] ?? schedule.weeks[0];

  const weekGridData = useMemo(() => {
    if (!activeCalendarWeek) return { dates: [], slots: [], byKey: new Map<string, ScheduleEvent[]>() };
    const dates = activeCalendarWeek.dates.slice(0, 10);
    const byKey = new Map<string, ScheduleEvent[]>();
    const activeSlotSet = new Set<string>();

    const weekEvents = filteredEvents.filter((e) => e.weekKey === activeCalendarWeek.weekKey);
    // In week calendar view, ignore selectedWeek filter so user can paginate freely across weeks
    const q = search.trim().toLowerCase();
    const sourceEvents =
      selectedWeek === 'all'
        ? weekEvents
        : schedule.events.filter((ev) => {
            if (ev.weekKey !== activeCalendarWeek.weekKey) return false;
            if (selectedCohort !== 'all' && ev.cohort !== selectedCohort) return false;
            if (selectedCategory !== 'all' && ev.category !== selectedCategory) return false;
            if (q) {
              const hay = `${ev.rawText} ${ev.blockTitle} ${ev.locationRaw} ${ev.dateLabel} ${ev.cohortLabel}`.toLowerCase();
              if (!hay.includes(q)) return false;
            }
            return true;
          });

    for (const ev of sourceEvents) {
      const k = `${ev.dateIso}|${ev.timeSlot}`;
      const list = byKey.get(k) ?? [];
      list.push(ev);
      byKey.set(k, list);
      activeSlotSet.add(ev.timeSlot);
    }

    const slots = TIME_SLOTS_ORDER.filter((s) => activeSlotSet.has(s));
    return {
      dates,
      slots: slots.length > 0 ? slots : ['07.00-07.50', '08.40-09.30', '10.20-11.10', '13.00-13.50'],
      byKey,
    };
  }, [activeCalendarWeek, filteredEvents, schedule.events, selectedWeek, selectedCohort, selectedCategory, search]);

  const hasActiveFilters =
    selectedCohort !== 'all' ||
    selectedWeek !== 'all' ||
    selectedCategory !== 'all' ||
    search.trim().length > 0;

  const resetFilters = () => {
    onSelectCohort('all');
    setSelectedWeek('all');
    setSelectedCategory('all');
    setSearch('');
  };

  return (
    <div className="space-y-6">
      {/* Page Title & Context */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 text-balance">
            Jadwal Perkuliahan & Gedung L
          </h1>
          <p className="text-sm text-slate-600">
            <span>Fakultas Kedokteran Udinus</span>
            <span aria-hidden="true" className="mx-2 text-slate-300">·</span>
            <span>Sumber: {sourceLabel}</span>
            <span aria-hidden="true" className="mx-2 text-slate-300">·</span>
            <span className="tabular-nums">Diperbarui {formatSyncTime(lastSyncedAt)}</span>
          </p>
        </div>

        <button
          type="button"
          onClick={() => onOpenExportForCohort(selectedCohort)}
          className="self-start lg:self-auto inline-flex items-center gap-2 px-3.5 py-2 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <CalendarPlus className="w-3.5 h-3.5 text-[#0B3B6E]" aria-hidden="true" />
          <span>
            {selectedCohort === 'all'
              ? 'Langganan Semua Jadwal'
              : `Langganan ${COHORT_MAP[selectedCohort].label}`}
          </span>
        </button>
      </div>

      {/* Cohort Segmented Filter Bar (4 main Angkatan + Koas) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Filter Angkatan"
          className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg overflow-x-auto max-w-full"
        >
          <button
            type="button"
            role="tab"
            aria-selected={selectedCohort === 'all'}
            onClick={() => onSelectCohort('all')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              selectedCohort === 'all'
                ? 'bg-white text-[#0B3B6E] shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Semua
          </button>
          {COHORT_LIST.map((c) => {
            const active = selectedCohort === c.id;
            return (
              <button
                key={c.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onSelectCohort(c.id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-white text-[#0B3B6E] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {c.isMainFour ? c.label : c.shortLabel}
              </button>
            );
          })}
        </div>

        {/* View switcher: List vs Weekly Calendar */}
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg self-start sm:self-auto shrink-0">
          <button
            type="button"
            onClick={() => setLayoutMode('list')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              layoutMode === 'list'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <List className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Daftar Agenda</span>
          </button>
          <button
            type="button"
            onClick={() => setLayoutMode('week')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              layoutMode === 'week'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <CalendarDays className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Kalender</span>
          </button>
        </div>
      </div>

      {/* 4-column flat summary strip (no nested cards) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border-y border-slate-200 bg-white divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        <div className="px-5 py-4">
          <div className="text-xs text-slate-500">Total Agenda</div>
          <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums font-display">
            {metrics.total}
          </div>
          <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
            Tersebar di {metrics.days} hari aktif
          </div>
        </div>
        <div className="px-5 py-4">
          <div className="text-xs text-slate-500">Ujian & Remidi</div>
          <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums font-display">
            {metrics.exams}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">
            CBT, SOCA, OSCE, UAB, UAS
          </div>
        </div>
        <div className="px-5 py-4">
          <div className="text-xs text-slate-500">Seminar Skripsi</div>
          <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums font-display">
            {metrics.seminars}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">
            Proposal & Seminar Hasil
          </div>
        </div>
        <div className="px-5 py-4">
          <div className="text-xs text-slate-500">Ruang & Lab Dipakai</div>
          <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums font-display">
            {metrics.rooms}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">
            Gedung L, Lab & Online
          </div>
        </div>
      </div>

      {/* Search & Secondary Filters */}
      <div className="flex flex-col md:flex-row items-stretch md:items-center gap-3">
        <div className="relative flex-1 min-w-0">
          <Search
            className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari kegiatan, blok, dosen/topik, atau kode ruang (mis. L.4.5, OSCE, SOCA)..."
            className="w-full h-10 pl-9 pr-3 rounded-md border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0B3B6E]/25 focus:border-[#0B3B6E]"
          />
        </div>

        {layoutMode === 'list' && (
          <select
            aria-label="Filter Minggu"
            value={selectedWeek}
            onChange={(e) => setSelectedWeek(e.target.value)}
            className="h-10 px-3 rounded-md border border-slate-300 bg-white text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0B3B6E]/25 focus:border-[#0B3B6E]"
          >
            <option value="all">Semua Minggu ({schedule.weeks.length})</option>
            {schedule.weeks.map((w) => (
              <option key={w.weekKey} value={w.weekKey}>
                {w.weekLabel} ({w.dateRangeLabel})
              </option>
            ))}
          </select>
        )}

        <select
          aria-label="Filter Kategori Kegiatan"
          value={selectedCategory}
          onChange={(e) => setSelectedCategory(e.target.value as 'all' | EventCategory)}
          className="h-10 px-3 rounded-md border border-slate-300 bg-white text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0B3B6E]/25 focus:border-[#0B3B6E]"
        >
          <option value="all">Semua Kategori</option>
          {CATEGORIES.filter((c) => c !== 'all').map((cat) => (
            <option key={cat} value={cat}>
              {cat}
            </option>
          ))}
        </select>

        {hasActiveFilters && (
          <button
            type="button"
            onClick={resetFilters}
            className="inline-flex items-center justify-center gap-1.5 h-10 px-3.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Reset</span>
          </button>
        )}
      </div>

      {/* Main Schedule Body */}
      {layoutMode === 'list' ? (
        groupedByDate.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-lg px-6 py-14 text-center space-y-3">
            <h2 className="text-base font-semibold text-slate-900">
              Tidak ada jadwal yang sesuai filter
            </h2>
            <p className="text-sm text-slate-500 max-w-md mx-auto">
              Coba ubah kata kunci pencarian, pilihan angkatan, minggu, atau kategori kegiatan.
            </p>
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-[#0B3B6E] hover:bg-[#082D54] text-white text-xs font-semibold cursor-pointer"
            >
              <span>Tampilkan Semua Jadwal</span>
            </button>
          </div>
        ) : (
          <div className="space-y-5">
            {groupedByDate.map((group) => (
              <section
                key={group.dateIso}
                className="bg-white border border-slate-200 rounded-lg overflow-hidden"
              >
                <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <h2 className="text-sm font-bold text-slate-900">
                      {group.dayName}, {group.dateLabel}
                    </h2>
                    <span className="text-xs text-slate-500">
                      · {group.weekLabel}
                    </span>
                    {group.holidayTitle && (
                      <span className="text-xs font-semibold text-red-700">
                        · {group.holidayTitle}
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500 tabular-nums">
                    {group.events.length} agenda
                  </div>
                </div>

                <div className="divide-y divide-slate-100">
                  {group.events.map((ev) => {
                    const cohort = COHORT_MAP[ev.cohort];
                    const isHoliday = ev.category === 'Libur';
                    return (
                      <div
                        key={ev.id}
                        className={`px-5 py-3.5 flex flex-col sm:flex-row sm:items-start gap-3 sm:gap-5 hover:bg-slate-50/80 transition-colors ${
                          isHoliday ? 'bg-red-50/40' : ''
                        }`}
                      >
                        {/* Time column */}
                        <div className="sm:w-28 shrink-0 font-mono text-xs font-medium text-slate-700 tabular-nums pt-0.5">
                          {ev.timeSlot}
                        </div>

                        {/* Main info — clickable for drawer */}
                        <button
                          type="button"
                          onClick={() => onSelectEvent(ev)}
                          className="flex-1 min-w-0 text-left space-y-1 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0B3B6E]/30 rounded-sm"
                        >
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                            <span
                              className={`font-semibold ${
                                isHoliday ? 'text-red-700' : cohort.badgeTextClass
                              }`}
                            >
                              {ev.cohortLabel}
                            </span>
                            <span aria-hidden="true" className="text-slate-300">·</span>
                            <span className="text-slate-600">{ev.category}</span>
                            {ev.locationRaw && (
                              <>
                                <span aria-hidden="true" className="text-slate-300">·</span>
                                <span className="font-mono text-slate-700">
                                  {ev.locationRaw}
                                </span>
                              </>
                            )}
                          </div>

                          <div
                            className={`text-sm font-semibold leading-snug ${
                              isHoliday ? 'text-red-800' : 'text-slate-900'
                            }`}
                          >
                            {ev.title}
                          </div>

                          <div className="text-xs text-slate-500 truncate">
                            {ev.blockTitle}
                          </div>
                        </button>

                        {/* Quick Google Calendar link */}
                        <div className="flex items-center gap-2 shrink-0 sm:pt-0.5">
                          <a
                            href={buildGoogleCalendarLink(ev)}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Tambahkan agenda ini ke Google Calendar"
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-200 bg-white hover:border-[#0B3B6E]/40 hover:text-[#0B3B6E] text-xs font-medium text-slate-600 transition-colors whitespace-nowrap"
                          >
                            <CalendarPlus className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>GCal</span>
                          </a>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )
      ) : (
        /* Weekly Calendar Grid */
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-sm font-bold text-slate-900">
                {activeCalendarWeek?.weekLabel ?? 'Kalender Mingguan'}
              </div>
              <div className="text-xs text-slate-500 tabular-nums">
                {activeCalendarWeek?.dateRangeLabel}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={calendarWeekIdx <= 0}
                onClick={() => setCalendarWeekIdx((i) => Math.max(0, i - 1))}
                aria-label="Minggu sebelumnya"
                className="inline-flex items-center justify-center w-8 h-8 rounded-md border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="text-xs font-medium text-slate-700 tabular-nums px-1">
                {calendarWeekIdx + 1} / {schedule.weeks.length}
              </span>
              <button
                type="button"
                disabled={calendarWeekIdx >= schedule.weeks.length - 1}
                onClick={() =>
                  setCalendarWeekIdx((i) => Math.min(schedule.weeks.length - 1, i + 1))
                }
                aria-label="Minggu berikutnya"
                className="inline-flex items-center justify-center w-8 h-8 rounded-md border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="overflow-x-auto matrix-scroll">
            <table className="w-full border-collapse min-w-[900px]">
              <thead>
                <tr className="border-b border-slate-200 bg-white">
                  <th className="sticky left-0 z-10 bg-white w-28 px-3 py-3 text-left text-xs font-semibold text-slate-500 border-r border-slate-200">
                    Jam (WIB)
                  </th>
                  {weekGridData.dates.map((d) => (
                    <th
                      key={d.dateIso}
                      className="px-3 py-3 text-left border-r last:border-r-0 border-slate-200 min-w-[170px]"
                    >
                      <div className="text-xs font-bold text-slate-900">{d.dayName}</div>
                      <div className="text-xs font-normal text-slate-500 tabular-nums">
                        {d.dateLabel}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {weekGridData.slots.map((slot) => (
                  <tr key={slot} className="align-top">
                    <td className="sticky left-0 z-10 bg-slate-50/90 px-3 py-3 font-mono text-xs font-medium text-slate-700 tabular-nums border-r border-slate-200 whitespace-nowrap">
                      {slot}
                    </td>
                    {weekGridData.dates.map((d) => {
                      const items = weekGridData.byKey.get(`${d.dateIso}|${slot}`) ?? [];
                      return (
                        <td
                          key={`${d.dateIso}|${slot}`}
                          className="p-2 border-r last:border-r-0 border-slate-200 space-y-1.5"
                        >
                          {items.map((ev) => {
                            const cohort = COHORT_MAP[ev.cohort];
                            const isHoliday = ev.category === 'Libur';
                            return (
                              <button
                                key={ev.id}
                                type="button"
                                onClick={() => onSelectEvent(ev)}
                                className={`w-full text-left p-2 rounded-md border transition-colors cursor-pointer ${
                                  isHoliday
                                    ? 'bg-red-50 border-red-200 text-red-900 hover:bg-red-100/70'
                                    : `${cohort.softBgClass} ${cohort.borderClass} ${cohort.textClass} hover:brightness-95`
                                }`}
                              >
                                <div className="text-[11px] font-semibold opacity-80 truncate">
                                  {ev.cohortLabel} · {ev.category}
                                </div>
                                <div className="text-xs font-semibold leading-snug mt-0.5 line-clamp-3">
                                  {ev.title}
                                </div>
                                {ev.locationRaw && (
                                  <div className="text-[11px] font-mono opacity-80 mt-1 truncate">
                                    {ev.locationRaw}
                                  </div>
                                )}
                              </button>
                            );
                          })}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
