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

function isBlockHeaderLine(row: string[]): boolean {
  const c0 = (row[0] ?? '').trim();
  const c1 = (row[1] ?? '').trim();
  if (c0 || c1) return false;
  const nonEmpty = row.slice(2).filter((v) => v.trim().length > 0);
  if (nonEmpty.length === 0) return false;
  return nonEmpty.every((cell) => /angkatan|blok|mgg|skripsi|koas/i.test(cell));
}

function isWeekHeaderLine(row: string[]): boolean {
  const c0 = (row[0] ?? '').trim();
  return /^minggu\s*\d/i.test(c0);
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
    const padded = Array.from({ length: 8 }, (_, idx) => (rawRow[idx] ?? '').trim());
    const hasContent = padded.some((v) => v.length > 0);
    if (!hasContent) continue;

    // 1. Week Header Row (e.g. "Minggu 1 / Minggu 7", "minggu 7")
    if (isWeekHeaderLine(padded)) {
      currentWeekLabel = normalizeWeekLabel(padded[0]);
      const baseNumMatch = currentWeekLabel.match(/Minggu\s*(\d+)/i);
      const baseKey = baseNumMatch
        ? `minggu-${baseNumMatch[1]}`
        : stableHash(currentWeekLabel.toLowerCase());
      currentWeekKey = weekMap.has(baseKey) ? `${baseKey}-${i}` : baseKey;

      const updatedBlocks: Partial<Record<CohortId, string>> = {};
      for (const cohort of COHORT_LIST) {
        const val = padded[cohort.sheetColumnIndex];
        if (!val) continue;
        if (isActivityLikeHeaderText(val)) {
          // Real edge case in attached file line 274: activity accidentally placed on week header row
          pendingCarryover[cohort.id] = { rawText: val, sourceLine };
        } else {
          activeBlocks[cohort.id] = val;
          updatedBlocks[cohort.id] = val;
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

    // 2. Mid-week Block Header Row (e.g. line 83 BLOK GIZI KLINIK & MARS_Mgg1/ Angkatan 2024)
    if (isBlockHeaderLine(padded)) {
      const changedBlocks: Partial<Record<CohortId, string>> = {};
      for (const cohort of COHORT_LIST) {
        const val = padded[cohort.sheetColumnIndex];
        if (val) {
          activeBlocks[cohort.id] = val;
          changedBlocks[cohort.id] = val;
        }
      }
      matrixRows.push({
        kind: 'block-update',
        label: 'Pergantian Blok',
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

    for (const cohort of COHORT_LIST) {
      let cellText = padded[cohort.sheetColumnIndex];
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

    if (extraBlock) currentBlock = extraBlock;
    if (!parsedTime || !currentDateIso || !rawActivity) continue;

    const combinedText =
      extraRoom && !rawActivity.toLowerCase().includes(extraRoom.toLowerCase())
        ? `${rawActivity} / ${extraRoom}`
        : rawActivity;
    const { title, locationRaw, roomTokens } = extractTitleAndLocation(combinedText);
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

export function detectRoomConflicts(events: ScheduleEvent[]): RoomConflict[] {
  const bucket = new Map<string, ScheduleEvent[]>();

  for (const ev of events) {
    if (ev.category === 'Libur') continue;
    for (const room of ev.roomTokens) {
      if (room === 'Online') continue;
      const key = `${ev.dateIso}|${ev.timeSlot}|${room}`;
      const list = bucket.get(key) ?? [];
      list.push(ev);
      bucket.set(key, list);
    }
  }

  const conflicts: RoomConflict[] = [];
  for (const [key, list] of bucket) {
    // Only flag when 2+ different cohorts/events occupy the exact same room and slot
    if (list.length > 1) {
      const sample = list[0];
      const room = key.split('|')[2];
      conflicts.push({
        key,
        dateIso: sample.dateIso,
        dateLabel: sample.dateLabel,
        dayName: sample.dayName,
        timeSlot: sample.timeSlot,
        room,
        events: list,
      });
    }
  }

  return conflicts.sort((a, b) => {
    if (a.dateIso !== b.dateIso) return a.dateIso.localeCompare(b.dateIso);
    return a.timeSlot.localeCompare(b.timeSlot);
  });
}
