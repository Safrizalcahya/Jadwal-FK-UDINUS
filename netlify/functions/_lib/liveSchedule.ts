import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  mergeCohortEventsIntoSchedule,
  mergeParsedSchedules,
  parseMasterScheduleCsv,
  parseSingleCohortCsv,
} from '../../../src/lib/scheduleParser.ts';
import type {
  CohortId,
  ParsedSchedule,
  ScheduleApiResponse,
  ScheduleEvent,
} from '../../../src/lib/scheduleTypes.ts';

const MAX_CSV_BYTES = 5 * 1024 * 1024; // 5 MB
const CACHE_TTL_MS = 30 * 1000; // 30 seconds in-memory cache per warm function instance

interface CacheEntry {
  fetchedAt: number;
  response: ScheduleApiResponse;
}

let memoryCache: CacheEntry | null = null;

function sha256Short(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf-8').digest('hex').slice(0, 12);
}

function normalizeGoogleSheetCsvUrl(input: string): string {
  const trimmed = input.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Format URL GOOGLE_SHEET_CSV_URL tidak valid.');
  }

  if (parsed.protocol !== 'https:' || parsed.hostname !== 'docs.google.com') {
    throw new Error('URL spreadsheet harus berasal dari https://docs.google.com/spreadsheets/...');
  }

  if (!parsed.pathname.startsWith('/spreadsheets/')) {
    throw new Error('Path tautan bukan merupakan dokumen Google Sheets.');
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

  throw new Error('Tautan Google Sheets tidak dikenali.');
}

function isAllowedRedirectHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === 'docs.google.com' || lower.endsWith('.googleusercontent.com');
}

async function fetchGoogleSheetCsv(rawUrl: string): Promise<string> {
  let currentUrl = normalizeGoogleSheetCsvUrl(rawUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);

  try {
    for (let hop = 0; hop < 5; hop++) {
      const parsed = new URL(currentUrl);
      if (parsed.protocol !== 'https:' || !isAllowedRedirectHost(parsed.hostname)) {
        throw new Error('Pengalihan URL di luar Google Sheets diblokir.');
      }

      const response = await fetch(currentUrl, {
        signal: controller.signal,
        redirect: 'manual',
        headers: {
          Accept: 'text/csv,text/plain;q=0.9,*/*;q=0.1',
          'Cache-Control': 'no-cache',
          Pragma: 'no-cache',
        },
      });

      if (response.status >= 300 && response.status < 400) {
        const loc = response.headers.get('location');
        if (!loc) throw new Error('Pengalihan Google Sheets tidak memiliki tujuan.');
        currentUrl = new URL(loc, currentUrl).toString();
        continue;
      }

      if (!response.ok) {
        throw new Error(`Google Sheets mengembalikan status ${response.status}.`);
      }

      const contentLen = Number(response.headers.get('content-length') ?? 0);
      if (contentLen > MAX_CSV_BYTES) {
        throw new Error('Ukuran CSV melebihi batas 5 MB.');
      }

      const text = await response.text();
      if (Buffer.byteLength(text, 'utf-8') > MAX_CSV_BYTES) {
        throw new Error('Ukuran CSV melebihi batas 5 MB.');
      }

      if (/^\s*<!doctype html/i.test(text) || /<html/i.test(text.slice(0, 300))) {
        throw new Error('Spreadsheet belum bersifat publik atau belum dipublikasikan ke web (CSV).');
      }

      return text;
    }

    throw new Error('Terlalu banyak pengalihan URL dari Google Sheets.');
  } finally {
    clearTimeout(timer);
  }
}

function loadBundledCsv(): string {
  const csvPath = path.resolve(
    process.cwd(),
    'public/assets/aistudio/SIMULASI_JADWAL_PENGGUNAAN_GEDUNG_L_820bdb1a'
  );
  return fs.readFileSync(csvPath, 'utf-8');
}

function createEmptySourceConfig() {
  return {
    mode: 'master' as const,
    masterUrl: '',
    cohortUrls: { '2026': '', '2025': '', '2024': '', '2023': '' },
  };
}

