import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  extractLecturers,
  normalizeLecturerKey,
  parseCsvMatrix,
} from './scheduleParser.ts';
import type { ScheduleEvent } from './scheduleTypes.ts';
import type {
  KrmDocumentSettings,
  KrmLecturerRecord,
  KrmScheduleRow,
} from './krmTypes.ts';

function getLastTableFinalY(doc: jsPDF, fallback: number): number {
  const maybe = doc as jsPDF & { lastAutoTable?: { finalY?: number } };
  return maybe.lastAutoTable?.finalY ?? fallback;
}

function formatTimeForKrm(startTime: string, endTime: string): string {
  const stripLeadingZero = (hhmm: string) => {
    const [h, m] = hhmm.split(':');
    return `${parseInt(h || '0', 10)}:${m || '00'}:00`;
  };
  return `${stripLeadingZero(startTime)} - ${stripLeadingZero(endTime)}`;
}

function formatSemesterTermCode(settings: KrmDocumentSettings): string {
  const yearStart = settings.academicYear.match(/\d{4}/)?.[0] ?? '2026';
  const term = settings.semester === 'Ganjil' ? '1' : '2';
  return `${yearStart}${term}`;
}

export function buildKrmFilename(
  lecturer: KrmLecturerRecord,
  settings: KrmDocumentSettings
): string {
  const termCode = formatSemesterTermCode(settings);
  const safeName = lecturer.nama
    .trim()
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/,/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 80);
  return `${termCode}_KRM_${safeName || 'Dosen'}.pdf`;
}

/**
 * Generates KRM lecturer records automatically from active schedule events
 * whenever lecturer names exist in the spreadsheet.
 */
export function buildKrmRecordsFromSchedule(
  events: ScheduleEvent[]
): KrmLecturerRecord[] {
  const map = new Map<string, KrmLecturerRecord>();

  for (const ev of events) {
    if (ev.category === 'Libur') continue;
    const names =
      ev.lecturers && ev.lecturers.length > 0
        ? ev.lecturers
        : extractLecturers(ev.rawText);
    if (names.length === 0) continue;

    for (const name of names) {
      const key = normalizeLecturerKey(name);
      if (!key) continue;

      let rec = map.get(key);
      if (!rec) {
        rec = {
          id: `sch-${key}`,
          nama: name,
          nppNidnSerdik: '',
          jabatanFungsional: '',
          email: '',
          rows: [],
        };
        map.set(key, rec);
      }

      const cleanMk = ev.blockTitle.split('/')[0]?.trim() || ev.blockTitle;
      const row: KrmScheduleRow = {
        id: `row-${ev.id}-${key}`,
        mataKuliah: cleanMk.toUpperCase(),
        klpk: ev.cohortLabel.replace('Angkatan ', 'AKT '),
        kdmk: '-',
        progdi: 'Ked - S1',
        tanggal: `${ev.dayName}, ${ev.dateLabel}`,
        jam: formatTimeForKrm(ev.startTime, ev.endTime),
        ruang: ev.locationRaw || '-',
        topic: ev.title,
      };
      rec.rows.push(row);
    }
  }

  return Array.from(map.values()).sort((a, b) =>
    a.nama.localeCompare(b.nama, 'id')
  );
}

/**
 * Parses an uploaded KRM CSV sheet into lecturer records.
 * Expects columns matching:
 *   Nama Dosen | NPP | NIDN | SERDIK | Jabatan Fungsional | Email |
 *   Nama Mata Kuliah | Klpk | Kdmk | Progdi | Tanggal | Jam | Ruang | Topic / Materi
 */
