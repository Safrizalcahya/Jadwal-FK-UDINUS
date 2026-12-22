import { Calendar, Clock, Download, ExternalLink, FileText, MapPin, User, X } from 'lucide-react';
import { useEffect } from 'react';
import {
  buildGoogleCalendarLink,
  buildIcsCalendar,
  triggerIcsDownload,
} from '../lib/calendarUtils.ts';
import { COHORT_MAP, type ScheduleEvent } from '../lib/scheduleTypes.ts';

interface EventDetailDrawerProps {
  event: ScheduleEvent | null;
  sequence: number;
  onClose: () => void;
}

export function EventDetailDrawer({ event, sequence, onClose }: EventDetailDrawerProps) {
  useEffect(() => {
    if (!event) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [event, onClose]);

  if (!event) return null;

  const cohort = COHORT_MAP[event.cohort];
  const gcalUrl = buildGoogleCalendarLink(event);

  const handleDownloadSingleIcs = () => {
    const ics = buildIcsCalendar(
      [event],
      `${event.cohortLabel} — ${event.title}`,
      sequence
    );
    const slug = `${event.cohort}-${event.dateIso}-${event.startTime.replace(':', '')}`;
    triggerIcsDownload(ics, `fk-udinus-${slug}.ics`);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="event-detail-title"
    >
      <div
        className="fixed inset-0 bg-slate-900/35 backdrop-blur-[1px] transition-opacity"
        onClick={onClose}
      />

      <div className="relative z-10 w-full max-w-md bg-white border-l border-slate-200 h-full flex flex-col shadow-xl">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-xs text-slate-600 min-w-0">
            <span className={`font-semibold truncate ${cohort.badgeTextClass}`}>
              {event.cohortLabel}
            </span>
            <span aria-hidden="true">·</span>
            <span className="truncate">{event.category}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup detail jadwal"
            className="p-2 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-6 space-y-6">
          <div>
            <p className="text-xs font-medium text-slate-500 mb-1.5">
              {event.weekLabel}
            </p>
            <h2
              id="event-detail-title"
              className="text-xl font-bold text-slate-900 leading-snug"
            >
              {event.title}
            </h2>
          </div>

          <div className="border-t border-slate-100 pt-5 space-y-4 text-sm">
            <div className="flex items-start gap-3">
              <Calendar className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" aria-hidden="true" />
              <div>
                <div className="text-xs text-slate-500">Hari & Tanggal</div>
                <div className="font-medium text-slate-900">
                  {event.dayName}, {event.dateLabel}
                </div>
              </div>
            </div>

            <div className="flex items-start gap-3">
              <Clock className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" aria-hidden="true" />
              <div>
                <div className="text-xs text-slate-500">Waktu (WIB)</div>
                <div className="font-mono tabular-nums font-medium text-slate-900">
                  {event.timeSlot} WIB
                </div>
              </div>
            </div>

            <div className="flex items-start gap-3">
              <MapPin className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" aria-hidden="true" />
              <div>
                <div className="text-xs text-slate-500">Ruang / Lokasi</div>
                <div className="font-medium text-slate-900">
                  {event.locationRaw || 'Tidak tercantum di sel sumber'}
                </div>
                {event.roomTokens.length > 0 && (
                  <div className="text-xs text-slate-500 mt-1 font-mono">
                    {event.roomTokens.join(', ')}
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-start gap-3">
              <FileText className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <div className="text-xs text-slate-500">Blok / Konteks</div>
                <div className="font-medium text-slate-900 break-words">
                  {event.blockTitle}
                </div>
              </div>
            </div>

            {event.lecturers && event.lecturers.length > 0 && (
              <div className="flex items-start gap-3">
                <User className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <div className="text-xs text-slate-500">Dosen Terdeteksi</div>
                  <div className="font-medium text-slate-900 break-words">
                    {event.lecturers.join(', ')}
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="border-t border-slate-100 pt-5 space-y-2">
            <div className="text-xs font-medium text-slate-500">
              Teks asli dari spreadsheet (baris {event.sourceLine})
            </div>
            <div className="p-3 rounded-md bg-slate-50 border border-slate-200 text-xs text-slate-700 leading-relaxed break-words">
              {event.rawText}
            </div>
            {event.note && (
              <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                {event.note}
              </p>
            )}
          </div>
        </div>

        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50/70 space-y-2.5">
          <a
            href={gcalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-md bg-[#0B3B6E] hover:bg-[#082D54] text-white text-sm font-semibold transition-colors"
          >
            <ExternalLink className="w-4 h-4" aria-hidden="true" />
            <span>Tambah ke Google Calendar</span>
          </a>

          <button
            type="button"
            onClick={handleDownloadSingleIcs}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-md bg-white hover:bg-slate-50 text-slate-800 border border-slate-200 text-sm font-medium transition-colors cursor-pointer"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            <span>Unduh File .ics Agenda Ini</span>
          </button>
        </div>
      </div>
    </div>
  );
}
