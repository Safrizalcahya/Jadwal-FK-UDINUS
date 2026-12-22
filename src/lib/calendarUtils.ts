import type { ScheduleEvent } from './scheduleTypes.ts';

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function foldIcsLine(line: string): string {
  const maxLen = 74;
  if (line.length <= maxLen) return line;
  const parts: string[] = [];
  let remaining = line;
  while (remaining.length > maxLen) {
    parts.push(remaining.slice(0, maxLen));
    remaining = ' ' + remaining.slice(maxLen);
  }
  if (remaining.length > 0) parts.push(remaining);
  return parts.join('\r\n');
}

function toIcsLocalDateTime(dateIso: string, hhmm: string): string {
  const d = dateIso.replace(/-/g, '');
  const t = hhmm.replace(':', '') + '00';
  return `${d}T${t}`;
}

function toIcsUtcStamp(date: Date = new Date()): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

/**
 * Generates an RFC 5545 compliant .ics calendar string for Google Calendar,
 * Apple Calendar, and Outlook subscriptions. Uses Asia/Jakarta (WIB) VTIMEZONE.
 */
export function buildIcsCalendar(
  events: ScheduleEvent[],
  calendarName: string,
  sequence = 1,
  description = 'Jadwal Perkuliahan, Ujian, dan Penggunaan Gedung L Fakultas Kedokteran Universitas Dian Nuswantoro'
): string {
  const dtStamp = toIcsUtcStamp();
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//FK Udinus//Jadwal Gedung L//ID',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcsText(calendarName)}`,
    `X-WR-CALDESC:${escapeIcsText(description)}`,
    'X-WR-TIMEZONE:Asia/Jakarta',
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
    'BEGIN:VTIMEZONE',
    'TZID:Asia/Jakarta',
    'BEGIN:STANDARD',
    'DTSTART:19700101T000000',
    'TZOFFSETFROM:+0700',
    'TZOFFSETTO:+0700',
    'TZNAME:WIB',
    'END:STANDARD',
    'END:VTIMEZONE',
  ];

  for (const ev of events) {
    const startDt = toIcsLocalDateTime(ev.dateIso, ev.startTime);
    const endDt = toIcsLocalDateTime(ev.dateIso, ev.endTime);
    const location = ev.locationRaw
      ? ev.locationRaw.toLowerCase().includes('online')
        ? 'Online'
        : `Gedung L FK Udinus — ${ev.locationRaw}`
      : 'Gedung L FK Udinus';
    const summaryPrefix = ev.category === 'Libur' ? '' : `[${ev.cohortLabel}] `;
    const summary = `${summaryPrefix}${ev.title}`;
    const descParts = [
      `Angkatan / Kelompok: ${ev.cohortLabel}`,
      `Blok: ${ev.blockTitle}`,
      `Kategori: ${ev.category}`,
      `Waktu: ${ev.dayName}, ${ev.dateLabel} · ${ev.timeSlot} WIB`,
      `Sumber: ${ev.rawText}`,
    ];
    if (ev.note) descParts.push(`Catatan: ${ev.note}`);

    lines.push('BEGIN:VEVENT');
    lines.push(foldIcsLine(`UID:${ev.uid}`));
    lines.push(`DTSTAMP:${dtStamp}`);
    lines.push(`SEQUENCE:${sequence}`);
    lines.push(`DTSTART;TZID=Asia/Jakarta:${startDt}`);
    lines.push(`DTEND;TZID=Asia/Jakarta:${endDt}`);
    lines.push(foldIcsLine(`SUMMARY:${escapeIcsText(summary)}`));
    lines.push(foldIcsLine(`LOCATION:${escapeIcsText(location)}`));
    lines.push(foldIcsLine(`DESCRIPTION:${escapeIcsText(descParts.join('\n'))}`));
    lines.push(`CATEGORIES:${escapeIcsText(ev.category)}`);
    lines.push('STATUS:CONFIRMED');
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

export function buildGoogleCalendarLink(ev: ScheduleEvent): string {
  const startDt = toIcsLocalDateTime(ev.dateIso, ev.startTime);
  const endDt = toIcsLocalDateTime(ev.dateIso, ev.endTime);
  const location = ev.locationRaw
    ? ev.locationRaw.toLowerCase().includes('online')
      ? 'Online'
      : `Gedung L FK Udinus, ${ev.locationRaw}`
    : 'Gedung L FK Udinus';

  const summaryPrefix = ev.category === 'Libur' ? '' : `[${ev.cohortLabel}] `;
  const details = [
    `Kelompok: ${ev.cohortLabel}`,
    `Blok: ${ev.blockTitle}`,
    `Kategori: ${ev.category}`,
    `Lokasi: ${ev.locationRaw || 'Gedung L FK Udinus'}`,
    '',
    `Teks jadwal asli: ${ev.rawText}`,
  ].join('\n');

  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: `${summaryPrefix}${ev.title}`,
    dates: `${startDt}/${endDt}`,
    ctz: 'Asia/Jakarta',
    location,
    details,
  });

  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

export function triggerIcsDownload(icsContent: string, filename: string): void {
  const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
