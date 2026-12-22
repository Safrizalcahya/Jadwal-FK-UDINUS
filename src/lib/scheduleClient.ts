import { parseMasterScheduleCsv } from './scheduleParser.ts';
import type {
  AdminStatus,
  ScheduleApiResponse,
  SheetSourceConfig,
} from './scheduleTypes.ts';

const ORIGINAL_CSV_URL = '/assets/aistudio/SIMULASI_JADWAL_PENGGUNAAN_GEDUNG_L_820bdb1a';

// Admin Bearer token is kept strictly in memory (never stored in localStorage or sessionStorage)
let adminTokenInMemory: string | null = null;
let serverApiAvailable = false;

export function hasAdminToken(): boolean {
  return Boolean(adminTokenInMemory);
}

export function isServerApiAvailable(): boolean {
  return serverApiAvailable;
}

function getAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra ?? {}) };
  if (adminTokenInMemory) {
    headers.Authorization = `Bearer ${adminTokenInMemory}`;
  }
  return headers;
}

function isApiUnavailable(res: Response): boolean {
  const ct = (res.headers.get('content-type') ?? '').toLowerCase();
  return (
    res.status === 404 ||
    res.status === 405 ||
    res.status === 501 ||
    (res.ok && !ct.includes('application/json'))
  );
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
    sourceLabel: 'SIMULASI_JADWAL_PENGGUNAAN_GEDUNG_L (Mode Lihat Saja)',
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

export async function loadScheduleData(): Promise<ScheduleApiResponse> {
  try {
    const res = await fetch('/api/schedule', {
      headers: getAuthHeaders(),
    });
    if (
      res.ok &&
      (res.headers.get('content-type') ?? '').toLowerCase().includes('application/json')
    ) {
      serverApiAvailable = true;
      return (await res.json()) as ScheduleApiResponse;
    }
    if (!isApiUnavailable(res)) {
      throw new Error(`Server mengembalikan status ${res.status}.`);
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Server mengembalikan')) {
      throw err;
    }
  }

  // Static host (e.g., Netlify): strictly read-only bundled schedule
  serverApiAvailable = false;
  return buildInitialFromBundledCsv();
}

export async function fetchAdminStatus(): Promise<AdminStatus> {
  try {
    const res = await fetch('/api/admin/status', {
      headers: getAuthHeaders(),
    });
    if (
      res.ok &&
      (res.headers.get('content-type') ?? '').toLowerCase().includes('application/json')
    ) {
      const json = (await res.json()) as AdminStatus;
      if (!json.authenticated) {
        adminTokenInMemory = null;
      }
      return json;
    }
  } catch {
    // Static host fallback
  }

  adminTokenInMemory = null;
  return {
    mode: 'static',
    configured: false,
    isSetupRequired: false,
    authenticated: false,
  };
}

export interface AdminAuthResult {
  schedule: ScheduleApiResponse;
  email?: string;
}

export async function setupAdminPassword(
  email: string,
  password: string
): Promise<AdminAuthResult> {
  const res = await fetch('/api/admin/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: email.trim(), password }),
  });
  const json = await res.json();
  if (!res.ok) {
    throw new Error(json?.error || 'Gagal mengatur password admin.');
  }
  adminTokenInMemory = typeof json.token === 'string' ? json.token : null;
  return {
    schedule: json.schedule as ScheduleApiResponse,
    email: typeof json.email === 'string' ? json.email : undefined,
  };
}

export async function loginAdmin(
  email: string,
  password: string
): Promise<AdminAuthResult> {
  const res = await fetch('/api/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: email.trim(), password }),
  });
  const json = await res.json();
  if (!res.ok) {
    throw new Error(json?.error || 'Email atau password admin tidak sesuai.');
  }
  adminTokenInMemory = typeof json.token === 'string' ? json.token : null;
  return {
    schedule: json.schedule as ScheduleApiResponse,
    email: typeof json.email === 'string' ? json.email : undefined,
  };
}

