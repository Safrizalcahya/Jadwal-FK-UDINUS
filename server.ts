import 'dotenv/config';
import crypto from 'crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { buildIcsCalendar } from './src/lib/calendarUtils.ts';
import {
  computeScheduleDiff,
  mergeCohortEventsIntoSchedule,
  mergeParsedSchedules,
  parseMasterScheduleCsv,
  parseSingleCohortCsv,
} from './src/lib/scheduleParser.ts';
import {
  COHORT_MAP,
  type AdminStatus,
  type AutoSyncStatus,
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

// Session signing secret: use env var if set, else ephemeral in-memory random bytes
const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? process.env.SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');
const TOKEN_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours
const revokedTokenIds = new Set<string>();

// Simple sliding-window rate limiter for admin login/setup attempts
const loginAttempts = new Map<string, number[]>();
const RATE_WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 8;

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (loginAttempts.get(ip) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  loginAttempts.set(ip, recent);
  return recent.length >= MAX_ATTEMPTS;
}

function recordAttempt(ip: string): void {
  const now = Date.now();
  const recent = (loginAttempts.get(ip) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  recent.push(now);
  loginAttempts.set(ip, recent);
}

function clearAttempts(ip: string): void {
  loginAttempts.delete(ip);
}

function hashPasswordScrypt(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPasswordScrypt(password: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hashHex] = parts;
  if (!salt || !hashHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function verifyPlainConstantTime(input: string, secret: string): boolean {
  const a = crypto.createHash('sha256').update(input).digest();
  const b = crypto.createHash('sha256').update(secret).digest();
  return crypto.timingSafeEqual(a, b);
}

function getAdminEmail(): string {
  return (process.env.ADMIN_EMAIL ?? 'safrizal.cahya@adm.dinus.ac.id')
    .trim()
    .toLowerCase();
}

function isAuthorizedAdminEmail(input: string): boolean {
  const normalized = input.trim().toLowerCase();
  if (!normalized) return false;
  return verifyPlainConstantTime(normalized, getAdminEmail());
}

function signAdminToken(email: string): string {
  const payload = {
    role: 'admin',
    email: email.trim().toLowerCase(),
    jti: crypto.randomBytes(12).toString('hex'),
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyAdminToken(token: string | null): { valid: boolean; jti?: string; email?: string } {
  if (!token) return { valid: false };
  const dot = token.indexOf('.');
  if (dot <= 0) return { valid: false };
  const encoded = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!encoded || !sig) return { valid: false };

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false };
  }

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8')) as {
      role?: string;
      email?: string;
      jti?: string;
      exp?: number;
    };
    if (
      payload.role !== 'admin' ||
      typeof payload.email !== 'string' ||
      !isAuthorizedAdminEmail(payload.email) ||
      typeof payload.exp !== 'number' ||
      !payload.jti
    ) {
      return { valid: false };
    }
    if (Date.now() > payload.exp) return { valid: false };
    if (revokedTokenIds.has(payload.jti)) return { valid: false };
    return { valid: true, jti: payload.jti, email: payload.email };
  } catch {
    return { valid: false };
  }
}

function extractBearerToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ')) return null;
  return auth.slice(7).trim() || null;
}

const ALLOWED_SYNC_INTERVALS = [30, 60, 180, 300, 900] as const;

interface PersistedAutoSyncConfig {
  enabled: boolean;
  intervalSeconds: number;
  lastCheckedAt?: string;
  lastError?: string | null;
  lastContentHash?: string;
  webhookSecret?: string;
}

interface PersistedState {
  sequence: number;
  lastSyncedAt: string;
  sourceLabel: string;
  sourceConfig: SheetSourceConfig;
  autoSync?: PersistedAutoSyncConfig;
  schedule: ParsedSchedule;
  logs: SyncLogEntry[];
  adminPasswordHash?: string;
}

