export type CohortId = '2026' | '2025' | '2024' | '2023' | 'koas1' | 'koas2';

export type EventCategory =
  | 'Libur'
  | 'Ujian'
  | 'Remidi'
  | 'Seminar'
  | 'Pembimbingan'
  | 'Perkuliahan'
  | 'Kegiatan';

export interface CohortMeta {
  id: CohortId;
  label: string;
  shortLabel: string;
  sheetColumnIndex: number;
  accentHex: string;
  softBgClass: string;
  borderClass: string;
  textClass: string;
  badgeTextClass: string;
  isMainFour: boolean;
}

export const COHORT_LIST: CohortMeta[] = [
  {
    id: '2026',
    label: 'Angkatan 2026',
    shortLabel: 'Akt 2026',
    sheetColumnIndex: 2,
    accentHex: '#0369A1',
    softBgClass: 'bg-sky-50/90',
    borderClass: 'border-sky-200',
    textClass: 'text-sky-900',
    badgeTextClass: 'text-sky-700',
    isMainFour: true,
  },
  {
    id: '2025',
    label: 'Angkatan 2025',
    shortLabel: 'Akt 2025',
    sheetColumnIndex: 3,
    accentHex: '#0F766E',
    softBgClass: 'bg-teal-50/90',
    borderClass: 'border-teal-200',
    textClass: 'text-teal-900',
    badgeTextClass: 'text-teal-700',
    isMainFour: true,
  },
  {
    id: '2024',
    label: 'Angkatan 2024',
    shortLabel: 'Akt 2024',
    sheetColumnIndex: 4,
    accentHex: '#4338CA',
    softBgClass: 'bg-indigo-50/90',
    borderClass: 'border-indigo-200',
    textClass: 'text-indigo-900',
    badgeTextClass: 'text-indigo-700',
    isMainFour: true,
  },
  {
    id: '2023',
    label: 'Angkatan 2023',
    shortLabel: 'Akt 2023',
    sheetColumnIndex: 5,
    accentHex: '#B45309',
    softBgClass: 'bg-amber-50/90',
    borderClass: 'border-amber-200',
    textClass: 'text-amber-900',
    badgeTextClass: 'text-amber-800',
    isMainFour: true,
  },
  {
    id: 'koas1',
    label: 'Koas Tahun 1',
    shortLabel: 'Koas 1',
    sheetColumnIndex: 6,
    accentHex: '#6D28D9',
    softBgClass: 'bg-violet-50/90',
    borderClass: 'border-violet-200',
    textClass: 'text-violet-900',
    badgeTextClass: 'text-violet-700',
    isMainFour: false,
  },
  {
    id: 'koas2',
    label: 'Koas Tahun 2',
    shortLabel: 'Koas 2',
    sheetColumnIndex: 7,
    accentHex: '#BE123C',
    softBgClass: 'bg-rose-50/90',
    borderClass: 'border-rose-200',
    textClass: 'text-rose-900',
    badgeTextClass: 'text-rose-700',
    isMainFour: false,
  },
];

export const COHORT_MAP: Record<CohortId, CohortMeta> = COHORT_LIST.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<CohortId, CohortMeta>
);

export interface ScheduleEvent {
  uid: string;
  id: string;
  cohort: CohortId;
  cohortLabel: string;
  weekLabel: string;
  weekKey: string;
  dayName: string;
  dateLabel: string;
  dateRaw: string;
  dateIso: string; // YYYY-MM-DD
  timeSlot: string; // e.g. 07.00-07.50
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  blockTitle: string;
  rawText: string; // verbatim cell text from spreadsheet
  title: string; // cleaned display title
  locationRaw: string;
  roomTokens: string[]; // expanded normalized rooms e.g. L.3.1, L.3.2
  lecturers?: string[]; // extracted lecturer names when present in sheet
  category: EventCategory;
  sourceLine: number;
  note?: string;
}

export interface MatrixBannerRow {
  kind: 'week-header' | 'block-update';
  label: string;
  weekKey: string;
  sourceLine: number;
  blocks: Partial<Record<CohortId, string>>;
}

export interface MatrixSlotRow {
  kind: 'slot';
  weekKey: string;
  weekLabel: string;
  dayName: string;
  dateLabel: string;
  dateRaw: string;
  dateIso: string;
  isFirstSlotOfDay: boolean;
  timeSlot: string;
  sourceLine: number;
  cells: Partial<Record<CohortId, ScheduleEvent>>;
  hasAnyEvent: boolean;
}

export type MatrixRow = MatrixBannerRow | MatrixSlotRow;

export interface WeekSummary {
  weekKey: string;
  weekLabel: string;
  dateRangeLabel: string;
  startIso: string;
  endIso: string;
  dates: { dateIso: string; dayName: string; dateLabel: string }[];
  eventCount: number;
}

export interface ParsedSchedule {
  events: ScheduleEvent[];
  matrixRows: MatrixRow[];
  weeks: WeekSummary[];
  roomList: string[];
  totalRows: number;
}

export interface DiffChange {
  kind: 'added' | 'removed' | 'modified';
  cohort: CohortId;
  dateIso: string;
  timeSlot: string;
  summary: string;
  before?: string;
  after?: string;
}

export interface SyncLogEntry {
  id: string;
  timestamp: string;
  sourceType: 'original' | 'master-url' | 'sheets-4' | 'manual-csv' | 'auto-poll' | 'webhook' | 'reset';
  sourceLabel: string;
  sequence: number;
  addedCount: number;
  modifiedCount: number;
  removedCount: number;
  totalEvents: number;
  changes: DiffChange[];
}

export interface SheetSourceConfig {
  mode: 'master' | 'per-cohort';
  masterUrl: string;
  cohortUrls: Record<'2026' | '2025' | '2024' | '2023', string>;
}

export interface AutoSyncStatus {
  enabled: boolean;
  intervalSeconds: number;
  hasSourceUrl: boolean;
  lastCheckedAt?: string;
  lastError?: string | null;
  webhookConfigured?: boolean;
  webhookSecret?: string;
}

export interface ScheduleApiResponse {
  sequence: number;
  lastSyncedAt: string;
  sourceLabel: string;
  sourceConfig: SheetSourceConfig;
  autoSync?: AutoSyncStatus;
  schedule: ParsedSchedule;
  logs: SyncLogEntry[];
}

export interface AdminStatus {
  mode: 'server' | 'static';
  configured: boolean;
  isSetupRequired: boolean;
  authenticated: boolean;
  email?: string;
}

