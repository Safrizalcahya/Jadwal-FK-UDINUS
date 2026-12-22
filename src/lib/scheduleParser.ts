import {
  COHORT_LIST,
  COHORT_MAP,
  type CohortId,
  type DiffChange,
  type EventCategory,
  type MatrixRow,
  type ParsedSchedule,
  type ScheduleEvent,
  type WeekSummary,
} from './scheduleTypes.ts';

const MONTH_MAP: Record<string, string> = {
  januari: '01',
  jan: '01',
  februari: '02',
  feb: '02',
  maret: '03',
  mar: '03',
  april: '04',
  apr: '04',
  mei: '05',
  may: '05',
  juni: '06',
  jun: '06',
  juli: '07',
  jul: '07',
  agustus: '08',
  agu: '08',
  aug: '08',
  september: '09',
  sep: '09',
  oktober: '10',
  okt: '10',
  oct: '10',
  november: '11',
  nov: '11',
  desember: '12',
  des: '12',
  dec: '12',
};

const REVERSE_MONTH: Record<string, string> = {
  '01': 'Januari',
  '02': 'Februari',
  '03': 'Maret',
  '04': 'April',
  '05': 'Mei',
  '06': 'Juni',
  '07': 'Juli',
  '08': 'Agustus',
  '09': 'September',
  '10': 'Oktober',
  '11': 'November',
  '12': 'Desember',
};

export function parseCsvMatrix(csvText: string): string[][] {
  const cleaned = csvText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentField += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentField += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        currentRow.push(currentField);
        currentField = '';
      } else if (ch === '\r' && next === '\n') {
        currentRow.push(currentField);
        rows.push(currentRow);
        currentRow = [];
        currentField = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        currentRow.push(currentField);
        rows.push(currentRow);
        currentRow = [];
        currentField = '';
      } else {
        currentField += ch;
      }
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }

  return rows;
}

export function stableHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export function normalizeWeekLabel(raw: string): string {
  return raw
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/^minggu(\d)/i, 'Minggu $1')
    .replace(/^minggu\s+/i, 'Minggu ');
}

export function parseIndonesianDate(raw: string): {
  dayName: string;
  dateLabel: string;
  dateIso: string;
} | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Format: "Senin / 4 Januari 2027"
  const slashMatch = trimmed.match(/^([A-Za-zÀ-ÿ]+)\s*\/\s*(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
  if (slashMatch) {
    const [, dayName, dayStr, monthName, year] = slashMatch;
    const month = MONTH_MAP[monthName.toLowerCase()];
    if (month) {
      const dd = dayStr.padStart(2, '0');
      return {
        dayName: dayName.trim(),
        dateLabel: `${parseInt(dayStr, 10)} ${REVERSE_MONTH[month]} ${year}`,
        dateIso: `${year}-${month}-${dd}`,
      };
    }
  }

  // Fallback format: "2027-01-04"
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) {
    const [, year, month, day] = isoMatch;
    return {
      dayName: getDayNameFromIso(trimmed),
      dateLabel: `${parseInt(day, 10)} ${REVERSE_MONTH[month] ?? month} ${year}`,
      dateIso: trimmed,
    };
  }

  return null;
}

function getDayNameFromIso(iso: string): string {
  const parts = iso.split('-').map(Number);
  if (parts.length !== 3) return '';
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  const names = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
  return names[dt.getUTCDay()] ?? '';
}

export function parseTimeSlot(raw: string): {
  slot: string;
  startTime: string;
  endTime: string;
} | null {
  const trimmed = raw.trim();
  const m = trimmed.match(/^(\d{1,2})[.:](\d{2})\s*[-–]\s*(\d{1,2})[.:](\d{2})$/);
  if (!m) return null;
  const h1 = m[1].padStart(2, '0');
  const m1 = m[2];
  const h2 = m[3].padStart(2, '0');
  const m2 = m[4];
  return {
    slot: `${h1}.${m1}-${h2}.${m2}`,
    startTime: `${h1}:${m1}`,
    endTime: `${h2}:${m2}`,
  };
}

export function detectCategory(rawText: string): EventCategory {
  const t = rawText.toLowerCase();
  if (t.includes('libur')) return 'Libur';
  if (t.includes('remidi') || t.includes('remed')) return 'Remidi';
  if (t.includes('seminar proposal') || t.includes('seminar hasil') || t.includes('sempro') || t.includes('semhas')) {
    return 'Seminar';
  }
  if (
    t.includes('ujian') ||
    t.includes('uab') ||
    t.includes('uas') ||
    t.includes('uts') ||
    t.includes('soca') ||
    t.includes('osce')
  ) {
    return 'Ujian';
  }
  if (t.includes('pembimbingan') || t.includes('bimbingan')) return 'Pembimbingan';
  if (t.includes('workshop') || t.includes('sosialisasi') || t.includes('ormawa') || t.includes('pilmapres')) {
    return 'Kegiatan';
  }
  return 'Perkuliahan';
}

function normalizeRoomCode(raw: string): string {
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  // Normalize L4.1 -> L.4.1
  return trimmed.replace(/\bL(\d)\.(\d{1,2})\b/gi, 'L.$1.$2').toUpperCase().replace(/^LAB\./, 'Lab.').replace(/^ONLINE$/, 'Online');
}