export function parseKrmCsv(csvText: string): KrmLecturerRecord[] {
  const matrix = parseCsvMatrix(csvText);
  if (matrix.length === 0) return [];

  const headerRow = matrix[0].map((h) => h.trim().toLowerCase());
  const findCol = (patterns: RegExp[], fallback: number): number => {
    const idx = headerRow.findIndex((h) => patterns.some((re) => re.test(h)));
    return idx >= 0 ? idx : fallback;
  };

  const hasHeader = headerRow.some((h) =>
    /nama dosen|mata kuliah|kdmk|progdi|npp|nidn|topic|materi/i.test(h)
  );
  const startRow = hasHeader ? 1 : 0;

  const colNama = hasHeader ? findCol([/nama\s*dosen/, /^dosen$/, /^pengajar$/], 0) : 0;
  const colNpp = hasHeader ? findCol([/npp|nidn|serdik/], 1) : 1;
  const colJabatan = hasHeader ? findCol([/jabatan|fungsional/], 2) : 2;
  const colEmail = hasHeader ? findCol([/email|surel/], 3) : 3;
  const colMk = hasHeader ? findCol([/mata\s*kuliah|blok|^mk$/], 4) : 4;
  const colKlpk = hasHeader ? findCol([/klpk|kelompok|kelas|angkatan/], 5) : 5;
  const colKdmk = hasHeader ? findCol([/kdmk|kode/], 6) : 6;
  const colProgdi = hasHeader ? findCol([/progdi|prodi/], 7) : 7;
  const colTanggal = hasHeader ? findCol([/tanggal|hari|tgl/], 8) : 8;
  const colJam = hasHeader ? findCol([/jam|waktu/], 9) : 9;
  const colRuang = hasHeader ? findCol([/ruang|lokasi/], 10) : 10;
  const colTopic = hasHeader ? findCol([/topic|materi|topik|kegiatan/], 11) : 11;

  const map = new Map<string, KrmLecturerRecord>();
  let lastNama = '';

  for (let i = startRow; i < matrix.length; i++) {
    const r = matrix[i].map((c) => c.trim());
    if (r.every((v) => !v)) continue;

    const rawNama = r[colNama] || lastNama;
    if (!rawNama) continue;
    lastNama = rawNama;

    const key = normalizeLecturerKey(rawNama) || rawNama.toLowerCase();
    let rec = map.get(key);
    if (!rec) {
      rec = {
        id: `csv-${key}`,
        nama: rawNama,
        nppNidnSerdik: r[colNpp] || '',
        jabatanFungsional: r[colJabatan] || '',
        email: r[colEmail] || '',
        rows: [],
      };
      map.set(key, rec);
    } else {
      if (!rec.nppNidnSerdik && r[colNpp]) rec.nppNidnSerdik = r[colNpp];
      if (!rec.jabatanFungsional && r[colJabatan]) rec.jabatanFungsional = r[colJabatan];
      if (!rec.email && r[colEmail]) rec.email = r[colEmail];
    }

    const mk = r[colMk] || '';
    const tanggal = r[colTanggal] || '';
    const jam = r[colJam] || '';
    const topic = r[colTopic] || '';
    if (!mk && !tanggal && !jam && !topic) continue;

    rec.rows.push({
      id: `krm-row-${i}-${rec.rows.length}`,
      mataKuliah: mk,
      klpk: r[colKlpk] || '',
      kdmk: r[colKdmk] || '',
      progdi: r[colProgdi] || 'Ked - S1',
      tanggal,
      jam,
      ruang: r[colRuang] || '',
      topic,
    });
  }

  return Array.from(map.values()).sort((a, b) =>
    a.nama.localeCompare(b.nama, 'id')
  );
}

function drawEmblemFallback(doc: jsPDF, cx: number, cy: number): void {
  doc.setDrawColor(11, 59, 110);
  doc.setLineWidth(0.5);
  doc.circle(cx, cy, 10, 'S');
  doc.setLineWidth(0.25);
  doc.circle(cx, cy, 8.2, 'S');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.setTextColor(11, 59, 110);
  doc.text('UDINUS', cx, cy + 1, { align: 'center' });
  doc.setFontSize(4.5);
  doc.text('FK', cx, cy - 2.6, { align: 'center' });
  doc.setTextColor(0, 0, 0);
}

