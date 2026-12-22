import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { buildIcsCalendar } from './src/lib/calendarUtils.ts';
import {
  computeScheduleDiff,
  mergeCohortEventsIntoSchedule,
  parseMasterScheduleCsv,
  parseSingleCohortCsv,
} from './src/lib/scheduleParser.ts';
import {
  COHORT_MAP,
  type CohortId,
  type ParsedSchedule,
  type ScheduleApiResponse,
  type ScheduleEvent,
  type SheetSourceConfig,
  type SyncLogEntry,
} from './src/lib/scheduleTypes.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const ORIGINAL_CSV_PATH = path.resolve(
  __dirname,
  'public/assets/aistudio/SIMULASI_JADWAL_PENGGUNAAN_GEDUNG_L_820bdb1a'
);
const DATA_DIR = path.resolve(__dirname, 'data');
const STATE_PATH = path.resolve(DATA_DIR, 'schedule-state.json');

interface PersistedState {
  sequence: number;
  lastSyncedAt: string;
  sourceLabel: string;
  sourceConfig: SheetSourceConfig;
  schedule: ParsedSchedule;
  logs: SyncLogEntry[];
}

function loadOriginalCsv(): string {
  if (!fs.existsSync(ORIGINAL_CSV_PATH)) {
    throw new Error('Berkas simulasi jadwal Gedung L tidak ditemukan.');
  }
  return fs.readFileSync(ORIGINAL_CSV_PATH, 'utf-8');
}

function createInitialState(): PersistedState {
  const csv = loadOriginalCsv();
  const schedule = parseMasterScheduleCsv(csv);
  const now = new Date().toISOString();
  return {
    sequence: 1,
    lastSyncedAt: now,
    sourceLabel: 'SIMULASI_JADWAL_PENGGUNAAN_GEDUNG_L (Berkas Asli)',
    sourceConfig: {
      mode: 'master',
      masterUrl: '',
      cohortUrls: {
        '2026': '',
        '2025': '',
        '2024': '',
        '2023': '',
      },
    },
    schedule,
    logs: [
      {
        id: `init-${Date.now()}`,
        timestamp: now,
        sourceType: 'original',
        sourceLabel: 'SIMULASI_JADWAL_PENGGUNAAN_GEDUNG_L',
        sequence: 1,
        addedCount: schedule.events.length,
        modifiedCount: 0,
        removedCount: 0,
        totalEvents: schedule.events.length,
        changes: [],
      },
    ],
  };
}

function loadState(): PersistedState {
  try {
    if (fs.existsSync(STATE_PATH)) {
      const raw = fs.readFileSync(STATE_PATH, 'utf-8');
      const parsed = JSON.parse(raw) as PersistedState;
      if (parsed?.schedule?.events && Array.isArray(parsed.schedule.events)) {
        return parsed;
      }
    }
  } catch (err) {
    console.warn('Gagal membaca schedule-state.json, memuat ulang berkas asli:', err);
  }
  const initial = createInitialState();
  saveState(initial);
  return initial;
}

function saveState(state: PersistedState): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2), 'utf-8');
  } catch (err) {
    console.error('Gagal menyimpan schedule-state.json:', err);
  }
}

/**
 * Validates and normalizes Google Sheets URLs into direct CSV export endpoints.
 * Restricts host strictly to docs.google.com to prevent SSRF.
 */
