import fs from 'fs';
import path from 'path';
import { buildIcsCalendar } from '../../src/lib/calendarUtils.ts';
import { parseMasterScheduleCsv } from '../../src/lib/scheduleParser.ts';
import { COHORT_MAP, type CohortId, type ScheduleEvent } from '../../src/lib/scheduleTypes.ts';

interface NetlifyEvent {
  queryStringParameters?: Record<string, string | undefined>;
}

interface NetlifyResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

function isValidCohort(value: string): value is CohortId {
  return value in COHORT_MAP;
}

export async function handler(event: NetlifyEvent): Promise<NetlifyResponse> {
  try {
    const csvPath = path.resolve(
      process.cwd(),
      'public/assets/aistudio/SIMULASI_JADWAL_PENGGUNAAN_GEDUNG_L_820bdb1a'
    );
    const csv = fs.readFileSync(csvPath, 'utf-8');
    const schedule = parseMasterScheduleCsv(csv);

    const params = event.queryStringParameters ?? {};
    const cohortParam = String(params.cohort ?? 'all').trim();
    const categoryParam = String(params.category ?? 'all').trim();
    const searchParam = String(params.q ?? '').trim().toLowerCase();

    let events: ScheduleEvent[] = schedule.events;
    let calName = 'Jadwal FK Udinus — Gedung L (Semua)';

    if (cohortParam !== 'all') {
      if (cohortParam === 'mahasiswa') {
        events = events.filter((e) => ['2026', '2025', '2024', '2023'].includes(e.cohort));
        calName = 'Jadwal FK Udinus — Mahasiswa (2023–2026)';
      } else if (isValidCohort(cohortParam)) {
        events = events.filter((e) => e.cohort === cohortParam);
        calName = `Jadwal FK Udinus — ${COHORT_MAP[cohortParam].label}`;
      } else {
        return {
          statusCode: 400,
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
          body: JSON.stringify({ error: 'Parameter cohort tidak valid.' }),
        };
      }
    }

    if (categoryParam !== 'all') {
      events = events.filter((e) => e.category.toLowerCase() === categoryParam.toLowerCase());
    }

    if (searchParam) {
      events = events.filter(
        (e) =>
          e.rawText.toLowerCase().includes(searchParam) ||
          e.blockTitle.toLowerCase().includes(searchParam) ||
          e.locationRaw.toLowerCase().includes(searchParam)
      );
    }

    const ics = buildIcsCalendar(events, calName, 1);
    const slug = cohortParam.replace(/[^a-zA-Z0-9_-]/g, '') || 'all';

    return {
      statusCode: 200,
      headers: {
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': `inline; filename="jadwal-fk-udinus-${slug}.ics"`,
        'Cache-Control': 'public, max-age=300',
      },
      body: ics,
    };
  } catch (err) {
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({
        error: err instanceof Error ? err.message : 'Gagal membuat feed kalender .ics.',
      }),
    };
  }
}
