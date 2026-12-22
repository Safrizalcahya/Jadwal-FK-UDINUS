import {
  computeScheduleDiff,
  mergeCohortEventsIntoSchedule,
  parseMasterScheduleCsv,
  parseSingleCohortCsv,
} from './scheduleParser.ts';
import type {
  CohortId,
  ScheduleApiResponse,
  ScheduleEvent,
  SheetSourceConfig,
} from './scheduleTypes.ts';

const ORIGINAL_CSV_URL = '/assets/aistudio/SIMULASI_JADWAL_PENGGUNAAN_GEDUNG_L_820bdb1a';
const LOCAL_STORAGE_KEY = 'fk_udinus_jadwal_static_state_v1';

function isApiUnavailable(res: Response): boolean {
  const ct = (res.headers.get('content-type') ?? '').toLowerCase();
  return (
    res.status === 404 ||
    res.status === 405 ||
    res.status === 501 ||
    (res.ok && !ct.includes('application/json'))
  );
}

function readLocalState(): ScheduleApiResponse | null {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ScheduleApiResponse;
    if (parsed?.schedule?.events && Array.isArray(parsed.schedule.events)) {
      return parsed;
    }
  } catch {
    // Ignore corrupted storage
  }
  return null;
}

function saveLocalState(state: ScheduleApiResponse): void {
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota errors
  }
}

function clearLocalState(): void {
  try {
    localStorage.removeItem(LOCAL_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

async function buildInitialFromBundledCsv(): Promise<ScheduleApiResponse> {
  const res = await fetch(ORIGINAL_CSV_URL);
  if (!res.ok) {
    throw new Error(`Berkas jadwal awal tidak ditemukan (status ${res.status}).`);
  }
  const csvText = await res.text();
  if (/^\s*<!doctype html/i.test(csvText)) {
    throw new Error('Berkas jadwal sumber tidak dapat dibaca.');
  }
  const schedule = parseMasterScheduleCsv(csvText);
  const now = new Date().toISOString();
  return {
    sequence: 1,
    lastSyncedAt: now,
    sourceLabel: 'SIMULASI_JADWAL_PENGGUNAAN_GEDUNG_L (Berkas Asli)',
    sourceConfig: {
      mode: 'master',
      masterUrl: '',
      cohortUrls: { '2026': '', '2025': '', '2024': '', '2023': '' },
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

function normalizeGoogleSheetCsvUrl(input: string): string {
  const trimmed = input.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Format URL tidak valid. Gunakan tautan https://docs.google.com/spreadsheets/...');
  }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'docs.google.com') {
    throw new Error('Tautan harus berasal dari Google Sheets (https://docs.google.com/spreadsheets/...).');
  }
  if (
    parsed.searchParams.get('format') === 'csv' ||
    parsed.searchParams.get('output') === 'csv'
  ) {
    return parsed.toString();
  }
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
    'Tidak dapat mengenali tautan Google Sheets. Gunakan tautan berbagi atau "Publikasikan ke web" (CSV).'
  );
}

async function fetchGoogleSheetCsvClient(rawUrl: string): Promise<string> {
  const csvUrl = normalizeGoogleSheetCsvUrl(rawUrl);
  const res = await fetch(csvUrl, {
    headers: { Accept: 'text/csv,text/plain;q=0.9,*/*;q=0.1' },
  });
  if (!res.ok) {
    throw new Error(
      `Google Sheets mengembalikan status ${res.status}. Pastikan akses diset publik atau sudah dipublikasikan ke web (CSV).`
    );
  }
  const text = await res.text();
  if (/^\s*<!doctype html/i.test(text) || /<html/i.test(text.slice(0, 300))) {
    throw new Error(
      'Tautan mengembalikan halaman HTML, bukan CSV. Pastikan menggunakan opsi File → Bagikan → Publikasikan ke web → CSV.'
    );
  }
  return text;
}

export async function loadScheduleData(): Promise<ScheduleApiResponse> {
  try {
    const res = await fetch('/api/schedule');
    if (res.ok && (res.headers.get('content-type') ?? '').toLowerCase().includes('application/json')) {
      return (await res.json()) as ScheduleApiResponse;
    }
    if (!isApiUnavailable(res)) {
      throw new Error(`Server mengembalikan status ${res.status}.`);
    }
  } catch (err) {
    // Fall through to bundled CSV fallback on static hosts / network failure
    if (err instanceof Error && err.message.startsWith('Server mengembalikan')) {
      throw err;
    }
  }

  const saved = readLocalState();
  if (saved) return saved;
  return buildInitialFromBundledCsv();
}

export async function syncMasterCsv(
  current: ScheduleApiResponse,
  csvText: string,
  label: string
): Promise<ScheduleApiResponse> {
  try {
    const res = await fetch('/api/sync/master-csv', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ csvText, label }),
    });
    if (!isApiUnavailable(res)) {
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Gagal memproses berkas CSV.');
      return json as ScheduleApiResponse;
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('CSV')) throw err;
  }

  // Client-side static fallback
  const parsed = parseMasterScheduleCsv(csvText);
  if (parsed.events.length === 0) {
    throw new Error(
      'Tidak ditemukan baris jadwal yang valid pada CSV. Pastikan format kolom mengikuti template Gedung L.'
    );
  }
  const changes = computeScheduleDiff(current.schedule.events, parsed.events);
  const addedCount = changes.filter((c) => c.kind === 'added').length;
  const modifiedCount = changes.filter((c) => c.kind === 'modified').length;
  const removedCount = changes.filter((c) => c.kind === 'removed').length;
  const nextSeq = changes.length > 0 ? current.sequence + 1 : current.sequence;
  const now = new Date().toISOString();

  const next: ScheduleApiResponse = {
    sequence: nextSeq,
    lastSyncedAt: now,
    sourceLabel: `${label} (Tersimpan di Browser)`,
    sourceConfig: current.sourceConfig,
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
      ...current.logs,
    ].slice(0, 30),
  };
  saveLocalState(next);
  return next;
}