function normalizeGoogleSheetCsvUrl(input: string): string {
  const trimmed = input.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Format URL tidak valid. Gunakan tautan https://docs.google.com/spreadsheets/...');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Hanya tautan HTTPS yang diizinkan.');
  }

  if (parsed.hostname !== 'docs.google.com') {
    throw new Error(
      'Tautan harus berasal dari Google Sheets (https://docs.google.com/spreadsheets/...).'
    );
  }

  if (!parsed.pathname.startsWith('/spreadsheets/')) {
    throw new Error('Path tautan bukan merupakan dokumen Google Sheets.');
  }

  // Already a direct CSV export link
  if (
    parsed.searchParams.get('format') === 'csv' ||
    parsed.searchParams.get('output') === 'csv'
  ) {
    return parsed.toString();
  }

  // Published to web link: /spreadsheets/d/e/<pubId>/pubhtml
  const pubMatch = parsed.pathname.match(/^\/spreadsheets\/d\/e\/([A-Za-z0-9_-]+)\/pub/);
  if (pubMatch) {
    const pubId = pubMatch[1];
    const gid = parsed.searchParams.get('gid');
    const url = new URL(`https://docs.google.com/spreadsheets/d/e/${pubId}/pub`);
    if (gid) url.searchParams.set('gid', gid);
    url.searchParams.set('single', 'true');
    url.searchParams.set('output', 'csv');
    return url.toString();
  }

  // Standard edit/view link: /spreadsheets/d/<id>/edit#gid=123
  const docMatch = parsed.pathname.match(/^\/spreadsheets\/d\/([A-Za-z0-9_-]+)/);
  if (docMatch) {
    const docId = docMatch[1];
    let gid = parsed.searchParams.get('gid');
    if (!gid && parsed.hash) {
      const hashGid = parsed.hash.match(/gid=(\d+)/);
      if (hashGid) gid = hashGid[1];
    }
    const url = new URL(`https://docs.google.com/spreadsheets/d/${docId}/export`);
    url.searchParams.set('format', 'csv');
    if (gid) url.searchParams.set('gid', gid);
    return url.toString();
  }

  throw new Error(
    'Tidak dapat mengenali tautan Google Sheets. Pastikan menggunakan tautan berbagi atau tautan "Publikasikan ke web" (CSV).'
  );
}

async function fetchGoogleSheetCsv(rawUrl: string): Promise<string> {
  const csvUrl = normalizeGoogleSheetCsvUrl(rawUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(csvUrl, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        Accept: 'text/csv,text/plain;q=0.9,*/*;q=0.1',
      },
    });
    if (!response.ok) {
      throw new Error(
        `Google Sheets mengembalikan status ${response.status}. Pastikan akses tautan sudah diset ke "Siapa saja yang memiliki tautan dapat melihat" atau sudah dipublikasikan ke web (CSV).`
      );
    }
    const text = await response.text();
    if (/^\s*<!doctype html/i.test(text) || /<html/i.test(text.slice(0, 300))) {
      throw new Error(
        'Tautan mengembalikan halaman HTML, bukan data CSV. Pastikan spreadsheet bersifat publik atau gunakan opsi File → Bagikan → Publikasikan ke web → CSV.'
      );
    }
    return text;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Waktu permintaan ke Google Sheets habis. Silakan coba lagi.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function isValidCohortFilter(value: string): value is CohortId {
  return value in COHORT_MAP;
}