function expandRoomRanges(locationStr: string): string[] {
  const tokens = new Set<string>();
  const upper = locationStr.toUpperCase();

  if (upper.includes('ONLINE')) {
    tokens.add('Online');
  }
  if (upper.includes('LAB. PA') || upper.includes('LAB PA')) {
    tokens.add('Lab. PA');
  }
  if (upper.includes('LAB MIKRO') || upper.includes('LAB. MIKRO')) {
    tokens.add('Lab. Mikro');
  }
  if (upper.includes('LAB. ANATOMI') || upper.includes('LAB ANATOMI')) {
    tokens.add('Lab. Anatomi');
  }
  if (upper.includes('LAB. PK') || upper.includes('LAB PK')) {
    tokens.add('Lab. PK');
  }

  // Expand ranges like L.3.1 - L.3.6
  const rangeRegex = /L\.?(\d)\.(\d{1,2})\s*[-–]\s*L\.?(\d)\.(\d{1,2})/gi;
  let match: RegExpExecArray | null;
  while ((match = rangeRegex.exec(locationStr)) !== null) {
    const floorA = match[1];
    const startNum = parseInt(match[2], 10);
    const floorB = match[3];
    const endNum = parseInt(match[4], 10);
    if (floorA === floorB && endNum >= startNum && endNum - startNum <= 25) {
      for (let n = startNum; n <= endNum; n++) {
        tokens.add(`L.${floorA}.${n}`);
      }
    }
  }

  // Individual room matches like L.4.3, L4.1, L.3.17
  const roomRegex = /\bL\.?(\d)\.(\d{1,2})\b/gi;
  while ((match = roomRegex.exec(locationStr)) !== null) {
    tokens.add(`L.${match[1]}.${parseInt(match[2], 10)}`);
  }

  return Array.from(tokens).sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));
}

export function extractTitleAndLocation(rawText: string): {
  title: string;
  locationRaw: string;
  roomTokens: string[];
} {
  const trimmed = rawText.trim().replace(/\s+/g, ' ');
  if (!trimmed) return { title: '', locationRaw: '', roomTokens: [] };

  // Pattern 1: trailing slash with location info: "UJIAN SEMINAR HASIL / L.3.1"
  const lastSlashIdx = trimmed.lastIndexOf('/');
  if (lastSlashIdx > 0) {
    const before = trimmed.slice(0, lastSlashIdx).trim();
    const after = trimmed.slice(lastSlashIdx + 1).trim();
    if (/(L\.?\d\.\d|Lab\.?|LAB\.?|OSCE|Online|Ruang)/i.test(after)) {
      const roomTokens = expandRoomRanges(after);
      return {
        title: before,
        locationRaw: after,
        roomTokens,
      };
    }
  }

  // Pattern 2: parenthetical room: "Ujian CBT Stase (L.4.5)" or "Pembimbingan Co Ass Kompre (L4.1)"
  const parenMatch = trimmed.match(/^(.*?)\s*\(([^)]*(?:L\.?\d\.\d|Lab|Online)[^)]*)\)\s*$/i);
  if (parenMatch) {
    const title = parenMatch[1].trim();
    const loc = parenMatch[2].trim();
    return {
      title,
      locationRaw: normalizeRoomCode(loc),
      roomTokens: expandRoomRanges(loc),
    };
  }

  // Pattern 3: dash room suffix: "REMIDI CBT IBD 2 - L.4.5"
  const dashMatch = trimmed.match(/^(.*?)\s+[-–]\s+(L\.?\d\.\d{1,2}.*)$/i);
  if (dashMatch) {
    const title = dashMatch[1].trim();
    const loc = dashMatch[2].trim();
    return {
      title,
      locationRaw: loc,
      roomTokens: expandRoomRanges(loc),
    };
  }

  return {
    title: trimmed,
    locationRaw: '',
    roomTokens: expandRoomRanges(trimmed),
  };
}

const LECTURER_TITLE_PREFIX_RE =
  /\b(?:Prof\.?|Dr\.?|dr\.?|drg\.?|Ns\.?|Apt\.?|Ir\.?)\s+(?!(?:Sp|S|M|Ph)\b)[A-ZÀ-ÿ][a-zA-ZÀ-ÿ'-]+(?:\s+(?!(?:Sp|S|M|Ph)\b)[A-ZÀ-ÿ][a-zA-ZÀ-ÿ'-]+){0,3}(?:\s*,?\s*(?:S\.Ked|S\.Kep|S\.Farm|M\.Kes|M\.Biomed|M\.Sc|M\.Si|M\.Pd|M\.Kep|M\.Gz|M\.Farm|M\.H|M\.M|Ph\.D|MMR|MPH|MARS|Sp\.[A-Za-z0-9()\-]+|FINASIM|FICS|FISQua))*/g;

const LECTURER_LABEL_RE =
  /(?:dosen|pengajar|pengampu|pembimbing|penguji|narasumber|pemateri|moderator|fasilitator|tutor|tim\s+dosen)\s*[:\-]\s*([^/|;\n()]+)/gi;

const DEGREE_SUFFIX_RE =
  /\b(?:s\s*ked|s\s*kep|s\s*farm|m\s*kes|m\s*biomed|m\s*sc|m\s*si|m\s*pd|m\s*kep|m\s*gz|m\s*farm|m\s*h|m\s*m|ph\s*d|mmr|mph|mars|finasim|fics|fisqua|sp(?:\s*[a-z]{1,5})?(?:\s*k)?)\b/gi;