function drawLecturerMetaBlock(
  doc: jsPDF,
  lecturer: KrmLecturerRecord,
  startY: number
): number {
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  const rows: [string, string][] = [
    ['Nama', lecturer.nama || '-'],
    ['NPP | NIDN | SERDIK', lecturer.nppNidnSerdik || '-'],
    ['Jabatan Fungsional', lecturer.jabatanFungsional || '-'],
    ['Email', lecturer.email || '-'],
  ];
  let y = startY;
  for (const [label, value] of rows) {
    doc.text(label, 22, y);
    doc.text(':', 64, y);
    doc.text(value, 69, y);
    y += 5;
  }
  return y;
}

function drawScheduleTable(
  doc: jsPDF,
  rows: KrmScheduleRow[],
  startY: number
): number {
  const body = rows.map((r) => [
    r.mataKuliah,
    r.klpk,
    r.kdmk,
    r.progdi,
    r.tanggal,
    r.jam,
    r.ruang,
    r.topic,
  ]);

  autoTable(doc, {
    startY,
    margin: { left: 14, right: 14, top: 16, bottom: 16 },
    theme: 'grid',
    showHead: 'everyPage',
    rowPageBreak: 'avoid',
    styles: {
      font: 'helvetica',
      fontSize: 8.2,
      cellPadding: 2.2,
      textColor: [0, 0, 0],
      lineColor: [0, 0, 0],
      lineWidth: 0.25,
      valign: 'top',
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [212, 214, 218],
      textColor: [0, 0, 0],
      fontStyle: 'bold',
      halign: 'center',
      valign: 'middle',
      lineColor: [0, 0, 0],
      lineWidth: 0.25,
    },
    columnStyles: {
      0: { cellWidth: 46 },
      1: { cellWidth: 21 },
      2: { cellWidth: 22 },
      3: { cellWidth: 18, halign: 'center' },
      4: { cellWidth: 38 },
      5: { cellWidth: 29, halign: 'center' },
      6: { cellWidth: 20 },
      7: { cellWidth: 75 },
    },
    head: [
      [
        'Nama Mata Kuliah',
        'Klpk',
        'Kdmk',
        'Progdi',
        'Tanggal',
        'Jam',
        'Ruang',
        'Topic / Materi',
      ],
    ],
    body: body.length > 0 ? body : [['-', '-', '-', '-', '-', '-', '-', 'Belum ada jadwal mengajar']],
  });

  return getLastTableFinalY(doc, startY + 12);
}