function getEnvAdminPassword(): string {
  return (process.env.ADMIN_PASSWORD ?? '').trim();
}

function getEnvWebhookSecret(): string {
  const secret = (process.env.SYNC_WEBHOOK_SECRET ?? '').trim();
  return secret.length >= 16 ? secret : '';
}

function hasConfiguredSheetSource(config: SheetSourceConfig): boolean {
  if (config.mode === 'master') {
    return config.masterUrl.trim().length > 0;
  }
  return (['2026', '2025', '2024', '2023'] as const).some(
    (c) => (config.cohortUrls[c] ?? '').trim().length > 0
  );
}

function normalizeIntervalSeconds(value: unknown): number {
  const num = Number(value);
  return (ALLOWED_SYNC_INTERVALS as readonly number[]).includes(num) ? num : 60;
}

function sha256Hex(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf-8').digest('hex');
}

function loadOriginalCsv(): string {
  if (!fs.existsSync(ORIGINAL_CSV_PATH)) {
    throw new Error('Berkas simulasi jadwal Gedung L tidak ditemukan.');
  }
  return fs.readFileSync(ORIGINAL_CSV_PATH, 'utf-8');
}

function createEmptySourceConfig(): SheetSourceConfig {
  return {
    mode: 'master',
    masterUrl: '',
    cohortUrls: {
      '2026': '',
      '2025': '',
      '2024': '',
      '2023': '',
    },
  };
}

function createInitialState(): PersistedState {
  const csv = loadOriginalCsv();
  const schedule = parseMasterScheduleCsv(csv);
  const now = new Date().toISOString();
  return {
    sequence: 1,
    lastSyncedAt: now,
    sourceLabel: 'SIMULASI_JADWAL_PENGGUNAAN_GEDUNG_L (Berkas Asli)',
    sourceConfig: createEmptySourceConfig(),
    autoSync: {
      enabled: true,
      intervalSeconds: 60,
      lastError: null,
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
    const resolved = path.resolve(DATA_DIR, path.basename(STATE_PATH));
    if (!resolved.startsWith(DATA_DIR + path.sep)) {
      throw new Error('Path penyimpanan tidak valid.');
    }
    fs.writeFileSync(resolved, JSON.stringify(state, null, 2), 'utf-8');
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
    'Tidak dapat mengenali tautan Google Sheets. Pastikan menggunakan tautan berbagi atau tautan "Publikasikan ke web" (CSV).'
  );
}

function isAllowedRedirectHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === 'docs.google.com' || lower.endsWith('.googleusercontent.com');
}

const MAX_CSV_BYTES = 5 * 1024 * 1024; // 5 MB