export function normalizeLecturerKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(prof|dr|drg|ns|apt|h|hj)\./g, '$1 ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(DEGREE_SUFFIX_RE, ' ')
    .replace(/\b(prof|dr|drg|ns|apt|h|hj)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanLecturerDisplay(raw: string): string {
  return raw
    .trim()
    .replace(/^[\s:,\-–/]+|[\s:,\-–/]+$/g, '')
    .replace(/\s+/g, ' ');
}

/**
 * Extracts Indonesian lecturer names (especially FK/medical titles such as
 * dr., drg., Prof., Dr., Sp.PD, M.Kes, etc.) or explicit "Dosen: ..." labels.
 */
export function extractLecturers(rawText: string, extraColumnText = ''): string[] {
  const found = new Map<string, string>();
  const addCandidate = (value: string) => {
    const cleaned = cleanLecturerDisplay(value);
    if (cleaned.length < 3) return;
    // Skip obvious non-person tokens
    if (/^(l\.?\d\.\d|lab\.?|osce|online|ruang|angkatan|blok|ujian|remidi|soca|uab|uas|uts|cbt)/i.test(cleaned)) {
      return;
    }
    const key = normalizeLecturerKey(cleaned);
    if (key.length < 3) return;
    if (!found.has(key)) {
      found.set(key, cleaned);
    }
  };

  // 1. Explicit dedicated "Dosen" column if present
  if (extraColumnText.trim()) {
    const parts = extraColumnText.split(/[;&/\n]|(?:\bdan\b)/i);
    for (const part of parts) {
      addCandidate(part);
    }
  }

  // 2. Explicit labeled sections: "Dosen: dr. A, dr. B"
  LECTURER_LABEL_RE.lastIndex = 0;
  let labelMatch: RegExpExecArray | null;
  while ((labelMatch = LECTURER_LABEL_RE.exec(rawText)) !== null) {
    const segment = labelMatch[1] ?? '';
    const parts = segment.split(/[;&\n]|(?:\bdan\b)/i);
    for (const p of parts) {
      addCandidate(p);
    }
  }

  // 3. Medical / academic titled names anywhere in cell text
  LECTURER_TITLE_PREFIX_RE.lastIndex = 0;
  let titleMatch: RegExpExecArray | null;
  while ((titleMatch = LECTURER_TITLE_PREFIX_RE.exec(rawText)) !== null) {
    addCandidate(titleMatch[0]);
  }

  return Array.from(found.values());
}

export function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return 0;
  return h * 60 + m;
}