async function startServer() {
  let state = loadState();
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  const buildApiResponse = (): ScheduleApiResponse => ({
    sequence: state.sequence,
    lastSyncedAt: state.lastSyncedAt,
    sourceLabel: state.sourceLabel,
    sourceConfig: state.sourceConfig,
    schedule: state.schedule,
    logs: state.logs.slice(0, 20),
  });

  app.get('/api/schedule', (_req: Request, res: Response) => {
    res.json(buildApiResponse());
  });

  app.get('/api/calendar.ics', (req: Request, res: Response) => {
    const cohortParam = String(req.query.cohort ?? 'all').trim();
    const categoryParam = String(req.query.category ?? 'all').trim();
    const searchParam = String(req.query.q ?? '').trim().toLowerCase();

    let events: ScheduleEvent[] = state.schedule.events;
    let calName = 'Jadwal FK Udinus — Gedung L (Semua)';

    if (cohortParam !== 'all') {
      if (cohortParam === 'mahasiswa') {
        events = events.filter((e) => ['2026', '2025', '2024', '2023'].includes(e.cohort));
        calName = 'Jadwal FK Udinus — Mahasiswa (2023–2026)';
      } else if (isValidCohortFilter(cohortParam)) {
        events = events.filter((e) => e.cohort === cohortParam);
        calName = `Jadwal FK Udinus — ${COHORT_MAP[cohortParam].label}`;
      } else {
        res.status(400).json({ error: 'Parameter cohort tidak valid.' });
        return;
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

    const ics = buildIcsCalendar(events, calName, state.sequence);
    const filenameSlug = cohortParam.replace(/[^a-zA-Z0-9_-]/g, '');
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="jadwal-fk-udinus-${filenameSlug || 'all'}.ics"`
    );
    res.setHeader('Cache-Control', 'no-cache, max-age=0, must-revalidate');
    res.send(ics);
  });

  app.post('/api/sync/master-csv', (req: Request, res: Response) => {
    const csvText = typeof req.body?.csvText === 'string' ? req.body.csvText : '';
    const label =
      typeof req.body?.label === 'string' && req.body.label.trim()
        ? req.body.label.trim().slice(0, 120)
        : 'Unggah CSV Manual';

    if (!csvText.trim()) {
      res.status(400).json({ error: 'Isi CSV kosong. Tempel atau unggah berkas CSV terlebih dahulu.' });
      return;
    }

    const parsed = parseMasterScheduleCsv(csvText);
    if (parsed.events.length === 0) {
      res.status(400).json({
        error:
          'Tidak ditemukan baris jadwal yang valid pada CSV. Pastikan format kolom mengikuti template Gedung L (Tanggal, Jam, Angkatan 2026–2023, Koas).',
      });
      return;
    }

    const changes = computeScheduleDiff(state.schedule.events, parsed.events);
    const addedCount = changes.filter((c) => c.kind === 'added').length;
    const modifiedCount = changes.filter((c) => c.kind === 'modified').length;
    const removedCount = changes.filter((c) => c.kind === 'removed').length;
    const nextSeq = changes.length > 0 ? state.sequence + 1 : state.sequence;
    const now = new Date().toISOString();

    state = {
      sequence: nextSeq,
      lastSyncedAt: now,
      sourceLabel: label,
      sourceConfig: state.sourceConfig,
      schedule: parsed,
      logs: [
        {
          id: `sync-${Date.now()}`,
          timestamp: now,
          sourceType: 'manual-csv' as const,
          sourceLabel: label,
          sequence: nextSeq,
          addedCount,
          modifiedCount,
          removedCount,
          totalEvents: parsed.events.length,
          changes: changes.slice(0, 50),
        },
        ...state.logs,
      ].slice(0, 30),
    };
    saveState(state);
    res.json(buildApiResponse());
  });

  app.post('/api/sync/sheet-url', async (req: Request, res: Response) => {
    const mode = req.body?.mode === 'per-cohort' ? 'per-cohort' : 'master';

    try {
      if (mode === 'master') {
        const masterUrl = typeof req.body?.masterUrl === 'string' ? req.body.masterUrl.trim() : '';
        if (!masterUrl) {
          res.status(400).json({ error: 'Masukkan tautan Google Sheets master terlebih dahulu.' });
          return;
        }
        const csvText = await fetchGoogleSheetCsv(masterUrl);
        const parsed = parseMasterScheduleCsv(csvText);
        if (parsed.events.length === 0) {
          res.status(400).json({
            error:
              'Data CSV berhasil diunduh, namun tidak ada jadwal yang cocok dengan format kolom Gedung L.',
          });
          return;
        }

        const changes = computeScheduleDiff(state.schedule.events, parsed.events);
        const addedCount = changes.filter((c) => c.kind === 'added').length;
        const modifiedCount = changes.filter((c) => c.kind === 'modified').length;
        const removedCount = changes.filter((c) => c.kind === 'removed').length;
        const nextSeq = changes.length > 0 ? state.sequence + 1 : state.sequence;
        const now = new Date().toISOString();

        state = {
          sequence: nextSeq,
          lastSyncedAt: now,
          sourceLabel: 'Google Sheets (Master Gedung L)',
          sourceConfig: {
            ...state.sourceConfig,
            mode: 'master',
            masterUrl,
          },
          schedule: parsed,
          logs: [
            {
              id: `gs-master-${Date.now()}`,
              timestamp: now,
              sourceType: 'master-url' as const,
              sourceLabel: 'Google Sheets Master',
              sequence: nextSeq,
              addedCount,
              modifiedCount,
              removedCount,
              totalEvents: parsed.events.length,
              changes: changes.slice(0, 50),
            },
            ...state.logs,
          ].slice(0, 30),
        };
        saveState(state);
        res.json(buildApiResponse());
        return;
      }

      // Per-cohort mode (4 separate sheets: 2026, 2025, 2024, 2023)
      const incoming = (req.body?.cohortUrls ?? {}) as Record<string, string>;
      const targetCohorts: ('2026' | '2025' | '2024' | '2023')[] = ['2026', '2025', '2024', '2023'];
      const cleanedUrls: Record<'2026' | '2025' | '2024' | '2023', string> = {
        '2026': String(incoming['2026'] ?? '').trim(),
        '2025': String(incoming['2025'] ?? '').trim(),
        '2024': String(incoming['2024'] ?? '').trim(),
        '2023': String(incoming['2023'] ?? '').trim(),
      };

      const provided = targetCohorts.filter((c) => cleanedUrls[c].length > 0);
      if (provided.length === 0) {
        res.status(400).json({
          error: 'Isi minimal satu tautan sheet (Angkatan 2026, 2025, 2024, atau 2023).',
        });
        return;
      }

      const overrides: Partial<Record<CohortId, ScheduleEvent[]>> = {};
      for (const c of provided) {
        const csvText = await fetchGoogleSheetCsv(cleanedUrls[c]);
        overrides[c] = parseSingleCohortCsv(csvText, c);
      }

      const merged = mergeCohortEventsIntoSchedule(state.schedule, overrides);
      const changes = computeScheduleDiff(state.schedule.events, merged.events);
      const addedCount = changes.filter((c) => c.kind === 'added').length;
      const modifiedCount = changes.filter((c) => c.kind === 'modified').length;
      const removedCount = changes.filter((c) => c.kind === 'removed').length;
      const nextSeq = changes.length > 0 ? state.sequence + 1 : state.sequence;
      const now = new Date().toISOString();

      state = {
        sequence: nextSeq,
        lastSyncedAt: now,
        sourceLabel: `Google Sheets (${provided.map((c) => `Akt ${c}`).join(', ')})`,
        sourceConfig: {
          ...state.sourceConfig,
          mode: 'per-cohort',
          cohortUrls: cleanedUrls,
        },
        schedule: merged,
        logs: [
          {
            id: `gs-4-${Date.now()}`,
            timestamp: now,
            sourceType: 'sheets-4' as const,
            sourceLabel: `4 Sheet Angkatan (${provided.join(', ')})`,
            sequence: nextSeq,
            addedCount,
            modifiedCount,
            removedCount,
            totalEvents: merged.events.length,
            changes: changes.slice(0, 50),
          },
          ...state.logs,
        ].slice(0, 30),
      };
      saveState(state);
      res.json(buildApiResponse());
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menyinkronkan tautan Google Sheets.';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/sync/reset', (_req: Request, res: Response) => {
    const csv = loadOriginalCsv();
    const parsed = parseMasterScheduleCsv(csv);
    const changes = computeScheduleDiff(state.schedule.events, parsed.events);
    const addedCount = changes.filter((c) => c.kind === 'added').length;
    const modifiedCount = changes.filter((c) => c.kind === 'modified').length;
    const removedCount = changes.filter((c) => c.kind === 'removed').length;
    const nextSeq = changes.length > 0 ? state.sequence + 1 : state.sequence;
    const now = new Date().toISOString();

    state = {
      sequence: nextSeq,
      lastSyncedAt: now,
      sourceLabel: 'SIMULASI_JADWAL_PENGGUNAAN_GEDUNG_L (Berkas Asli)',
      sourceConfig: {
        mode: 'master',
        masterUrl: '',
        cohortUrls: {
          '2026': '',
          '2025': '',
          '2024': '',
          '2023': '',
        },
      },
      schedule: parsed,
      logs: [
        {
          id: `reset-${Date.now()}`,
          timestamp: now,
          sourceType: 'reset' as const,
          sourceLabel: 'Pulihkan ke Data Asli',
          sequence: nextSeq,
          addedCount,
          modifiedCount,
          removedCount,
          totalEvents: parsed.events.length,
          changes: changes.slice(0, 50),
        },
        ...state.logs,
      ].slice(0, 30),
    };
    saveState(state);
    res.json(buildApiResponse());
  });

  // Vite dev middleware or static dist serving
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server Jadwal FK Udinus aktif di http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Gagal menjalankan server:', err);
  process.exit(1);
});