function buildBundledResponse(
  hasSourceUrl: boolean,
  lastCheckedAt: string,
  note?: string
): ScheduleApiResponse {
  const csv = loadBundledCsv();
  const schedule = parseMasterScheduleCsv(csv);
  const hash = sha256Short(csv);
  return {
    sequence: 1,
    lastSyncedAt: lastCheckedAt,
    sourceLabel: note
      ? 'SIMULASI_JADWAL_PENGGUNAAN_GEDUNG_L (Cadangan)'
      : 'SIMULASI_JADWAL_PENGGUNAAN_GEDUNG_L (Berkas Bawaan)',
    sourceConfig: createEmptySourceConfig(),
    autoSync: {
      enabled: hasSourceUrl,
      intervalSeconds: 60,
      hasSourceUrl,
      lastCheckedAt,
    },
    schedule,
    logs: [
      {
        id: `bundled-${hash}`,
        timestamp: lastCheckedAt,
        sourceType: 'original',
        sourceLabel: note || 'Berkas bawaan repositori',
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

export async function loadLiveNetlifySchedule(): Promise<ScheduleApiResponse> {
  const now = Date.now();
  if (memoryCache && now - memoryCache.fetchedAt < CACHE_TTL_MS) {
    return memoryCache.response;
  }

  const masterUrlsRaw = (process.env.GOOGLE_SHEET_CSV_URL ?? '').trim();
  const masterUrlList = masterUrlsRaw
    .split(/[\r\n,]+/)
    .map((u) => u.trim())
    .filter((u) => u.length > 0);
  const cohortUrls: Record<'2026' | '2025' | '2024' | '2023', string> = {
    '2026': (process.env.GOOGLE_SHEET_URL_2026 ?? '').trim(),
    '2025': (process.env.GOOGLE_SHEET_URL_2025 ?? '').trim(),
    '2024': (process.env.GOOGLE_SHEET_URL_2024 ?? '').trim(),
    '2023': (process.env.GOOGLE_SHEET_URL_2023 ?? '').trim(),
  };
  const providedCohorts = (['2026', '2025', '2024', '2023'] as const).filter(
    (c) => cohortUrls[c].length > 0
  );
  const hasAnySource = masterUrlList.length > 0 || providedCohorts.length > 0;
  const nowIso = new Date(now).toISOString();

  if (!hasAnySource) {
    const resp = buildBundledResponse(false, nowIso);
    memoryCache = { fetchedAt: now, response: resp };
    return resp;
  }

  try {
    let schedule: ParsedSchedule;
    let contentHash: string;
    let sourceLabel: string;
    let sourceType: 'master-url' | 'sheets-4';

    if (masterUrlList.length > 0) {
      const parsedTabs: ParsedSchedule[] = [];
      const hashParts: string[] = ['master'];
      for (const tabUrl of masterUrlList) {
        const csvText = await fetchGoogleSheetCsv(tabUrl);
        hashParts.push(csvText);
        const tabParsed = parseMasterScheduleCsv(csvText);
        if (tabParsed.events.length > 0) {
          parsedTabs.push(tabParsed);
        }
      }
      if (parsedTabs.length === 0) {
        throw new Error('Tidak ada baris jadwal yang cocok pada tab Google Sheets yang diberikan.');
      }
      schedule = mergeParsedSchedules(parsedTabs);
      contentHash = sha256Short(hashParts.join('\n===TAB===\n'));
      sourceLabel =
        parsedTabs.length > 1
          ? `Google Sheets (${parsedTabs.length} Tab Jadwal · Sinkron Otomatis)`
          : 'Google Sheets (Sinkron Otomatis Netlify)';
      sourceType = 'master-url';
    } else {
      const base = parseMasterScheduleCsv(loadBundledCsv());
      const overrides: Partial<Record<CohortId, ScheduleEvent[]>> = {};
      const hashParts: string[] = ['per-cohort'];
      for (const c of providedCohorts) {
        const csvText = await fetchGoogleSheetCsv(cohortUrls[c]);
        hashParts.push(`${c}:${csvText}`);
        overrides[c] = parseSingleCohortCsv(csvText, c);
      }
      schedule = mergeCohortEventsIntoSchedule(base, overrides);
      contentHash = sha256Short(hashParts.join('\n---\n'));
      sourceLabel = `Google Sheets (${providedCohorts.map((c) => `Akt ${c}`).join(', ')})`;
      sourceType = 'sheets-4';
    }

    const numericSeq = (parseInt(contentHash.slice(0, 6), 16) % 9000) + 1;

    const resp: ScheduleApiResponse = {
      sequence: numericSeq,
      lastSyncedAt: nowIso,
      sourceLabel,
      // Never expose private spreadsheet URLs to public visitors
      sourceConfig: createEmptySourceConfig(),
      autoSync: {
        enabled: true,
        intervalSeconds: 60,
        hasSourceUrl: true,
        lastCheckedAt: nowIso,
      },
      schedule,
      logs: [
        {
          id: `live-${contentHash}`,
          timestamp: nowIso,
          sourceType,
          sourceLabel: 'Sinkronisasi Otomatis Google Sheets',
          sequence: numericSeq,
          addedCount: 0,
          modifiedCount: 0,
          removedCount: 0,
          totalEvents: schedule.events.length,
          changes: [],
        },
      ],
    };

    memoryCache = { fetchedAt: now, response: resp };
    return resp;
  } catch (err) {
    // Graceful fallback: return previous cached live data if available, else bundled CSV
    if (memoryCache) {
      return {
        ...memoryCache.response,
        autoSync: {
          ...(memoryCache.response.autoSync ?? {
            enabled: true,
            intervalSeconds: 60,
            hasSourceUrl: true,
          }),
          lastCheckedAt: nowIso,
        },
      };
    }
    const resp = buildBundledResponse(
      true,
      nowIso,
      err instanceof Error ? 'Google Sheets sementara tidak dapat diakses; menampilkan data cadangan.' : undefined
    );
    memoryCache = { fetchedAt: now, response: resp };
    return resp;
  }
}
