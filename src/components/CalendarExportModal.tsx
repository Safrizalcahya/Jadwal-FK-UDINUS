import { Check, Copy, Download, ExternalLink, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { buildIcsCalendar, triggerIcsDownload } from '../lib/calendarUtils.ts';
import { COHORT_LIST, type ScheduleEvent } from '../lib/scheduleTypes.ts';

interface CalendarExportModalProps {
  open: boolean;
  onClose: () => void;
  events: ScheduleEvent[];
  sequence: number;
  initialCohort?: string;
}

const FEED_OPTIONS = [
  { id: 'all', label: 'Semua Jadwal Gedung L' },
  { id: 'mahasiswa', label: 'Semua Mahasiswa (2023–2026)' },
  ...COHORT_LIST.map((c) => ({ id: c.id, label: c.label })),
];

export function CalendarExportModal({
  open,
  onClose,
  events,
  sequence,
  initialCohort = 'all',
}: CalendarExportModalProps) {
  const [selected, setSelected] = useState(initialCohort);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setSelected(initialCohort);
  }, [initialCohort, open]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const feedUrl = `${origin}/api/calendar.ics?cohort=${encodeURIComponent(selected)}`;

  const filteredEvents = events.filter((e) => {
    if (selected === 'all') return true;
    if (selected === 'mahasiswa') return ['2026', '2025', '2024', '2023'].includes(e.cohort);
    return e.cohort === selected;
  });

  const selectedLabel = FEED_OPTIONS.find((o) => o.id === selected)?.label ?? 'Jadwal FK Udinus';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(feedUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback copy via textarea
      const ta = document.createElement('textarea');
      ta.value = feedUrl;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleDownload = () => {
    const ics = buildIcsCalendar(
      filteredEvents,
      `Jadwal FK Udinus — ${selectedLabel}`,
      sequence
    );
    triggerIcsDownload(ics, `jadwal-fk-udinus-${selected}.ics`);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
    >
      <div
        className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px]"
        onClick={onClose}
      />

      <div className="relative z-10 w-full max-w-lg bg-white rounded-lg border border-slate-200 shadow-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h2 id="export-modal-title" className="text-base font-bold text-slate-900">
              Ekspor & Langganan Google Calendar
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Pilih angkatan untuk mengunduh berkas .ics atau berlangganan pembaruan otomatis.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup dialog ekspor"
            className="p-2 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-6 py-5 space-y-5">
          <div>
            <label
              htmlFor="export-cohort-select"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              Pilih Kelompok / Angkatan
            </label>
            <select
              id="export-cohort-select"
              value={selected}
              onChange={(e) => setSelected(e.target.value)}
              className="w-full h-10 px-3 rounded-md border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B3B6E]/30 focus:border-[#0B3B6E]"
            >
              {FEED_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
            <p className="text-xs text-slate-500 mt-1.5 tabular-nums">
              {filteredEvents.length} agenda akan disertakan · Revisi feed #{sequence} · Zona waktu WIB (Asia/Jakarta)
            </p>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-700">
              URL Langganan Kalender Otomatis (.ics)
            </div>
            <div className="flex items-stretch gap-2">
              <input
                type="text"
                readOnly
                value={feedUrl}
                className="flex-1 min-w-0 h-10 px-3 rounded-md border border-slate-200 bg-slate-50 font-mono text-xs text-slate-700 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 px-4 h-10 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Disalin</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Salin URL</span>
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="rounded-md bg-slate-50 border border-slate-200 p-4 space-y-2 text-xs text-slate-600 leading-relaxed">
            <div className="font-semibold text-slate-800">
              Cara sinkronisasi otomatis di Google Calendar:
            </div>
            <ol className="list-decimal list-inside space-y-1">
              <li>Salin URL langganan di atas.</li>
              <li>
                Buka Google Calendar → di panel kiri klik <strong>+</strong> pada{' '}
                <em>Kalender lain</em> → pilih <strong>Dari URL</strong>.
              </li>
              <li>
                Tempel URL lalu klik <strong>Tambahkan kalender</strong>. Setiap perubahan pada jadwal akan otomatis memperbarui kalender mahasiswa.
              </li>
            </ol>
          </div>
        </div>

        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
          <a
            href="https://calendar.google.com/calendar/u/0/r/settings/addbyurl"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0B3B6E] hover:underline whitespace-nowrap"
          >
            <span>Buka Google Calendar</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-200/70 rounded-md cursor-pointer"
            >
              Tutup
            </button>
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#0B3B6E] hover:bg-[#082D54] rounded-md cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Unduh .ics</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
