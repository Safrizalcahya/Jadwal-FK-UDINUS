import { AlertTriangle, CheckCircle2, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { detectRoomConflicts } from '../lib/scheduleParser.ts';
import {
  COHORT_MAP,
  type ParsedSchedule,
  type ScheduleEvent,
} from '../lib/scheduleTypes.ts';

interface RoomViewProps {
  schedule: ParsedSchedule;
  onSelectEvent: (event: ScheduleEvent) => void;
}

export function RoomView({ schedule, onSelectEvent }: RoomViewProps) {
  const [selectedRoom, setSelectedRoom] = useState<string>('all');
  const [selectedDate, setSelectedDate] = useState<string>('all');
  const [search, setSearch] = useState('');

  const conflicts = useMemo(
    () => detectRoomConflicts(schedule.events),
    [schedule.events]
  );

  const uniqueDates = useMemo(() => {
    const map = new Map<string, { dateIso: string; dayName: string; dateLabel: string }>();
    for (const ev of schedule.events) {
      if (!map.has(ev.dateIso)) {
        map.set(ev.dateIso, {
          dateIso: ev.dateIso,
          dayName: ev.dayName,
          dateLabel: ev.dateLabel,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.dateIso.localeCompare(b.dateIso));
  }, [schedule.events]);

  const roomStats = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of schedule.roomList) counts.set(r, 0);
    for (const ev of schedule.events) {
      for (const r of ev.roomTokens) {
        counts.set(r, (counts.get(r) ?? 0) + 1);
      }
    }
    return schedule.roomList
      .map((room) => ({ room, count: counts.get(room) ?? 0 }))
      .sort((a, b) => b.count - a.count || a.room.localeCompare(b.room, 'id', { numeric: true }));
  }, [schedule.events, schedule.roomList]);

  const filteredEvents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return schedule.events.filter((ev) => {
      if (ev.category === 'Libur') return false;
      if (selectedRoom !== 'all' && !ev.roomTokens.includes(selectedRoom)) return false;
      if (selectedDate !== 'all' && ev.dateIso !== selectedDate) return false;
      if (q) {
        const hay = `${ev.rawText} ${ev.locationRaw} ${ev.roomTokens.join(' ')} ${ev.cohortLabel}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [schedule.events, selectedRoom, selectedDate, search]);

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 text-balance">
          Penggunaan Ruang & Lab Gedung L
        </h1>
        <p className="text-sm text-slate-600">
          Pantau keterisian ruang kuliah, OSCE Centre, Lab PA, Lab Mikro, dan deteksi otomatis jadwal yang beririsan pada ruang serta jam yang sama.
        </p>
      </div>

      {/* Overlap / Conflict Detection Summary */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {conflicts.length > 0 ? (
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
            )}
            <h2 className="text-sm font-bold text-slate-900">
              {conflicts.length > 0
                ? `Terdeteksi ${conflicts.length} irisan pemakaian ruang`
                : 'Tidak ada bentrok ruang terdeteksi'}
            </h2>
          </div>
          <span className="text-xs text-slate-500">
            Berdasarkan slot waktu & kode ruang identik
          </span>
        </div>

        {conflicts.length > 0 ? (
          <div className="divide-y divide-slate-100">
            {conflicts.map((cf) => (
              <div key={cf.key} className="px-5 py-3.5 space-y-2">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                  <span className="font-mono font-bold text-amber-800">{cf.room}</span>
                  <span aria-hidden="true" className="text-slate-300">·</span>
                  <span className="font-medium text-slate-800">
                    {cf.dayName}, {cf.dateLabel}
                  </span>
                  <span aria-hidden="true" className="text-slate-300">·</span>
                  <span className="font-mono tabular-nums text-slate-700">{cf.timeSlot} WIB</span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {cf.events.map((ev) => {
                    const meta = COHORT_MAP[ev.cohort];
                    return (
                      <button
                        key={ev.id}
                        type="button"
                        onClick={() => onSelectEvent(ev)}
                        className="text-left px-3 py-2 rounded-md border border-slate-200 hover:bg-slate-50 transition-colors cursor-pointer"
                      >
                        <div className={`text-xs font-semibold ${meta.badgeTextClass}`}>
                          {ev.cohortLabel}
                        </div>
                        <div className="text-xs text-slate-800 mt-0.5 line-clamp-2">
                          {ev.rawText}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="px-5 py-4 text-xs text-slate-600">
            Seluruh agenda perkuliahan, ujian, dan seminar saat ini menggunakan ruang yang berbeda pada slot waktu yang bersamaan.
          </div>
        )}
      </section>

      {/* Room filter grid (compact clickable selector) */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-slate-900">
            Pilih Ruang atau Laboratorium
          </h2>
          {selectedRoom !== 'all' && (
            <button
              type="button"
              onClick={() => setSelectedRoom('all')}
              className="text-xs font-semibold text-[#0B3B6E] hover:underline cursor-pointer"
            >
              Tampilkan semua ruang
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-2">
          {roomStats.map(({ room, count }) => {
            const active = selectedRoom === room;
            return (
              <button
                key={room}
                type="button"
                onClick={() => setSelectedRoom(active ? 'all' : room)}
                className={`px-3 py-2 rounded-md border text-left transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#0B3B6E] border-[#0B3B6E] text-white'
                    : 'bg-white border-slate-200 text-slate-800 hover:border-slate-300 hover:bg-slate-50'
                }`}
              >
                <div className="font-mono text-xs font-semibold truncate">{room}</div>
                <div
                  className={`text-[11px] tabular-nums mt-0.5 ${
                    active ? 'text-blue-100' : 'text-slate-500'
                  }`}
                >
                  {count} sesi
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Filters + Usage Table */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search
            className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari ruang, kegiatan, atau angkatan..."
            className="w-full h-10 pl-9 pr-3 rounded-md border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0B3B6E]/25"
          />
        </div>
        <select
          aria-label="Filter tanggal penggunaan ruang"
          value={selectedDate}
          onChange={(e) => setSelectedDate(e.target.value)}
          className="h-10 px-3 rounded-md border border-slate-300 bg-white text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0B3B6E]/25"
        >
          <option value="all">Semua Tanggal</option>
          {uniqueDates.map((d) => (
            <option key={d.dateIso} value={d.dateIso}>
              {d.dayName}, {d.dateLabel}
            </option>
          ))}
        </select>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse min-w-[720px] text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
              <tr>
                <th className="px-4 py-3 text-left font-semibold whitespace-nowrap">Tanggal</th>
                <th className="px-4 py-3 text-left font-semibold whitespace-nowrap">Jam</th>
                <th className="px-4 py-3 text-left font-semibold whitespace-nowrap">Ruang / Lokasi</th>
                <th className="px-4 py-3 text-left font-semibold whitespace-nowrap">Angkatan</th>
                <th className="px-4 py-3 text-left font-semibold">Kegiatan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredEvents.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-sm text-slate-500">
                    Tidak ada sesi ruang yang cocok dengan filter.
                  </td>
                </tr>
              ) : (
                filteredEvents.map((ev) => {
                  const meta = COHORT_MAP[ev.cohort];
                  return (
                    <tr
                      key={ev.id}
                      onClick={() => onSelectEvent(ev)}
                      className="hover:bg-slate-50/90 transition-colors cursor-pointer"
                    >
                      <td className="px-4 py-3 whitespace-nowrap text-xs text-slate-800">
                        <div className="font-semibold">{ev.dayName}</div>
                        <div className="text-slate-500 tabular-nums">{ev.dateLabel}</div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap font-mono text-xs text-slate-700 tabular-nums">
                        {ev.timeSlot}
                      </td>
                      <td className="px-4 py-3 text-xs font-mono text-slate-800 max-w-[200px]">
                        {ev.locationRaw || '—'}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-xs font-semibold">
                        <span className={meta.badgeTextClass}>{ev.cohortLabel}</span>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-900">
                        {ev.title}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