export async function logoutAdmin(): Promise<void> {
  try {
    if (adminTokenInMemory) {
      await fetch('/api/admin/logout', {
        method: 'POST',
        headers: getAuthHeaders(),
      });
    }
  } catch {
    // Ignore logout network errors
  } finally {
    adminTokenInMemory = null;
  }
}

export async function syncMasterCsv(
  csvText: string,
  label: string
): Promise<ScheduleApiResponse> {
  const res = await fetch('/api/sync/master-csv', {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ csvText, label }),
  });
  if (isApiUnavailable(res)) {
    throw new Error('Mode lihat saja aktif. Perubahan jadwal hanya dapat dilakukan oleh pemilik.');
  }
  const json = await res.json();
  if (!res.ok) {
    if (res.status === 401) adminTokenInMemory = null;
    throw new Error(json?.error || 'Gagal memproses berkas CSV.');
  }
  return json as ScheduleApiResponse;
}

export async function syncSheetUrl(
  mode: 'master' | 'per-cohort',
  masterUrl: string,
  cohortUrls: SheetSourceConfig['cohortUrls']
): Promise<ScheduleApiResponse> {
  const res = await fetch('/api/sync/sheet-url', {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ mode, masterUrl, cohortUrls }),
  });
  if (isApiUnavailable(res)) {
    throw new Error('Mode lihat saja aktif. Perubahan jadwal hanya dapat dilakukan oleh pemilik.');
  }
  const json = await res.json();
  if (!res.ok) {
    if (res.status === 401) adminTokenInMemory = null;
    throw new Error(json?.error || 'Gagal menyinkronkan Google Sheets.');
  }
  return json as ScheduleApiResponse;
}

export async function resetScheduleData(): Promise<ScheduleApiResponse> {
  const res = await fetch('/api/sync/reset', {
    method: 'POST',
    headers: getAuthHeaders(),
  });
  if (isApiUnavailable(res)) {
    throw new Error('Mode lihat saja aktif. Pemulihan jadwal hanya dapat dilakukan oleh pemilik.');
  }
  const json = await res.json();
  if (!res.ok) {
    if (res.status === 401) adminTokenInMemory = null;
    throw new Error(json?.error || 'Gagal memulihkan data asli.');
  }
  return json as ScheduleApiResponse;
}

export async function updateAutoSyncConfig(
  enabled: boolean,
  intervalSeconds: number
): Promise<ScheduleApiResponse> {
  const res = await fetch('/api/sync/auto-config', {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ enabled, intervalSeconds }),
  });
  if (isApiUnavailable(res)) {
    throw new Error('Mode lihat saja aktif. Pengaturan sinkronisasi otomatis hanya tersedia di server.');
  }
  const json = await res.json();
  if (!res.ok) {
    if (res.status === 401) adminTokenInMemory = null;
    throw new Error(json?.error || 'Gagal menyimpan pengaturan sinkronisasi otomatis.');
  }
  return json as ScheduleApiResponse;
}

export async function rotateWebhookSecret(): Promise<ScheduleApiResponse> {
  const res = await fetch('/api/sync/webhook-secret', {
    method: 'POST',
    headers: getAuthHeaders(),
  });
  if (isApiUnavailable(res)) {
    throw new Error('Mode lihat saja aktif. Webhook hanya tersedia di server.');
  }
  const json = await res.json();
  if (!res.ok) {
    if (res.status === 401) adminTokenInMemory = null;
    throw new Error(json?.error || 'Gagal membuat kode webhook.');
  }
  return json as ScheduleApiResponse;
}

export async function revokeWebhookSecret(): Promise<ScheduleApiResponse> {
  const res = await fetch('/api/sync/webhook-secret', {
    method: 'DELETE',
    headers: getAuthHeaders(),
  });
  if (isApiUnavailable(res)) {
    throw new Error('Mode lihat saja aktif. Webhook hanya tersedia di server.');
  }
  const json = await res.json();
  if (!res.ok) {
    if (res.status === 401) adminTokenInMemory = null;
    throw new Error(json?.error || 'Gagal menonaktifkan webhook.');
  }
  return json as ScheduleApiResponse;
}