function appendLecturerKrmPages(
  doc: jsPDF,
  lecturer: KrmLecturerRecord,
  settings: KrmDocumentSettings,
  isFirstLecturer: boolean
): void {
  if (!isFirstLecturer) {
    doc.addPage('a4', 'landscape');
  }

  const pageWidth = doc.internal.pageSize.getWidth(); // 297mm
  const pageHeight = doc.internal.pageSize.getHeight(); // 210mm

  // ===== PAGE 1+: PERNYATAAN KESANGGUPAN MENGAJAR =====
  if (settings.logoDataUrl) {
    try {
      const format = settings.logoDataUrl.includes('image/jpeg') ? 'JPEG' : 'PNG';
      doc.addImage(settings.logoDataUrl, format, 16, 12, 22, 22);
    } catch {
      drawEmblemFallback(doc, 27, 23);
    }
  } else {
    drawEmblemFallback(doc, 27, 23);
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(settings.docCode || 'FM-UDINUS-BM-03-01/R01', pageWidth - 14, 21, {
    align: 'right',
  });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('PERNYATAAN KESANGGUPAN MENGAJAR', pageWidth / 2, 31, {
    align: 'center',
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text('Saya yang bertanda tangan di bawah ini :', 14, 45);

  const afterMetaY = drawLecturerMetaBlock(doc, lecturer, 53);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.2);
  doc.text(
    `Menyatakan BERSEDIA & SANGGUP menjadi dosen pengampu pada Semester ${settings.semester}, Thn . Akademik ${settings.academicYear}`,
    14,
    afterMetaY + 5
  );
  doc.text(
    'Untuk MATA KULIAH dengan JADWAL TETAP sebagaimana tersebut dalam tabel di bawah ini dan tidak akan melakukan penggantian jadwal di kemudian hari',
    14,
    afterMetaY + 11
  );

  const afterTable1Y = drawScheduleTable(doc, lecturer.rows, afterMetaY + 15);

  // Signature + catatan block (move to next page if insufficient room)
  let sigY = afterTable1Y + 9;
  if (sigY + 50 > pageHeight - 10) {
    doc.addPage('a4', 'landscape');
    sigY = 24;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('Catatan :', 14, sigY);
  doc.setFont('helvetica', 'normal');
  doc.text(
    'Bila ada perubahan jadwal karena sesuatu hal, hubungi TU masing-masing',
    14,
    sigY + 6
  );

  const rightCenter = pageWidth - 65;
  doc.text(`${settings.city || 'Semarang'}, ${settings.signDate}`, rightCenter, sigY + 6, {
    align: 'center',
  });
  doc.text('Dosen Yang Bersangkutan,', rightCenter, sigY + 12, {
    align: 'center',
  });
  doc.setFont('helvetica', 'normal');
  doc.text(lecturer.nama || '______________________', rightCenter, sigY + 34, {
    align: 'center',
  });

  // Left boxed archive instruction
  const boxY = sigY + 39;
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.3);
  doc.rect(14, boxY, 162, 7.5);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.text(
    'Lembar ini untuk dikembalikan ke TU Fakultas, untuk diarsip sebagai bukti kesanggupan dan bukti adanya data',
    16,
    boxY + 5
  );

  // ===== LAST PAGE: KARTU RENCANA MENGAJAR =====
  doc.addPage('a4', 'landscape');

  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.35);
  doc.rect(14, 14, pageWidth - 28, 19);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('KARTU RENCANA MENGAJAR', pageWidth / 2, 22, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10.5);
  const slashYear = settings.academicYear.replace('-', '/');
  doc.text(
    `SEMESTER ${settings.semester.toUpperCase()} ${slashYear}`,
    pageWidth / 2,
    29,
    { align: 'center' }
  );

  const afterMeta2Y = drawLecturerMetaBlock(doc, lecturer, 45);
  const afterTable2Y = drawScheduleTable(doc, lecturer.rows, afterMeta2Y + 4);

  let notesY = afterTable2Y + 8;
  if (notesY + 24 > pageHeight - 10) {
    doc.addPage('a4', 'landscape');
    notesY = 22;
  }

  const notes = [
    '1.  Lembar ini untuk disimpan sebagai pegangan mengajar',
    '2.  Manfaatkan SiAdin Dosen guna kelancaran Proses Belajar Mengajar Anda',
    '3.  Login SiAdin Dosen memerlukan aktivasi. Jika belum aktivasi silahkan hubungi TU masing-masing fakultas.',
    '4.  Gunakan official email Dosen untuk transaksi akademik anda.',
  ];
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.3);
  for (const line of notes) {
    doc.text(line, 18, notesY);
    notesY += 4.5;
  }
}

export function generateSingleKrmPdf(
  lecturer: KrmLecturerRecord,
  settings: KrmDocumentSettings
): void {
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
  });
  appendLecturerKrmPages(doc, lecturer, settings, true);
  doc.save(buildKrmFilename(lecturer, settings));
}

export function generateCombinedKrmPdf(
  lecturers: KrmLecturerRecord[],
  settings: KrmDocumentSettings
): void {
  if (lecturers.length === 0) return;
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
  });
  lecturers.forEach((lec, idx) => {
    appendLecturerKrmPages(doc, lec, settings, idx === 0);
  });
  const termCode = formatSemesterTermCode(settings);
  doc.save(`${termCode}_KRM_Gabungan_${lecturers.length}_Dosen.pdf`);
}
