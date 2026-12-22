export interface KrmScheduleRow {
  id: string;
  mataKuliah: string;
  klpk: string;
  kdmk: string;
  progdi: string;
  tanggal: string;
  jam: string;
  ruang: string;
  topic: string;
}

export interface KrmLecturerRecord {
  id: string;
  nama: string;
  nppNidnSerdik: string;
  jabatanFungsional: string;
  email: string;
  rows: KrmScheduleRow[];
}

export interface KrmDocumentSettings {
  docCode: string; // e.g. FM-UDINUS-BM-03-01/R01
  semester: 'Ganjil' | 'Genap';
  academicYear: string; // e.g. 2026-2027
  city: string; // e.g. Semarang
  signDate: string; // e.g. 03 September 2026
  logoDataUrl: string | null;
}

export const KRM_CSV_TEMPLATE = [
  'Nama Dosen,NPP | NIDN | SERDIK,Jabatan Fungsional,Email,Nama Mata Kuliah,Klpk,Kdmk,Progdi,Tanggal,Jam,Ruang,Topic / Materi',
  '"dr. Contoh Nama, Sp.PD","0686.11.2024.xxx / 0631xxxxxx","Tenaga Pengajar (TP)","nama.dosen@dsn.dinus.ac.id","MEKANISME DASAR PENYAKIT","K11.301","K11.01301","Ked - S1","Selasa, 08 Oktober 2026","7:00:00 - 8:40:00","L.3.7","Kuliah: Pengantar & Pembahasan Kasus"',
  '"dr. Contoh Nama, Sp.PD","0686.11.2024.xxx / 0631xxxxxx","Tenaga Pengajar (TP)","nama.dosen@dsn.dinus.ac.id","DASAR DIAGNOSA DAN TERAPI","K11.301-T1","K11.01302","Ked - S1","Senin, 04 November 2026","7:00:00 - 8:40:00","Tutorial 1","Tutorial step 1-5: Diskusi Kasus"',
].join('\n');