async function fetchGoogleSheetCsv(rawUrl: string): Promise<string> {
  let currentUrl = normalizeGoogleSheetCsvUrl(rawUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);

  try {
    for (let hop = 0; hop < 5; hop++) {
      const parsed = new URL(currentUrl);
      if (parsed.protocol !== 'https:' || !isAllowedRedirectHost(parsed.hostname)) {
        throw new Error('Pengalihan URL mengarah ke domain di luar Google Sheets dan diblokir.');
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
        if (!loc) {
          throw new Error('Pengalihan Google Sheets tidak menyertakan alamat tujuan.');
        }
        currentUrl = new URL(loc, currentUrl).toString();
        continue;
      }

      if (!response.ok) {
        throw new Error(
          `Google Sheets mengembalikan status ${response.status}. Pastikan akses tautan sudah diset ke "Siapa saja yang memiliki tautan dapat melihat" atau sudah dipublikasikan ke web (CSV).`
        );
      }

      const contentLen = Number(response.headers.get('content-length') ?? 0);
      if (contentLen > MAX_CSV_BYTES) {
        throw new Error('Ukuran berkas CSV terlalu besar (maksimal 5 MB).');
      }

      const text = await response.text();
      if (Buffer.byteLength(text, 'utf-8') > MAX_CSV_BYTES) {
        throw new Error('Ukuran berkas CSV terlalu besar (maksimal 5 MB).');
      }

      if (/^\s*<!doctype html/i.test(text) || /<html/i.test(text.slice(0, 300))) {
        throw new Error(
          'Tautan mengembalikan halaman HTML, bukan data CSV. Pastikan spreadsheet bersifat publik atau gunakan opsi File → Bagikan → Publikasikan ke web → CSV.'
        );
      }
      return text;
    }

    throw new Error('Terlalu banyak pengalihan URL dari Google Sheets.');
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
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Security headers (no X-Frame-Options so iframe preview continues working)
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  app.use(express.json({ limit: '2mb' }));

  const isAdminAuthenticated = (req: Request): boolean => {
    return verifyAdminToken(extractBearerToken(req)).valid;
  };

  const requireAdmin = (req: Request, res: Response, next: NextFunction) => {
    if (!isAdminAuthenticated(req)) {
      res.status(401).json({
        error: 'Akses khusus pemilik/admin. Silakan masuk terlebih dahulu.',
      });
      return;
    }
    next();
  };

  // Ensure autoSync defaults exist for states created before auto-sync was added
  if (!state.autoSync) {
    state = {
      ...state,
      autoSync: { enabled: true, intervalSeconds: 60, lastError: null },
    };
  }
  let runtimeLastCheckedAt = state.autoSync?.lastCheckedAt;
  let runtimeLastError: string | null = state.autoSync?.lastError ?? null;
  let isSyncInFlight = false;
  let pollTimer: NodeJS.Timeout | null = null;

  // Connected Server-Sent Events (SSE) clients for instant browser refresh
  const sseClients = new Set<Response>();
  const MAX_SSE_CLIENTS = 200;

  const broadcastScheduleUpdate = (trigger: string) => {
    const payload = JSON.stringify({
      sequence: state.sequence,
      lastSyncedAt: state.lastSyncedAt,
      sourceLabel: state.sourceLabel,
      trigger,
    });
    for (const client of sseClients) {
      try {
        client.write(`event: schedule-updated\ndata: ${payload}\n\n`);
      } catch {
        sseClients.delete(client);
      }
    }
  };

  // Heartbeat keeps SSE connections alive through reverse proxies
  const heartbeatTimer = setInterval(() => {
    for (const client of sseClients) {
      try {
        client.write(': ping\n\n');
      } catch {
        sseClients.delete(client);
      }
    }
  }, 25000);
  heartbeatTimer.unref?.();

  const buildAutoSyncStatus = (includePrivateConfig: boolean): AutoSyncStatus => {
    const cfg = state.autoSync ?? { enabled: true, intervalSeconds: 60 };
    const envWebhookSet = getEnvWebhookSecret().length > 0;
    const storedSecret = cfg.webhookSecret ?? '';
    return {
      enabled: Boolean(cfg.enabled),
      intervalSeconds: normalizeIntervalSeconds(cfg.intervalSeconds),
      hasSourceUrl: hasConfiguredSheetSource(state.sourceConfig),
      lastCheckedAt: runtimeLastCheckedAt,
      ...(includePrivateConfig
        ? {
            lastError: runtimeLastError,
            webhookConfigured: envWebhookSet || Boolean(storedSecret),
            // Only return stored generated secret to authenticated admin; never echo env secret
            webhookSecret: storedSecret || undefined,
          }
        : {}),
    };
  };

  const buildApiResponse = (includePrivateConfig: boolean): ScheduleApiResponse => ({
    sequence: state.sequence,
    lastSyncedAt: state.lastSyncedAt,
    sourceLabel: state.sourceLabel,
    sourceConfig: includePrivateConfig ? state.sourceConfig : createEmptySourceConfig(),
    autoSync: buildAutoSyncStatus(includePrivateConfig),
    schedule: state.schedule,
    logs: state.logs.slice(0, 20),
  });

  const performSheetSync = async (
    trigger: 'manual' | 'auto-poll' | 'webhook',
    sourceOverride?: SheetSourceConfig
  ): Promise<{ changed: boolean; skipped?: boolean; error?: string }> => {
    const targetConfig = sourceOverride ?? state.sourceConfig;
    if (!hasConfiguredSheetSource(targetConfig)) {
      return { changed: false, skipped: true };
    }
    if (isSyncInFlight) {
      return { changed: false, skipped: true };
    }

    isSyncInFlight = true;
    const checkedAt = new Date().toISOString();
    try {
      let nextParsed: ParsedSchedule;
      let contentHash: string;
      let nextSourceLabel: string;
      let logSourceType: SyncLogEntry['sourceType'];
      let logSourceLabel: string;

      if (targetConfig.mode === 'master') {
        const masterUrlList = targetConfig.masterUrl
          .split(/[\r\n,]+/)
          .map((u) => u.trim())
          .filter((u) => u.length > 0);
        if (masterUrlList.length === 0) {
          return { changed: false, skipped: true };
        }
        const csvList: string[] = [];
        const hashParts: string[] = ['master'];
        for (const tabUrl of masterUrlList) {
          const csvText = await fetchGoogleSheetCsv(tabUrl);
          csvList.push(csvText);
          hashParts.push(csvText);
        }
        contentHash = sha256Hex(hashParts.join('\n===TAB===\n'));
        runtimeLastCheckedAt = checkedAt;

        if (trigger !== 'manual' && state.autoSync?.lastContentHash === contentHash) {
          if (runtimeLastError !== null) {
            runtimeLastError = null;
            state = {
              ...state,
              autoSync: {
                ...(state.autoSync ?? { enabled: true, intervalSeconds: 60 }),
                lastCheckedAt: checkedAt,
                lastError: null,
              },
            };
            saveState(state);
          }
          return { changed: false };
        }

        const parsedTabs: ParsedSchedule[] = [];
        for (const csvText of csvList) {
          const tabParsed = parseMasterScheduleCsv(csvText);
          if (tabParsed.events.length > 0) {
            parsedTabs.push(tabParsed);
          }
        }
        if (parsedTabs.length === 0) {
          throw new Error(
            'Data CSV berhasil diunduh, namun tidak ada jadwal yang cocok dengan format kolom Gedung L.'
          );
        }
        nextParsed = mergeParsedSchedules(parsedTabs);
        nextSourceLabel =
          parsedTabs.length > 1
            ? `Google Sheets (${parsedTabs.length} Tab Jadwal)`
            : 'Google Sheets (Master Gedung L)';
        logSourceType =
          trigger === 'webhook'
            ? 'webhook'
            : trigger === 'auto-poll'
            ? 'auto-poll'
            : 'master-url';
        logSourceLabel =
          trigger === 'webhook'
            ? 'Sinkronisasi Langsung (Webhook)'
            : trigger === 'auto-poll'
            ? 'Sinkronisasi Otomatis (Master)'
            : parsedTabs.length > 1
            ? `Google Sheets (${parsedTabs.length} Tab)`
            : 'Google Sheets Master';
      } else {
        const targetCohorts: ('2026' | '2025' | '2024' | '2023')[] = [
          '2026',
          '2025',
          '2024',
          '2023',
        ];
        const cleanedUrls: Record<'2026' | '2025' | '2024' | '2023', string> = {
          '2026': String(targetConfig.cohortUrls['2026'] ?? '').trim(),
          '2025': String(targetConfig.cohortUrls['2025'] ?? '').trim(),
          '2024': String(targetConfig.cohortUrls['2024'] ?? '').trim(),
          '2023': String(targetConfig.cohortUrls['2023'] ?? '').trim(),
        };
        const provided = targetCohorts.filter((c) => cleanedUrls[c].length > 0);
        if (provided.length === 0) {
          return { changed: false, skipped: true };
        }

        const overrides: Partial<Record<CohortId, ScheduleEvent[]>> = {};
        const hashParts: string[] = ['per-cohort'];
        for (const c of provided) {
          const csvText = await fetchGoogleSheetCsv(cleanedUrls[c]);
          hashParts.push(`${c}:${csvText}`);
          overrides[c] = parseSingleCohortCsv(csvText, c);
        }
        contentHash = sha256Hex(hashParts.join('\n---\n'));
        runtimeLastCheckedAt = checkedAt;

        if (trigger !== 'manual' && state.autoSync?.lastContentHash === contentHash) {
          if (runtimeLastError !== null) {
            runtimeLastError = null;
            state = {
              ...state,
              autoSync: {
                ...(state.autoSync ?? { enabled: true, intervalSeconds: 60 }),
                lastCheckedAt: checkedAt,
                lastError: null,
              },
            };
            saveState(state);
          }
          return { changed: false };
        }

        nextParsed = mergeCohortEventsIntoSchedule(state.schedule, overrides);
        nextSourceLabel = `Google Sheets (${provided.map((c) => `Akt ${c}`).join(', ')})`;
        logSourceType =
          trigger === 'webhook'
            ? 'webhook'
            : trigger === 'auto-poll'
            ? 'auto-poll'
            : 'sheets-4';
        logSourceLabel =
          trigger === 'webhook'
            ? `Sinkronisasi Langsung (${provided.join(', ')})`
            : trigger === 'auto-poll'
            ? `Sinkronisasi Otomatis (${provided.join(', ')})`
            : `4 Sheet Angkatan (${provided.join(', ')})`;
      }

      const changes = computeScheduleDiff(state.schedule.events, nextParsed.events);
      const addedCount = changes.filter((c) => c.kind === 'added').length;
      const modifiedCount = changes.filter((c) => c.kind === 'modified').length;
      const removedCount = changes.filter((c) => c.kind === 'removed').length;
      const hasChanges = changes.length > 0;
      const nextSeq = hasChanges ? state.sequence + 1 : state.sequence;
      runtimeLastError = null;

      if (trigger !== 'manual' && !hasChanges) {
        state = {
          ...state,
          autoSync: {
            ...(state.autoSync ?? { enabled: true, intervalSeconds: 60 }),
            lastCheckedAt: checkedAt,
            lastError: null,
            lastContentHash: contentHash,
          },
        };
        saveState(state);
        return { changed: false };
      }

      state = {
        ...state,
        sequence: nextSeq,
        lastSyncedAt: checkedAt,
        sourceLabel: nextSourceLabel,
        sourceConfig:
          targetConfig.mode === 'master'
            ? {
                ...state.sourceConfig,
                mode: 'master',
                masterUrl: targetConfig.masterUrl.trim(),
              }
            : {
                ...state.sourceConfig,
                mode: 'per-cohort',
                cohortUrls: {
                  '2026': String(targetConfig.cohortUrls['2026'] ?? '').trim(),
                  '2025': String(targetConfig.cohortUrls['2025'] ?? '').trim(),
                  '2024': String(targetConfig.cohortUrls['2024'] ?? '').trim(),
                  '2023': String(targetConfig.cohortUrls['2023'] ?? '').trim(),
                },
              },
        autoSync: {
          ...(state.autoSync ?? { enabled: true, intervalSeconds: 60 }),
          lastCheckedAt: checkedAt,
          lastError: null,
          lastContentHash: contentHash,
        },
        schedule: nextParsed,
        logs: [
          {
            id: `${logSourceType}-${Date.now()}`,
            timestamp: checkedAt,
            sourceType: logSourceType,
            sourceLabel: logSourceLabel,
            sequence: nextSeq,
            addedCount,
            modifiedCount,
            removedCount,
            totalEvents: nextParsed.events.length,
            changes: changes.slice(0, 50),
          },
          ...state.logs,
        ].slice(0, 30),
      };
      saveState(state);

      if (hasChanges || trigger === 'manual') {
        broadcastScheduleUpdate(trigger);
      }
      return { changed: hasChanges };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menyinkronkan Google Sheets.';
      runtimeLastCheckedAt = checkedAt;
      if (runtimeLastError !== msg) {
        runtimeLastError = msg;
        state = {
          ...state,
          autoSync: {
            ...(state.autoSync ?? { enabled: true, intervalSeconds: 60 }),
            lastCheckedAt: checkedAt,
            lastError: msg,
          },
        };
        saveState(state);
      }
      if (trigger === 'manual') {
        throw err;
      }
      return { changed: false, error: msg };
    } finally {
      isSyncInFlight = false;
    }
  };

  const restartAutoPollTimer = () => {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    const cfg = state.autoSync;
    if (!cfg?.enabled) return;
    const intervalMs = normalizeIntervalSeconds(cfg.intervalSeconds) * 1000;
    pollTimer = setInterval(() => {
      if (hasConfiguredSheetSource(state.sourceConfig)) {
        void performSheetSync('auto-poll');
      }
    }, intervalMs);
    pollTimer.unref?.();
  };

  restartAutoPollTimer();

  // Public read-only schedule endpoint (safe for students, lecturers, staff)
  app.get('/api/schedule', (req: Request, res: Response) => {
    const authed = isAdminAuthenticated(req);
    res.json(buildApiResponse(authed));
  });

  // Public real-time Server-Sent Events stream so open browsers auto-refresh immediately
  app.get('/api/schedule/stream', (req: Request, res: Response) => {
    if (sseClients.size >= MAX_SSE_CLIENTS) {
      res.status(503).json({ error: 'Terlalu banyak koneksi aktif.' });
      return;
    }
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    sseClients.add(res);
    const initialPayload = JSON.stringify({
      sequence: state.sequence,
      lastSyncedAt: state.lastSyncedAt,
      sourceLabel: state.sourceLabel,
    });
    res.write(`event: hello\ndata: ${initialPayload}\n\n`);

    req.on('close', () => {
      sseClients.delete(res);
    });
  });

  // Admin auth status endpoint (never exposes password or hash)
  app.get('/api/admin/status', (req: Request, res: Response) => {
    const envSet = getEnvAdminPassword().length > 0;
    const hashSet = Boolean(state.adminPasswordHash);
    const check = verifyAdminToken(extractBearerToken(req));
    const status: AdminStatus = {
      mode: 'server',
      configured: envSet || hashSet,
      isSetupRequired: !envSet && !hashSet,
      authenticated: check.valid,
      email: check.valid ? check.email : undefined,
    };
    res.json(status);
  });

  // One-time first-run admin password setup (locked to ADMIN_EMAIL and locked permanently once set)
  app.post('/api/admin/setup', (req: Request, res: Response) => {
    const ip = req.ip || 'unknown';
    if (isRateLimited(ip)) {
      res.status(429).json({
        error: 'Terlalu banyak percobaan. Silakan tunggu 15 menit.',
      });
      return;
    }
    if (getEnvAdminPassword().length > 0 || state.adminPasswordHash) {
      res.status(403).json({
        error: 'Akun admin sudah diatur dan terkunci. Gunakan form login.',
      });
      return;
    }

    const email = typeof req.body?.email === 'string' ? req.body.email : '';
    if (!isAuthorizedAdminEmail(email)) {
      recordAttempt(ip);
      res.status(403).json({
        error: 'Hanya email pemilik terdaftar yang diizinkan mengatur akses admin.',
      });
      return;
    }

    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (password.length < 8 || password.length > 128) {
      recordAttempt(ip);
      res.status(400).json({
        error: 'Password admin harus terdiri dari 8 sampai 128 karakter.',
      });
      return;
    }

    state = {
      ...state,
      adminPasswordHash: hashPasswordScrypt(password),
    };
    saveState(state);
    clearAttempts(ip);

    const token = signAdminToken(getAdminEmail());
    res.json({
      token,
      email: getAdminEmail(),
      schedule: buildApiResponse(true),
    });
  });

  // Admin login endpoint (rate-limited, timing-safe email + password check)
  app.post('/api/admin/login', (req: Request, res: Response) => {
    const ip = req.ip || 'unknown';
    if (isRateLimited(ip)) {
      res.status(429).json({
        error: 'Terlalu banyak percobaan login gagal. Silakan tunggu 15 menit.',
      });
      return;
    }

    const email = typeof req.body?.email === 'string' ? req.body.email : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!email.trim() || !password) {
      recordAttempt(ip);
      res.status(400).json({ error: 'Masukkan email dan password admin.' });
      return;
    }

    if (!isAuthorizedAdminEmail(email)) {
      recordAttempt(ip);
      res.status(401).json({ error: 'Email atau password admin tidak sesuai.' });
      return;
    }

    const envPass = getEnvAdminPassword();
    let ok = false;
    if (envPass.length > 0) {
      ok = verifyPlainConstantTime(password, envPass);
    } else if (state.adminPasswordHash) {
      ok = verifyPasswordScrypt(password, state.adminPasswordHash);
    } else {
      res.status(400).json({
        error: 'Password admin belum diatur. Lakukan pengaturan awal terlebih dahulu.',
      });
      return;
    }

    if (!ok) {
      recordAttempt(ip);
      res.status(401).json({ error: 'Email atau password admin tidak sesuai.' });
      return;
    }

    clearAttempts(ip);
    const token = signAdminToken(getAdminEmail());
    res.json({
      token,
      email: getAdminEmail(),
      schedule: buildApiResponse(true),
    });
  });

  app.post('/api/admin/logout', (req: Request, res: Response) => {
    const check = verifyAdminToken(extractBearerToken(req));
    if (check.valid && check.jti) {
      revokedTokenIds.add(check.jti);
    }
    res.json({ ok: true });
  });

  // Public read-only calendar feed for Google Calendar subscriptions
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

  // Protected admin-only routes (401 without valid Bearer token)
  app.post('/api/sync/master-csv', requireAdmin, (req: Request, res: Response) => {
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
      ...state,
      sequence: nextSeq,
      lastSyncedAt: now,
      sourceLabel: label,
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
    broadcastScheduleUpdate('manual-csv');
    res.json(buildApiResponse(true));
  });

  app.post('/api/sync/sheet-url', requireAdmin, async (req: Request, res: Response) => {
    const mode = req.body?.mode === 'per-cohort' ? 'per-cohort' : 'master';

    try {
      if (mode === 'master') {
        const masterUrl = typeof req.body?.masterUrl === 'string' ? req.body.masterUrl.trim() : '';
        if (!masterUrl) {
          res.status(400).json({ error: 'Masukkan tautan Google Sheets master terlebih dahulu.' });
          return;
        }
        await performSheetSync('manual', {
          ...state.sourceConfig,
          mode: 'master',
          masterUrl,
        });
        res.json(buildApiResponse(true));
        return;
      }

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

      await performSheetSync('manual', {
        ...state.sourceConfig,
        mode: 'per-cohort',
        cohortUrls: cleanedUrls,
      });
      res.json(buildApiResponse(true));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menyinkronkan tautan Google Sheets.';
      res.status(400).json({ error: msg });
    }
  });

  // Admin: configure background auto-polling interval and on/off toggle
  app.post('/api/sync/auto-config', requireAdmin, (req: Request, res: Response) => {
    const enabled = Boolean(req.body?.enabled);
    const intervalSeconds = normalizeIntervalSeconds(req.body?.intervalSeconds);
    state = {
      ...state,
      autoSync: {
        ...(state.autoSync ?? { enabled: true, intervalSeconds: 60 }),
        enabled,
        intervalSeconds,
      },
    };
    saveState(state);
    restartAutoPollTimer();
    res.json(buildApiResponse(true));
  });

  // Admin: generate or rotate instant webhook secret for Google Apps Script
  app.post('/api/sync/webhook-secret', requireAdmin, (_req: Request, res: Response) => {
    const secret = crypto.randomBytes(32).toString('hex');
    state = {
      ...state,
      autoSync: {
        ...(state.autoSync ?? { enabled: true, intervalSeconds: 60 }),
        webhookSecret: secret,
      },
    };
    saveState(state);
    res.json(buildApiResponse(true));
  });

  // Admin: revoke generated webhook secret
  app.delete('/api/sync/webhook-secret', requireAdmin, (_req: Request, res: Response) => {
    state = {
      ...state,
      autoSync: {
        ...(state.autoSync ?? { enabled: true, intervalSeconds: 60 }),
        webhookSecret: undefined,
      },
    };
    saveState(state);
    res.json(buildApiResponse(true));
  });

  // Instant push webhook invoked by Google Apps Script whenever the spreadsheet changes
  app.post('/api/sync/webhook', async (req: Request, res: Response) => {
    const ip = req.ip || 'unknown';
    if (isRateLimited(ip)) {
      res.status(429).json({ error: 'Terlalu banyak permintaan. Coba beberapa saat lagi.' });
      return;
    }

    const expectedSecret = getEnvWebhookSecret() || (state.autoSync?.webhookSecret ?? '');
    if (!expectedSecret) {
      res.status(401).json({ error: 'Webhook sinkronisasi belum diaktifkan oleh admin.' });
      return;
    }

    const headerSecret =
      typeof req.headers['x-sync-secret'] === 'string' ? req.headers['x-sync-secret'].trim() : '';
    const bearerSecret = extractBearerToken(req) ?? '';
    const provided = headerSecret || bearerSecret;

    if (!provided || !verifyPlainConstantTime(provided, expectedSecret)) {
      recordAttempt(ip);
      res.status(401).json({ error: 'Kode webhook tidak valid.' });
      return;
    }

    clearAttempts(ip);
    if (!hasConfiguredSheetSource(state.sourceConfig)) {
      res.status(400).json({ error: 'Belum ada tautan Google Sheets yang tersimpan.' });
      return;
    }

    const result = await performSheetSync('webhook');
    if (result.error) {
      res.status(502).json({ ok: false, error: result.error });
      return;
    }
    res.json({
      ok: true,
      changed: result.changed,
      skipped: Boolean(result.skipped),
      sequence: state.sequence,
      lastSyncedAt: state.lastSyncedAt,
    });
  });

  app.post('/api/sync/reset', requireAdmin, (_req: Request, res: Response) => {
    const csv = loadOriginalCsv();
    const parsed = parseMasterScheduleCsv(csv);
    const changes = computeScheduleDiff(state.schedule.events, parsed.events);
    const addedCount = changes.filter((c) => c.kind === 'added').length;
    const modifiedCount = changes.filter((c) => c.kind === 'modified').length;
    const removedCount = changes.filter((c) => c.kind === 'removed').length;
    const nextSeq = changes.length > 0 ? state.sequence + 1 : state.sequence;
    const now = new Date().toISOString();

    runtimeLastError = null;
    state = {
      ...state,
      sequence: nextSeq,
      lastSyncedAt: now,
      sourceLabel: 'SIMULASI_JADWAL_PENGGUNAAN_GEDUNG_L (Berkas Asli)',
      sourceConfig: createEmptySourceConfig(),
      autoSync: {
        ...(state.autoSync ?? { enabled: true, intervalSeconds: 60 }),
        lastError: null,
        lastContentHash: undefined,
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
    broadcastScheduleUpdate('reset');
    res.json(buildApiResponse(true));
  });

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
