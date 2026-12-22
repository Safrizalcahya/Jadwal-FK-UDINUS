import {
  AlertTriangle,
  CheckCircle2,
  Plus,
  Search,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import {
  detectLecturerConflicts,
  detectRoomConflicts,
  extractLecturers,
  intervalsOverlap,
  listUniqueLecturers,
  normalizeLecturerKey,
} from '../lib/scheduleParser.ts';
import {
  COHORT_LIST,
  COHORT_MAP,
  type CohortId,
  type ParsedSchedule,
  type ScheduleEvent,
} from '../lib/scheduleTypes.ts';

interface ConflictViewProps {
  schedule: ParsedSchedule;
  onSelectEvent: (event: ScheduleEvent) => void;
}

interface DraftCheckEntry {
  id: string;
  lecturer: string;
  cohort: CohortId;
  dateIso: string;
  startTime: string;
  endTime: string;
  activity: string;
}

const TIME_OPTIONS = [
  '07:00',
  '07:50',
  '08:40',
  '09:30',
  '10:20',
  '11:10',
  '12:00',
  '13:00',
  '13:50',
  '14:40',
  '15:30',
  '16:20',
  '17:10',
  '18:00',
];

function formatIsoId(dateIso: string): string {
  const parts = dateIso.split('-').map(Number);
  if (parts.length !== 3) return dateIso;
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  return new Intl.DateTimeFormat('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

export function ConflictView({ schedule, onSelectEvent }: ConflictViewProps) {
  const [subTab, setSubTab] = useState<'dosen' | 'ruang' | 'simulasi'>('dosen');
  const [search, setSearch] = useState('');

  // Official schedule conflict scans
  const lecturerConflicts = useMemo(
    () => detectLecturerConflicts(schedule.events),
    [schedule.events]
  );
  const roomConflicts = useMemo(
    () => detectRoomConflicts(schedule.events),
    [schedule.events]
  );
  const uniqueLecturers = useMemo(
    () => listUniqueLecturers(schedule.events),
    [schedule.events]
  );

  // Available dates from schedule for the draft checker
  const availableDates = useMemo(() => {
    const map = new Map<string, string>();
    for (const ev of schedule.events) {
      if (!map.has(ev.dateIso)) {
        map.set(ev.dateIso, `${ev.dayName}, ${ev.dateLabel}`);
      }
    }
    return Array.from(map.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([dateIso, label]) => ({ dateIso, label }));
  }, [schedule.events]);

  // Read-only draft entries for testing lecturer collisions before publishing
  const defaultDate = availableDates[0]?.dateIso ?? '2027-01-04';
  const [drafts, setDrafts] = useState<DraftCheckEntry[]>([]);
  const [draftLecturer, setDraftLecturer] = useState('');
  const [draftCohort, setDraftCohort] = useState<CohortId>('2026');
  const [draftDate, setDraftDate] = useState(defaultDate);
  const [draftStart, setDraftStart] = useState('07:00');
  const [draftEnd, setDraftEnd] = useState('08:40');
  const [draftActivity, setDraftActivity] = useState('');
  const [draftError, setDraftError] = useState<string | null>(null);

  const handleAddDraft = (e: FormEvent) => {
    e.preventDefault();
    setDraftError(null);
    const cleanedName = draftLecturer.trim();
    if (cleanedName.length < 3) {
      setDraftError('Masukkan nama dosen minimal 3 karakter.');
      return;
    }
    if (draftStart >= draftEnd) {
      setDraftError('Jam selesai harus lebih besar dari jam mulai.');
      return;
    }
    setDrafts((prev) => [
      ...prev,
      {
        id: `draft-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        lecturer: cleanedName,
        cohort: draftCohort,
        dateIso: draftDate,
        startTime: draftStart,
        endTime: draftEnd,
        activity: draftActivity.trim() || `Sesi Mengajar ${COHORT_MAP[draftCohort].label}`,
      },
    ]);
    setDraftActivity('');
  };

  const handleRemoveDraft = (id: string) => {
    setDrafts((prev) => prev.filter((d) => d.id !== id));
  };

  // Evaluate collisions across drafts AND against existing schedule events
  const draftConflicts = useMemo(() => {
    const results: {
      key: string;
      lecturer: string;
      dateIso: string;
      overlapRange: string;
      isCrossCohort: boolean;
      entries: { source: 'Uji' | 'Jadwal Aktif'; cohortLabel: string; cohort: CohortId; timeSlot: string; activity: string; event?: ScheduleEvent }[];
    }[] = [];

    // 1. Draft vs Draft
    for (let i = 0; i < drafts.length; i++) {
      for (let j = i + 1; j < drafts.length; j++) {
        const a = drafts[i];
        const b = drafts[j];
        if (a.dateIso !== b.dateIso) continue;
        if (normalizeLecturerKey(a.lecturer) !== normalizeLecturerKey(b.lecturer)) continue;
        const ov = intervalsOverlap(a.startTime, a.endTime, b.startTime, b.endTime);
        if (!ov.overlap) continue;
        results.push({
          key: `dd-${a.id}-${b.id}`,
          lecturer: a.lecturer,
          dateIso: a.dateIso,
          overlapRange: ov.rangeLabel,
          isCrossCohort: a.cohort !== b.cohort,
          entries: [
            {
              source: 'Uji',
              cohortLabel: COHORT_MAP[a.cohort].label,
              cohort: a.cohort,
              timeSlot: `${a.startTime.replace(':', '.')}-${a.endTime.replace(':', '.')}`,
              activity: a.activity,
            },
            {
              source: 'Uji',
              cohortLabel: COHORT_MAP[b.cohort].label,
              cohort: b.cohort,
              timeSlot: `${b.startTime.replace(':', '.')}-${b.endTime.replace(':', '.')}`,
              activity: b.activity,
            },
          ],
        });
      }
    }

    // 2. Draft vs Existing Official Schedule
    for (const d of drafts) {
      const dKey = normalizeLecturerKey(d.lecturer);
      for (const ev of schedule.events) {
        if (ev.category === 'Libur' || ev.dateIso !== d.dateIso) continue;
        const names =
          ev.lecturers && ev.lecturers.length > 0 ? ev.lecturers : extractLecturers(ev.rawText);
        const matched = names.some((n) => normalizeLecturerKey(n) === dKey);
        if (!matched) continue;
        const ov = intervalsOverlap(d.startTime, d.endTime, ev.startTime, ev.endTime);
        if (!ov.overlap) continue;
        results.push({
          key: `de-${d.id}-${ev.id}`,
          lecturer: d.lecturer,
          dateIso: d.dateIso,
          overlapRange: ov.rangeLabel,
          isCrossCohort: d.cohort !== ev.cohort,
          entries: [
            {
              source: 'Uji',
              cohortLabel: COHORT_MAP[d.cohort].label,
              cohort: d.cohort,
              timeSlot: `${d.startTime.replace(':', '.')}-${d.endTime.replace(':', '.')}`,
              activity: d.activity,
            },
            {
              source: 'Jadwal Aktif',
              cohortLabel: ev.cohortLabel,
              cohort: ev.cohort,
              timeSlot: ev.timeSlot,
              activity: ev.title,
              event: ev,
            },
          ],
        });
      }
    }

    return results;
  }, [drafts, schedule.events]);

  const filteredLecturerConflicts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return lecturerConflicts;
    return lecturerConflicts.filter(
      (c) =>
        c.lecturer.toLowerCase().includes(q) ||
        c.dateLabel.toLowerCase().includes(q) ||
        c.events.some((e) => `${e.rawText} ${e.cohortLabel}`.toLowerCase().includes(q))
    );
  }, [lecturerConflicts, search]);

  const filteredRoomConflicts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return roomConflicts;
    return roomConflicts.filter(
      (c) =>
        c.room.toLowerCase().includes(q) ||
        c.dateLabel.toLowerCase().includes(q) ||
        c.events.some((e) => `${e.rawText} ${e.cohortLabel}`.toLowerCase().includes(q))
    );
  }, [roomConflicts, search]);

  const totalConflicts = lecturerConflicts.length + roomConflicts.length;

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 text-balance">
          Deteksi Tabrakan Jadwal
        </h1>
        <p className="text-sm text-slate-600 max-w-2xl">
          Mendeteksi bentrok <strong>dosen lintas angkatan</strong> (misalnya Angkatan 2026 &amp; 2025 pada jam yang beririsan) serta bentrok <strong>ruang &amp; laboratorium</strong> Gedung L secara otomatis.
        </p>
      </div>

      {/* 4-column unboxed summary strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border-y border-slate-200 bg-white divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        <div className="px-5 py-4">
          <div className="text-xs text-slate-500">Total Tabrakan Aktif</div>
          <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums font-display">
            {totalConflicts}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">Dosen + Ruang Gedung L</div>
        </div>
        <div className="px-5 py-4">
          <div className="text-xs text-slate-500">Tabrakan Dosen</div>
          <div
            className={`mt-1 text-2xl font-bold tabular-nums font-display ${
              lecturerConflicts.length > 0 ? 'text-red-700' : 'text-slate-900'
            }`}
          >
            {lecturerConflicts.length}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">Dari jadwal sumber aktif</div>
        </div>
        <div className="px-5 py-4">
          <div className="text-xs text-slate-500">Tabrakan Ruang</div>
          <div
            className={`mt-1 text-2xl font-bold tabular-nums font-display ${
              roomConflicts.length > 0 ? 'text-amber-700' : 'text-slate-900'
            }`}
          >
            {roomConflicts.length}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">Ruang &amp; Lab beririsan</div>
        </div>
        <div className="px-5 py-4">
          <div className="text-xs text-slate-500">Dosen Terdeteksi</div>
          <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums font-display">
            {uniqueLecturers.length}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">Nama terbaca di CSV/Sheet</div>
        </div>
      </div>

      {/* Sub-navigation segmented control */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Jenis pengecekan tabrakan"
          className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg overflow-x-auto max-w-full"
        >
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'dosen'}
            onClick={() => setSubTab('dosen')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === 'dosen'
                ? 'bg-white text-[#0B3B6E] shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Tabrakan Dosen ({lecturerConflicts.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'ruang'}
            onClick={() => setSubTab('ruang')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === 'ruang'
                ? 'bg-white text-[#0B3B6E] shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Tabrakan Ruang ({roomConflicts.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'simulasi'}
            onClick={() => setSubTab('simulasi')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === 'simulasi'
                ? 'bg-white text-[#0B3B6E] shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Uji Cek Manual ({drafts.length})
          </button>
        </div>

        {subTab !== 'simulasi' && (
          <div className="relative w-full sm:w-72">
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={subTab === 'dosen' ? 'Cari nama dosen atau tanggal...' : 'Cari kode ruang atau tanggal...'}
              className="w-full h-9 pl-9 pr-3 rounded-md border border-slate-300 bg-white text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0B3B6E]/25"
            />
          </div>
        )}
      </div>

      {/* Tab 1: Tabrakan Dosen */}
      {subTab === 'dosen' && (
        <div className="space-y-4">
          {filteredLecturerConflicts.length > 0 ? (
            <section className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
              {filteredLecturerConflicts.map((cf) => (
                <div key={cf.key} className="p-5 space-y-3">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                    <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" aria-hidden="true" />
                    <span className="font-bold text-red-800">{cf.lecturer}</span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span className="font-medium text-slate-800">
                      {cf.dayName}, {cf.dateLabel}
                    </span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span className="font-mono tabular-nums text-slate-700">
                      Irisan {cf.overlapRange} WIB
                    </span>
                    {cf.isCrossCohort && (
                      <>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className="font-semibold text-red-700">Lintas Angkatan</span>
                      </>
                    )}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {cf.events.map((ev) => {
                      const meta = COHORT_MAP[ev.cohort];
                      return (
                        <button
                          key={ev.id}
                          type="button"
                          onClick={() => onSelectEvent(ev)}
                          className="text-left p-3 rounded-md border border-slate-200 hover:bg-slate-50 transition-colors cursor-pointer"
                        >
                          <div className="flex items-center gap-2 text-xs">
                            <span className={`font-semibold ${meta.badgeTextClass}`}>
                              {ev.cohortLabel}
                            </span>
                            <span aria-hidden="true" className="text-slate-300">·</span>
                            <span className="font-mono tabular-nums text-slate-600">
                              {ev.timeSlot}
                            </span>
                            {ev.locationRaw && (
                              <>
                                <span aria-hidden="true" className="text-slate-300">·</span>
                                <span className="font-mono text-slate-600">{ev.locationRaw}</span>
                              </>
                            )}
                          </div>
                          <div className="text-xs font-medium text-slate-900 mt-1 leading-snug">
                            {ev.rawText}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </section>
          ) : uniqueLecturers.length === 0 ? (
            <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
              <div className="flex items-start gap-3">
                <UserCheck className="w-5 h-5 text-[#0B3B6E] shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1.5">
                  <h2 className="text-base font-bold text-slate-900">
                    Nama dosen belum tercantum di berkas jadwal saat ini
                  </h2>
                  <p className="text-sm text-slate-600 leading-relaxed max-w-2xl">
                    Berkas sumber aktif hanya memuat nama kegiatan, angkatan, dan kode ruang. Begitu nama dosen ditambahkan di Google Sheets / CSV, sistem akan otomatis mendeteksi jika ada dosen mengajar dua angkatan berbeda di jam yang sama.
                  </p>
                </div>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-md p-4 space-y-2 text-xs text-slate-700">
                <div className="font-semibold text-slate-900">
                  Format penulisan dosen di spreadsheet yang otomatis terbaca:
                </div>
                <ul className="list-disc list-inside space-y-1 font-mono text-[11px] text-slate-600">
                  <li>Kuliah Anatomi / L.4.3 / Dosen: dr. Budi Santoso, Sp.PD</li>
                  <li>KK Keterampilan Bidai — dr. Siti Aminah, M.Kes / Lab. L.3.18</li>
                  <li>Seminar Proposal / Prof. Dr. Andi Pratama / L.3.1</li>
                </ul>
              </div>

              <button
                type="button"
                onClick={() => setSubTab('simulasi')}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-[#0B3B6E] hover:bg-[#082D54] text-white text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Coba Uji Cek Tabrakan Dosen Sekarang</span>
              </button>
            </section>
          ) : (
            <section className="bg-white border border-slate-200 rounded-lg p-6 flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <h2 className="text-sm font-bold text-slate-900">
                  Tidak ada tabrakan dosen terdeteksi
                </h2>
                <p className="text-xs text-slate-600">
                  Seluruh {uniqueLecturers.length} dosen yang terbaca di jadwal tidak memiliki sesi mengajar yang beririsan pada jam dan tanggal yang sama.
                </p>
              </div>
            </section>
          )}
        </div>
      )}

      {/* Tab 2: Tabrakan Ruang */}
      {subTab === 'ruang' && (
        <section className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100">
          {filteredRoomConflicts.length === 0 ? (
            <div className="p-6 flex items-center gap-3 text-sm text-slate-700">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" aria-hidden="true" />
              <span>Tidak ada irisan ruang yang cocok dengan pencarian.</span>
            </div>
          ) : (
            filteredRoomConflicts.map((cf) => (
              <div key={cf.key} className="p-5 space-y-2.5">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" aria-hidden="true" />
                  <span className="font-mono font-bold text-amber-800">{cf.room}</span>
                  <span aria-hidden="true" className="text-slate-300">·</span>
                  <span className="font-medium text-slate-800">
                    {cf.dayName}, {cf.dateLabel}
                  </span>
                  <span aria-hidden="true" className="text-slate-300">·</span>
                  <span className="font-mono tabular-nums text-slate-700">
                    Irisan {cf.timeSlot} WIB
                  </span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {cf.events.map((ev) => {
                    const meta = COHORT_MAP[ev.cohort];
                    return (
                      <button
                        key={ev.id}
                        type="button"
                        onClick={() => onSelectEvent(ev)}
                        className="text-left p-3 rounded-md border border-slate-200 hover:bg-slate-50 transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-2 text-xs">
                          <span className={`font-semibold ${meta.badgeTextClass}`}>
                            {ev.cohortLabel}
                          </span>
                          <span aria-hidden="true" className="text-slate-300">·</span>
                          <span className="font-mono tabular-nums text-slate-600">
                            {ev.timeSlot}
                          </span>
                        </div>
                        <div className="text-xs text-slate-800 mt-1 line-clamp-2">
                          {ev.rawText}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </section>
      )}

      {/* Tab 3: Interactive Read-Only Lecturer Collision Simulator */}
      {subTab === 'simulasi' && (
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 items-start">
          <form
            onSubmit={handleAddDraft}
            className="lg:col-span-2 bg-white border border-slate-200 rounded-lg p-5 space-y-4"
          >
            <div className="space-y-1">
              <h2 className="text-base font-bold text-slate-900">
                Uji Jadwal Dosen (Sementara)
              </h2>
              <p className="text-xs text-slate-500">
                Tambahkan 2 atau lebih rencana mengajar untuk mengecek tabrakan lintas angkatan. Data ini bersifat simulasi dan tidak mengubah jadwal resmi.
              </p>
            </div>

            {draftError && (
              <div className="px-3 py-2 rounded-md bg-red-50 border border-red-200 text-xs text-red-800">
                {draftError}
              </div>
            )}

            <div className="space-y-3">
              <div>
                <label
                  htmlFor="draft-lecturer"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Nama Dosen
                </label>
                <input
                  id="draft-lecturer"
                  type="text"
                  value={draftLecturer}
                  onChange={(e) => setDraftLecturer(e.target.value)}
                  placeholder="Contoh: dr. Budi Santoso, Sp.PD"
                  list="detected-lecturers-list"
                  className="w-full h-9 px-3 rounded-md border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B3B6E]/25"
                />
                {uniqueLecturers.length > 0 && (
                  <datalist id="detected-lecturers-list">
                    {uniqueLecturers.map((name) => (
                      <option key={name} value={name} />
                    ))}
                  </datalist>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="draft-cohort"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Angkatan / Kelas
                  </label>
                  <select
                    id="draft-cohort"
                    value={draftCohort}
                    onChange={(e) => setDraftCohort(e.target.value as CohortId)}
                    className="w-full h-9 px-2.5 rounded-md border border-slate-300 bg-white text-xs text-slate-900"
                  >
                    {COHORT_LIST.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="draft-date"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Tanggal
                  </label>
                  <input
                    id="draft-date"
                    type="date"
                    value={draftDate}
                    onChange={(e) => setDraftDate(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-md border border-slate-300 bg-white text-xs text-slate-900 tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="draft-start"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Jam Mulai
                  </label>
                  <select
                    id="draft-start"
                    value={draftStart}
                    onChange={(e) => setDraftStart(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-md border border-slate-300 bg-white text-xs font-mono text-slate-900"
                  >
                    {TIME_OPTIONS.slice(0, -1).map((t) => (
                      <option key={t} value={t}>
                        {t.replace(':', '.')} WIB
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="draft-end"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Jam Selesai
                  </label>
                  <select
                    id="draft-end"
                    value={draftEnd}
                    onChange={(e) => setDraftEnd(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-md border border-slate-300 bg-white text-xs font-mono text-slate-900"
                  >
                    {TIME_OPTIONS.slice(1).map((t) => (
                      <option key={t} value={t}>
                        {t.replace(':', '.')} WIB
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label
                  htmlFor="draft-activity"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Kegiatan / Mata Kuliah (opsional)
                </label>
                <input
                  id="draft-activity"
                  type="text"
                  value={draftActivity}
                  onChange={(e) => setDraftActivity(e.target.value)}
                  placeholder="Contoh: Kuliah Pengantar / L.4.3"
                  className="w-full h-9 px-3 rounded-md border border-slate-300 bg-white text-xs text-slate-900"
                />
              </div>
            </div>

            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-md bg-[#0B3B6E] hover:bg-[#082D54] text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Tambahkan ke Daftar Cek</span>
            </button>
          </form>

          <div className="lg:col-span-3 space-y-5">
            {/* Result banner */}
            <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {draftConflicts.length > 0 ? (
                    <AlertTriangle className="w-4 h-4 text-red-600" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" aria-hidden="true" />
                  )}
                  <h3 className="text-sm font-bold text-slate-900">
                    {drafts.length === 0
                      ? 'Belum ada sesi uji ditambahkan'
                      : draftConflicts.length > 0
                      ? `Terdeteksi ${draftConflicts.length} tabrakan dosen!`
                      : 'Aman — tidak ada tabrakan dosen'}
                  </h3>
                </div>
                {drafts.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setDrafts([])}
                    className="text-xs font-medium text-slate-500 hover:text-red-700 cursor-pointer"
                  >
                    Kosongkan
                  </button>
                )}
              </div>

              {draftConflicts.length > 0 ? (
                <div className="divide-y divide-slate-100">
                  {draftConflicts.map((cf) => (
                    <div key={cf.key} className="p-4 space-y-2 bg-red-50/35">
                      <div className="flex flex-wrap items-center gap-x-2 text-xs">
                        <span className="font-bold text-red-800">{cf.lecturer}</span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className="text-slate-700">{formatIsoId(cf.dateIso)}</span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className="font-mono font-semibold text-red-700">
                          Irisan {cf.overlapRange} WIB
                        </span>
                        {cf.isCrossCohort && (
                          <>
                            <span aria-hidden="true" className="text-slate-300">·</span>
                            <span className="font-semibold text-red-700">Lintas Angkatan</span>
                          </>
                        )}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {cf.entries.map((item, idx) => (
                          <div
                            key={`${cf.key}-${idx}`}
                            className="p-2.5 rounded-md bg-white border border-red-200 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className={`font-semibold ${COHORT_MAP[item.cohort].badgeTextClass}`}>
                                {item.cohortLabel}
                              </span>
                              <span className="text-[11px] text-slate-500">{item.source}</span>
                            </div>
                            <div className="font-mono text-[11px] text-slate-600 mt-0.5 tabular-nums">
                              {item.timeSlot} WIB
                            </div>
                            <div className="text-slate-800 mt-0.5">{item.activity}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              ) : drafts.length > 0 ? (
                <div className="p-4 text-xs text-slate-600">
                  Tidak ada nama dosen yang saling bertabrakan di antara daftar uji maupun terhadap jadwal resmi.
                </div>
              ) : (
                <div className="p-5 text-xs text-slate-500 leading-relaxed">
                  Contoh cepat: tambahkan <strong>dr. Andi, Sp.PD</strong> untuk{' '}
                  <strong>Angkatan 2026</strong> jam <strong>07.00–08.40</strong>, lalu tambahkan nama yang sama untuk{' '}
                  <strong>Angkatan 2025</strong> jam <strong>07.50–09.30</strong> di tanggal yang sama.
                </div>
              )}
            </section>

            {/* Draft entries table */}
            {drafts.length > 0 && (
              <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-5 py-3 border-b border-slate-200 text-xs font-semibold text-slate-700">
                  Daftar Sesi Uji ({drafts.length})
                </div>
                <div className="divide-y divide-slate-100">
                  {drafts.map((d) => (
                    <div
                      key={d.id}
                      className="px-5 py-3 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">
                          {d.lecturer}{' '}
                          <span className="font-normal text-slate-400">·</span>{' '}
                          <span className={COHORT_MAP[d.cohort].badgeTextClass}>
                            {COHORT_MAP[d.cohort].label}
                          </span>
                        </div>
                        <div className="text-slate-600 mt-0.5 tabular-nums">
                          {formatIsoId(d.dateIso)} ·{' '}
                          <span className="font-mono">
                            {d.startTime.replace(':', '.')}-{d.endTime.replace(':', '.')} WIB
                          </span>{' '}
                          · {d.activity}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveDraft(d.id)}
                        aria-label={`Hapus sesi ${d.lecturer}`}
                        className="p-1.5 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