export async function syncSheetUrl(
  current: ScheduleApiResponse,
  mode: 'master' | 'per-cohort',
  masterUrl: string,
  cohortUrls: SheetSourceConfig['cohortUrls']
): Promise<ScheduleApiResponse> {
  try {
    const res = await fetch('/api/sync/sheet-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode, masterUrl, cohortUrls }),
    });
    if (!isApiUnavailable(res)) {
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Gagal menyinkronkan Google Sheets.');
      return json as ScheduleApiResponse;
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('Google Sheets')) throw err;
  }

  // Client-side static fallback
  const now = new Date().toISOString();
  if (mode === 'master') {
    if (!masterUrl.trim()) {
      throw new Error('Masukkan tautan Google Sheets master terlebih dahulu.');
    }
    const csvText = await fetchGoogleSheetCsvClient(masterUrl);
    const parsed = parseMasterScheduleCsv(csvText);
    if (parsed.events.length === 0) {
      throw new Error('Data CSV berhasil diunduh, namun tidak ada jadwal yang cocok dengan format kolom Gedung L.');
    }
    const changes = computeScheduleDiff(current.schedule.events, parsed.events);
    const addedCount = changes.filter((c) => c.kind === 'added').length;
    const modifiedCount = changes.filter((c) => c.kind === 'modified').length;
    const removedCount = changes.filter((c) => c.kind === 'removed').length;
    const nextSeq = changes.length > 0 ? current.sequence + 1 : current.sequence;

    const next: ScheduleApiResponse = {
      sequence: nextSeq,
      lastSyncedAt: now,
      sourceLabel: 'Google Sheets Master (Tersimpan di Browser)',
      sourceConfig: { ...current.sourceConfig, mode: 'master', masterUrl },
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
        ...current.logs,
      ].slice(0, 30),
    };
    saveLocalState(next);
    return next;
  }

  const targetCohorts: ('2026' | '2025' | '2024' | '2023')[] = ['2026', '2025', '2024', '2023'];
  const provided = targetCohorts.filter((c) => cohortUrls[c].trim().length > 0);
  if (provided.length === 0) {
    throw new Error('Isi minimal satu tautan sheet (Angkatan 2026, 2025, 2024, atau 2023).');
  }

  const overrides: Partial<Record<CohortId, ScheduleEvent[]>> = {};
  for (const c of provided) {
    const csvText = await fetchGoogleSheetCsvClient(cohortUrls[c]);
    overrides[c] = parseSingleCohortCsv(csvText, c);
  }
  const merged = mergeCohortEventsIntoSchedule(current.schedule, overrides);
  const changes = computeScheduleDiff(current.schedule.events, merged.events);
  const addedCount = changes.filter((c) => c.kind === 'added').length;
  const modifiedCount = changes.filter((c) => c.kind === 'modified').length;
  const removedCount = changes.filter((c) => c.kind === 'removed').length;
  const nextSeq = changes.length > 0 ? current.sequence + 1 : current.sequence;

  const next: ScheduleApiResponse = {
    sequence: nextSeq,
    lastSyncedAt: now,
    sourceLabel: `Google Sheets (${provided.map((c) => `Akt ${c}`).join(', ')})`,
    sourceConfig: { ...current.sourceConfig, mode: 'per-cohort', cohortUrls },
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
      ...current.logs,
    ].slice(0, 30),
  };
  saveLocalState(next);
  return next;
}

export async function resetScheduleData(): Promise<ScheduleApiResponse> {
  try {
    const res = await fetch('/api/sync/reset', { method: 'POST' });
    if (!isApiUnavailable(res)) {
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Gagal memulihkan data asli.');
      clearLocalState();
      return json as ScheduleApiResponse;
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('memulihkan')) throw err;
  }

  clearLocalState();
  return buildInitialFromBundledCsv();
}