export function minutesToTime(total: number): string {
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${String(h).padStart(2, '0')}.${String(m).padStart(2, '0')}`;
}

export function intervalsOverlap(
  startA: string,
  endA: string,
  startB: string,
  endB: string
): { overlap: boolean; rangeLabel: string } {
  const a1 = timeToMinutes(startA);
  const a2 = timeToMinutes(endA);
  const b1 = timeToMinutes(startB);
  const b2 = timeToMinutes(endB);
  const start = Math.max(a1, b1);
  const end = Math.min(a2, b2);
  if (start < end) {
    return {
      overlap: true,
      rangeLabel: `${minutesToTime(start)}-${minutesToTime(end)}`,
    };
  }
  return { overlap: false, rangeLabel: '' };
}

function detectCohortFromHeader(header: string): CohortId | null {
  const h = header.toLowerCase();
  if (/koas\s*(?:tahun|th\.?)?\s*1\b/.test(h)) return 'koas1';
  if (/koas\s*(?:tahun|th\.?)?\s*2\b/.test(h)) return 'koas2';
  if (/(?:angkatan|akt\.?)\s*2026\b/.test(h)) return '2026';
  if (/(?:angkatan|akt\.?)\s*2025\b/.test(h)) return '2025';
  if (/(?:angkatan|akt\.?)\s*2024\b/.test(h)) return '2024';
  if (/(?:angkatan|akt\.?)\s*2023\b/.test(h)) return '2023';
  return null;
}

function isBlockHeaderLine(row: string[]): boolean {
  const c0 = (row[0] ?? '').trim();
  const c1 = (row[1] ?? '').trim();
  if (c0 || c1) return false;
  const nonEmpty = row.slice(2).filter((v) => v.trim().length > 0);
  if (nonEmpty.length === 0) return false;
  return nonEmpty.every((cell) => /angkatan|blok|mgg|skripsi|koas|semester/i.test(cell));
}

function isWeekHeaderLine(row: string[]): boolean {
  const c0 = (row[0] ?? '').trim();
  return /^minggu\s*(?:\d|ke\b)/i.test(c0);
}

function isActivityLikeHeaderText(cell: string): boolean {
  const trimmed = cell.trim();
  if (!trimmed) return false;
  return !/(angkatan\s*20\d\d|mgg\s*\d|koas\s*tahun|^skripsi\s*\/)/i.test(trimmed);
}

function formatDateRangeShort(dates: { dateIso: string; dateLabel: string }[]): string {
  if (dates.length === 0) return '';
  const first = dates[0];
  const last = dates[dates.length - 1];
  if (first.dateIso === last.dateIso) return first.dateLabel;

  const [y1, m1, d1] = first.dateIso.split('-');
  const [y2, m2, d2] = last.dateIso.split('-');
  if (y1 === y2 && m1 === m2) {
    return `${parseInt(d1, 10)}–${parseInt(d2, 10)} ${REVERSE_MONTH[m1]} ${y1}`;
  }
  return `${parseInt(d1, 10)} ${REVERSE_MONTH[m1]} – ${parseInt(d2, 10)} ${REVERSE_MONTH[m2]} ${y2}`;
}

export function parseMasterScheduleCsv(csvText: string): ParsedSchedule {
  const rows = parseCsvMatrix(csvText);
  const events: ScheduleEvent[] = [];
  const matrixRows: MatrixRow[] = [];

  let currentWeekLabel = 'Minggu 1';
  let currentWeekKey = 'minggu-1';
  let currentDateRaw = '';
  let currentDateIso = '';
  let currentDateLabel = '';
  let currentDayName = '';
  let activeBlocks: Partial<Record<CohortId, string>> = {};
  let pendingCarryover: Partial<Record<CohortId, { rawText: string; sourceLine: number }>> = {};
  let hasExplicitHeader = false;
  let columnMap: { colIdx: number; cohortId: CohortId }[] = COHORT_LIST.map((c) => ({
    colIdx: c.sheetColumnIndex,
    cohortId: c.id,
  }));

  const applyDetectedColumns = (detectedCols: { colIdx: number; cohortId: CohortId }[]) => {
    if (detectedCols.length < 2) return;
    if (!hasExplicitHeader) {
      columnMap = detectedCols;
      hasExplicitHeader = true;
      return;
    }
    const next = [...columnMap];
    for (const entry of detectedCols) {
      const existingIdx = next.findIndex((item) => item.cohortId === entry.cohortId);
      if (existingIdx >= 0) {
        next[existingIdx] = entry;
      } else if (!next.some((item) => item.colIdx === entry.colIdx)) {
        next.push(entry);
      }
    }
    columnMap = next;
  };

  const weekMap = new Map<
    string,
    {
      weekKey: string;
      weekLabel: string;
      datesMap: Map<string, { dateIso: string; dayName: string; dateLabel: string }>;
      eventCount: number;
    }
  >();

  const ensureWeek = (weekKey: string, weekLabel: string) => {
    let w = weekMap.get(weekKey);
    if (!w) {
      w = {
        weekKey,
        weekLabel,
        datesMap: new Map(),
        eventCount: 0,
      };
      weekMap.set(weekKey, w);
    }
    return w;
  };

  for (let i = 0; i < rows.length; i++) {
    const rawRow = rows[i];
    const sourceLine = i + 1;
    const width = Math.max(8, rawRow.length);
    const padded = Array.from({ length: width }, (_, idx) => (rawRow[idx] ?? '').trim());
    const hasContent = padded.some((v) => v.length > 0);
    if (!hasContent) continue;

    // 1. Week Header Row (e.g. "Minggu 1 / Minggu 7", "minggu 7", "Minggu ke", "Minggu 1")
    if (isWeekHeaderLine(padded)) {
      const normalized = normalizeWeekLabel(padded[0]);
      currentWeekLabel = /^minggu\s+ke$/i.test(normalized) ? 'Minggu 1' : normalized;
      const baseNumMatch = currentWeekLabel.match(/Minggu\s*(\d+)/i);
      const baseKey = baseNumMatch
        ? `minggu-${baseNumMatch[1]}`
        : stableHash(currentWeekLabel.toLowerCase());
      currentWeekKey = weekMap.has(baseKey) ? `${baseKey}-${i}` : baseKey;

      // Dynamically detect cohort columns if this header row explicitly names cohorts
      const detectedCols: { colIdx: number; cohortId: CohortId }[] = [];
      for (let colIdx = 2; colIdx < padded.length; colIdx++) {
        const cid = detectCohortFromHeader(padded[colIdx]);
        if (cid && !detectedCols.some((d) => d.cohortId === cid)) {
          detectedCols.push({ colIdx, cohortId: cid });
        }
      }
      applyDetectedColumns(detectedCols);

      const updatedBlocks: Partial<Record<CohortId, string>> = {};
      for (const { colIdx, cohortId } of columnMap) {
        const val = padded[colIdx];
        if (!val) continue;
        if (isActivityLikeHeaderText(val)) {
          // Real edge case in attached file line 274: activity accidentally placed on week header row
          pendingCarryover[cohortId] = { rawText: val, sourceLine };
        } else {
          activeBlocks[cohortId] = val;
          updatedBlocks[cohortId] = val;
        }
      }

      matrixRows.push({
        kind: 'week-header',
        label: currentWeekLabel,
        weekKey: currentWeekKey,
        sourceLine,
        blocks: { ...activeBlocks },
      });

      ensureWeek(currentWeekKey, currentWeekLabel);
      continue;
    }

    // 2. Block Header Row (start of tab without "Minggu" text, OR mid-week block switch)
    if (isBlockHeaderLine(padded)) {
      const detectedCols: { colIdx: number; cohortId: CohortId }[] = [];
      for (let colIdx = 2; colIdx < padded.length; colIdx++) {
        const cid = detectCohortFromHeader(padded[colIdx]);
        if (cid && !detectedCols.some((d) => d.cohortId === cid)) {
          detectedCols.push({ colIdx, cohortId: cid });
        }
      }
      applyDetectedColumns(detectedCols);

      const changedBlocks: Partial<Record<CohortId, string>> = {};
      for (const { colIdx, cohortId } of columnMap) {
        const val = padded[colIdx];
        if (val) {
          activeBlocks[cohortId] = val;
          changedBlocks[cohortId] = val;
        }
      }
      matrixRows.push({
        kind: detectedCols.length >= 2 && !currentDateIso ? 'week-header' : 'block-update',
        label: detectedCols.length >= 2 && !currentDateIso ? currentWeekLabel : 'Pergantian Blok',
        weekKey: currentWeekKey,
        sourceLine,
        blocks: changedBlocks,
      });
      continue;
    }

    // 3. Regular time slot row
    let isFirstSlotOfDay = false;
    if (padded[0]) {
      const parsedDate = parseIndonesianDate(padded[0]);
      if (parsedDate) {
        currentDateRaw = padded[0];
        currentDateIso = parsedDate.dateIso;
        currentDateLabel = parsedDate.dateLabel;
        currentDayName = parsedDate.dayName;
        isFirstSlotOfDay = true;
      }
    }

    const parsedTime = parseTimeSlot(padded[1]);
    if (!parsedTime || !currentDateIso) continue;

    const weekEntry = ensureWeek(currentWeekKey, currentWeekLabel);
    if (!weekEntry.datesMap.has(currentDateIso)) {
      weekEntry.datesMap.set(currentDateIso, {
        dateIso: currentDateIso,
        dayName: currentDayName,
        dateLabel: currentDateLabel,
      });
    }

    const cells: Partial<Record<CohortId, ScheduleEvent>> = {};
    let hasAnyEvent = false;

    for (const { colIdx, cohortId } of columnMap) {
      const cohort = COHORT_MAP[cohortId];
      let cellText = padded[colIdx];
      let originLine = sourceLine;
      let note: string | undefined;

      // Apply carryover activity if the CSV placed it on the week header row directly above 07.00-07.50
      if (!cellText && isFirstSlotOfDay && pendingCarryover[cohort.id]) {
        const carry = pendingCarryover[cohort.id]!;
        cellText = carry.rawText;
        originLine = carry.sourceLine;
        note = `Tercatat pada baris header "${currentWeekLabel}" (baris ${carry.sourceLine}) pada berkas sumber.`;
        delete pendingCarryover[cohort.id];
      }

      if (!cellText) continue;

      const { title, locationRaw, roomTokens } = extractTitleAndLocation(cellText);
      const lecturers = extractLecturers(cellText);
      const category = detectCategory(cellText);
      const blockTitle = activeBlocks[cohort.id] ?? cohort.label;
      const startCompact = parsedTime.startTime.replace(':', '');
      const hash = stableHash(`${cohort.id}|${currentDateIso}|${parsedTime.slot}|${cellText}`);
      const uid = `fk-udinus-${cohort.id}-${currentDateIso}-${startCompact}-${hash}@dinus.ac.id`;

      const ev: ScheduleEvent = {
        uid,
        id: `${cohort.id}-${currentDateIso}-${startCompact}-${originLine}`,
        cohort: cohort.id,
        cohortLabel: cohort.label,
        weekLabel: currentWeekLabel,
        weekKey: currentWeekKey,
        dayName: currentDayName,
        dateLabel: currentDateLabel,
        dateRaw: currentDateRaw,
        dateIso: currentDateIso,
        timeSlot: parsedTime.slot,
        startTime: parsedTime.startTime,
        endTime: parsedTime.endTime,
        blockTitle,
        rawText: cellText,
        title,
        locationRaw,
        roomTokens,
        lecturers,
        category,
        sourceLine: originLine,
        note,
      };

      events.push(ev);
      cells[cohort.id] = ev;
      weekEntry.eventCount += 1;
      hasAnyEvent = true;
    }

    matrixRows.push({
      kind: 'slot',
      weekKey: currentWeekKey,
      weekLabel: currentWeekLabel,
      dayName: currentDayName,
      dateLabel: currentDateLabel,
      dateRaw: currentDateRaw,
      dateIso: currentDateIso,
      isFirstSlotOfDay,
      timeSlot: parsedTime.slot,
      sourceLine,
      cells,
      hasAnyEvent,
    });
  }

  // Sort events chronologically, then cohort order
  const cohortOrder = new Map(COHORT_LIST.map((c, idx) => [c.id, idx]));
  events.sort((a, b) => {
    if (a.dateIso !== b.dateIso) return a.dateIso.localeCompare(b.dateIso);
    if (a.startTime !== b.startTime) return a.startTime.localeCompare(b.startTime);
    return (cohortOrder.get(a.cohort) ?? 99) - (cohortOrder.get(b.cohort) ?? 99);
  });

  // Build week summaries
  const weeks: WeekSummary[] = Array.from(weekMap.values()).map((w) => {
    const dates = Array.from(w.datesMap.values()).sort((a, b) => a.dateIso.localeCompare(b.dateIso));
    return {
      weekKey: w.weekKey,
      weekLabel: w.weekLabel,
      dateRangeLabel: formatDateRangeShort(dates),
      startIso: dates[0]?.dateIso ?? '',
      endIso: dates[dates.length - 1]?.dateIso ?? '',
      dates,
      eventCount: w.eventCount,
    };
  });

  // Unique normalized rooms
  const roomSet = new Set<string>();
  for (const ev of events) {
    for (const r of ev.roomTokens) {
      roomSet.add(r);
    }
  }
  const roomList = Array.from(roomSet).sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));

  return {
    events,
    matrixRows,
    weeks,
    roomList,
    totalRows: rows.length,
  };
}

/**
 * Merges multiple master schedule tabs (e.g., JADWAL I - 20261, JADWAL II - 20262,
 * JADWAL III - 20262, JADWAL IV - 20262) into a single unified ParsedSchedule.
 * Keeps week keys unique across tabs, sorts events & weeks chronologically,
 * and deduplicates identical UIDs.
 */
export function mergeParsedSchedules(schedules: ParsedSchedule[]): ParsedSchedule {
  if (schedules.length === 1) return schedules[0];

  const eventMap = new Map<string, ScheduleEvent>();
  const matrixRows: MatrixRow[] = [];
  const weeks: WeekSummary[] = [];
  const roomSet = new Set<string>();
  let totalRows = 0;

  schedules.forEach((sched, idx) => {
    const prefix = `tab${idx + 1}`;
    const keyMap = new Map<string, string>();

    for (const w of sched.weeks) {
      const nextKey = `${prefix}-${w.weekKey}`;
      keyMap.set(w.weekKey, nextKey);
      const tabLabel =
        w.dateRangeLabel && schedules.length > 1
          ? `${w.weekLabel} (${w.dateRangeLabel})`
          : w.weekLabel;
      weeks.push({
        ...w,
        weekKey: nextKey,
        weekLabel: tabLabel,
      });
    }

    for (const ev of sched.events) {
      const nextKey = keyMap.get(ev.weekKey) ?? `${prefix}-${ev.weekKey}`;
      const nextEv: ScheduleEvent = {
        ...ev,
        id: `${prefix}-${ev.id}`,
        weekKey: nextKey,
      };
      if (!eventMap.has(nextEv.uid)) {
        eventMap.set(nextEv.uid, nextEv);
      }
      for (const r of nextEv.roomTokens) {
        roomSet.add(r);
      }
    }

    for (const row of sched.matrixRows) {
      const nextKey = keyMap.get(row.weekKey) ?? `${prefix}-${row.weekKey}`;
      if (row.kind === 'slot') {
        const nextCells: Partial<Record<CohortId, ScheduleEvent>> = {};
        for (const [cid, ev] of Object.entries(row.cells)) {
          if (ev) {
            nextCells[cid as CohortId] = {
              ...ev,
              id: `${prefix}-${ev.id}`,
              weekKey: nextKey,
            };
          }
        }
        matrixRows.push({
          ...row,
          weekKey: nextKey,
          cells: nextCells,
        });
      } else {
        matrixRows.push({
          ...row,
          weekKey: nextKey,
        });
      }
    }

    totalRows += sched.totalRows;
  });

  const cohortOrder = new Map(COHORT_LIST.map((c, idx) => [c.id, idx]));
  const events = Array.from(eventMap.values()).sort((a, b) => {
    if (a.dateIso !== b.dateIso) return a.dateIso.localeCompare(b.dateIso);
    if (a.startTime !== b.startTime) return a.startTime.localeCompare(b.startTime);
    return (cohortOrder.get(a.cohort) ?? 99) - (cohortOrder.get(b.cohort) ?? 99);
  });

  weeks.sort((a, b) => a.startIso.localeCompare(b.startIso));
  const roomList = Array.from(roomSet).sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));

  return {
    events,
    matrixRows,
    weeks,
    roomList,
    totalRows,
  };
}

/**
 * Parses an individual cohort CSV sheet (for the 4-sheet per-angkatan workflow).
 * Supports both:
 *   - 2-4 column format: Tanggal | Jam | Kegiatan | (Ruang optional) | (Blok optional)
 *   - Same master 8-column format (extracts only the target cohort column)
 */
export function parseSingleCohortCsv(
  csvText: string,
  cohortId: CohortId
): ScheduleEvent[] {
  const rows = parseCsvMatrix(csvText);
  if (rows.length === 0) return [];

  // Detect if it looks like the master Gedung L sheet
  const isMaster = rows.some((r) => isWeekHeaderLine(r));
  if (isMaster) {
    return parseMasterScheduleCsv(csvText).events.filter((e) => e.cohort === cohortId);
  }

  const cohort = COHORT_MAP[cohortId];
  const events: ScheduleEvent[] = [];
  let currentDateRaw = '';
  let currentDateIso = '';
  let currentDateLabel = '';
  let currentDayName = '';
  let currentBlock = cohort.label;

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i].map((c) => c.trim());
    if (r.every((v) => !v)) continue;

    // Skip typical header row
    if (i === 0 && /tanggal|hari|date/i.test(r[0]) && /jam|waktu|time/i.test(r[1] ?? '')) {
      continue;
    }

    if (r[0]) {
      const parsedDate = parseIndonesianDate(r[0]);
      if (parsedDate) {
        currentDateRaw = r[0];
        currentDateIso = parsedDate.dateIso;
        currentDateLabel = parsedDate.dateLabel;
        currentDayName = parsedDate.dayName;
      }
    }

    const parsedTime = parseTimeSlot(r[1] ?? '');
    const rawActivity = r[2] ?? '';
    const extraRoom = r[3] ?? '';
    const extraBlock = r[4] ?? '';
    const extraLecturer = r[5] ?? '';

    if (extraBlock) currentBlock = extraBlock;
    if (!parsedTime || !currentDateIso || !rawActivity) continue;

    const combinedText =
      extraRoom && !rawActivity.toLowerCase().includes(extraRoom.toLowerCase())
        ? `${rawActivity} / ${extraRoom}`
        : rawActivity;
    const { title, locationRaw, roomTokens } = extractTitleAndLocation(combinedText);
    const lecturers = extractLecturers(combinedText, extraLecturer);
    const startCompact = parsedTime.startTime.replace(':', '');
    const hash = stableHash(`${cohortId}|${currentDateIso}|${parsedTime.slot}|${combinedText}`);
    const uid = `fk-udinus-${cohortId}-${currentDateIso}-${startCompact}-${hash}@dinus.ac.id`;

    events.push({
      uid,
      id: `${cohortId}-${currentDateIso}-${startCompact}-${i + 1}`,
      cohort: cohortId,
      cohortLabel: cohort.label,
      weekLabel: 'Jadwal Sheet',
      weekKey: `sheet-${cohortId}`,
      dayName: currentDayName,
      dateLabel: currentDateLabel,
      dateRaw: currentDateRaw,
      dateIso: currentDateIso,
      timeSlot: parsedTime.slot,
      startTime: parsedTime.startTime,
      endTime: parsedTime.endTime,
      blockTitle: currentBlock,
      rawText: combinedText,
      title,
      locationRaw,
      roomTokens,
      lecturers,
      category: detectCategory(combinedText),
      sourceLine: i + 1,
    });
  }

  return events;
}

export function mergeCohortEventsIntoSchedule(
  baseMaster: ParsedSchedule,
  cohortOverrides: Partial<Record<CohortId, ScheduleEvent[]>>
): ParsedSchedule {
  const overrideIds = new Set(Object.keys(cohortOverrides) as CohortId[]);
  const keptEvents = baseMaster.events.filter((e) => !overrideIds.has(e.cohort));
  const combined = [...keptEvents];

  for (const id of overrideIds) {
    const list = cohortOverrides[id];
    if (list) combined.push(...list);
  }

  const cohortOrder = new Map(COHORT_LIST.map((c, idx) => [c.id, idx]));
  combined.sort((a, b) => {
    if (a.dateIso !== b.dateIso) return a.dateIso.localeCompare(b.dateIso);
    if (a.startTime !== b.startTime) return a.startTime.localeCompare(b.startTime);
    return (cohortOrder.get(a.cohort) ?? 99) - (cohortOrder.get(b.cohort) ?? 99);
  });

  // Rebuild matrix rows reflecting overrides for existing dates/slots
  const eventIndex = new Map<string, ScheduleEvent>();
  for (const ev of combined) {
    eventIndex.set(`${ev.dateIso}|${ev.timeSlot}|${ev.cohort}`, ev);
  }

  const matrixRows: MatrixRow[] = baseMaster.matrixRows.map((row) => {
    if (row.kind !== 'slot') return row;
    const cells: Partial<Record<CohortId, ScheduleEvent>> = { ...row.cells };
    let hasAnyEvent = false;
    for (const c of COHORT_LIST) {
      if (overrideIds.has(c.id)) {
        const hit = eventIndex.get(`${row.dateIso}|${row.timeSlot}|${c.id}`);
        if (hit) cells[c.id] = hit;
        else delete cells[c.id];
      }
      if (cells[c.id]) hasAnyEvent = true;
    }
    return { ...row, cells, hasAnyEvent };
  });

  const roomSet = new Set<string>();
  for (const ev of combined) {
    for (const r of ev.roomTokens) roomSet.add(r);
  }

  return {
    events: combined,
    matrixRows,
    weeks: baseMaster.weeks,
    roomList: Array.from(roomSet).sort((a, b) => a.localeCompare(b, 'id', { numeric: true })),
    totalRows: baseMaster.totalRows,
  };
}

export function computeScheduleDiff(
  previous: ScheduleEvent[],
  next: ScheduleEvent[]
): DiffChange[] {
  const keyOf = (e: ScheduleEvent) => `${e.cohort}|${e.dateIso}|${e.timeSlot}`;
  const prevMap = new Map<string, ScheduleEvent>();
  const nextMap = new Map<string, ScheduleEvent>();

  for (const e of previous) prevMap.set(keyOf(e), e);
  for (const e of next) nextMap.set(keyOf(e), e);

  const changes: DiffChange[] = [];

  for (const [k, nxt] of nextMap) {
    const prv = prevMap.get(k);
    if (!prv) {
      changes.push({
        kind: 'added',
        cohort: nxt.cohort,
        dateIso: nxt.dateIso,
        timeSlot: nxt.timeSlot,
        summary: `${nxt.cohortLabel} · ${nxt.dateLabel} ${nxt.timeSlot}`,
        after: nxt.rawText,
      });
    } else if (prv.rawText !== nxt.rawText) {
      changes.push({
        kind: 'modified',
        cohort: nxt.cohort,
        dateIso: nxt.dateIso,
        timeSlot: nxt.timeSlot,
        summary: `${nxt.cohortLabel} · ${nxt.dateLabel} ${nxt.timeSlot}`,
        before: prv.rawText,
        after: nxt.rawText,
      });
    }
  }

  for (const [k, prv] of prevMap) {
    if (!nextMap.has(k)) {
      changes.push({
        kind: 'removed',
        cohort: prv.cohort,
        dateIso: prv.dateIso,
        timeSlot: prv.timeSlot,
        summary: `${prv.cohortLabel} · ${prv.dateLabel} ${prv.timeSlot}`,
        before: prv.rawText,
      });
    }
  }

  changes.sort((a, b) => {
    if (a.dateIso !== b.dateIso) return a.dateIso.localeCompare(b.dateIso);
    return a.timeSlot.localeCompare(b.timeSlot);
  });

  return changes;
}

export interface RoomConflict {
  key: string;
  dateIso: string;
  dateLabel: string;
  dayName: string;
  timeSlot: string;
  room: string;
  events: ScheduleEvent[];
}

export interface LecturerConflict {
  key: string;
  lecturer: string;
  lecturerKey: string;
  dateIso: string;
  dateLabel: string;
  dayName: string;
  overlapRange: string;
  isCrossCohort: boolean;
  events: ScheduleEvent[];
}

export function detectRoomConflicts(events: ScheduleEvent[]): RoomConflict[] {
  const byDateAndRoom = new Map<string, ScheduleEvent[]>();

  for (const ev of events) {
    if (ev.category === 'Libur') continue;
    for (const room of ev.roomTokens) {
      if (room === 'Online') continue;
      const key = `${ev.dateIso}|${room}`;
      const list = byDateAndRoom.get(key) ?? [];
      list.push(ev);
      byDateAndRoom.set(key, list);
    }
  }

  const seenGroups = new Map<string, RoomConflict>();
  for (const [key, list] of byDateAndRoom) {
    if (list.length < 2) continue;
    const room = key.split('|')[1];
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        const check = intervalsOverlap(a.startTime, a.endTime, b.startTime, b.endTime);
        if (!check.overlap) continue;
        const groupKey = `${a.dateIso}|${check.rangeLabel}|${room}`;
        const existing = seenGroups.get(groupKey);
        if (existing) {
          if (!existing.events.some((e) => e.id === a.id)) existing.events.push(a);
          if (!existing.events.some((e) => e.id === b.id)) existing.events.push(b);
        } else {
          seenGroups.set(groupKey, {
            key: groupKey,
            dateIso: a.dateIso,
            dateLabel: a.dateLabel,
            dayName: a.dayName,
            timeSlot: check.rangeLabel,
            room,
            events: [a, b],
          });
        }
      }
    }
  }

  return Array.from(seenGroups.values()).sort((a, b) => {
    if (a.dateIso !== b.dateIso) return a.dateIso.localeCompare(b.dateIso);
    return a.timeSlot.localeCompare(b.timeSlot);
  });
}

export function detectLecturerConflicts(events: ScheduleEvent[]): LecturerConflict[] {
  const byDateAndLecturer = new Map<
    string,
    { displayName: string; lecturerKey: string; events: ScheduleEvent[] }
  >();

  for (const ev of events) {
    if (ev.category === 'Libur') continue;
    const names = ev.lecturers && ev.lecturers.length > 0 ? ev.lecturers : extractLecturers(ev.rawText);
    for (const name of names) {
      const lKey = normalizeLecturerKey(name);
      if (!lKey) continue;
      const bucketKey = `${ev.dateIso}|${lKey}`;
      const existing = byDateAndLecturer.get(bucketKey);
      if (existing) {
        if (!existing.events.some((e) => e.id === ev.id)) existing.events.push(ev);
      } else {
        byDateAndLecturer.set(bucketKey, {
          displayName: name,
          lecturerKey: lKey,
          events: [ev],
        });
      }
    }
  }

  const seenGroups = new Map<string, LecturerConflict>();
  for (const bucket of byDateAndLecturer.values()) {
    const list = bucket.events;
    if (list.length < 2) continue;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        const check = intervalsOverlap(a.startTime, a.endTime, b.startTime, b.endTime);
        if (!check.overlap) continue;
        const groupKey = `${a.dateIso}|${check.rangeLabel}|${bucket.lecturerKey}`;
        const existing = seenGroups.get(groupKey);
        if (existing) {
          if (!existing.events.some((e) => e.id === a.id)) existing.events.push(a);
          if (!existing.events.some((e) => e.id === b.id)) existing.events.push(b);
          existing.isCrossCohort = new Set(existing.events.map((e) => e.cohort)).size > 1;
        } else {
          seenGroups.set(groupKey, {
            key: groupKey,
            lecturer: bucket.displayName,
            lecturerKey: bucket.lecturerKey,
            dateIso: a.dateIso,
            dateLabel: a.dateLabel,
            dayName: a.dayName,
            overlapRange: check.rangeLabel,
            isCrossCohort: a.cohort !== b.cohort,
            events: [a, b],
          });
        }
      }
    }
  }

  return Array.from(seenGroups.values()).sort((a, b) => {
    if (a.dateIso !== b.dateIso) return a.dateIso.localeCompare(b.dateIso);
    return a.overlapRange.localeCompare(b.overlapRange);
  });
}

export function listUniqueLecturers(events: ScheduleEvent[]): string[] {
  const map = new Map<string, string>();
  for (const ev of events) {
    const names = ev.lecturers && ev.lecturers.length > 0 ? ev.lecturers : extractLecturers(ev.rawText);
    for (const n of names) {
      const k = normalizeLecturerKey(n);
      if (k && !map.has(k)) map.set(k, n);
    }
  }
  return Array.from(map.values()).sort((a, b) => a.localeCompare(b, 'id'));
}
