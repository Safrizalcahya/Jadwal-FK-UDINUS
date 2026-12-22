import {
  AlertCircle,
  Check,
  Download,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Lock,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  buildKrmRecordsFromSchedule,
  generateCombinedKrmPdf,
  generateSingleKrmPdf,
  parseKrmCsv,
} from '../lib/krmPdf.ts';
import {
  KRM_CSV_TEMPLATE,
  type KrmDocumentSettings,
  type KrmLecturerRecord,
  type KrmScheduleRow,
} from '../lib/krmTypes.ts';
import {
  fetchAdminStatus,
  loginAdmin,
  setupAdminPassword,
} from '../lib/scheduleClient.ts';
import type {
  AdminStatus,
  ParsedSchedule,
  ScheduleApiResponse,
} from '../lib/scheduleTypes.ts';

interface KrmViewProps {
  schedule: ParsedSchedule;
  onDataUpdated: (next: ScheduleApiResponse) => void;
}

function defaultIndonesianToday(): string {
  try {
    return new Intl.DateTimeFormat('id-ID', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
    }).format(new Date());
  } catch {
    return '04 Januari 2027';
  }
}

export function KrmView({ schedule, onDataUpdated }: KrmViewProps) {
  const [adminStatus, setAdminStatus] = useState<AdminStatus | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [localModeEnabled, setLocalModeEnabled] = useState(false);

  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  const [settings, setSettings] = useState<KrmDocumentSettings>({
    docCode: 'FM-UDINUS-BM-03-01/R01',
    semester: 'Ganjil',
    academicYear: '2026-2027',
    city: 'Semarang',
    signDate: defaultIndonesianToday(),
    logoDataUrl: null,
  });

  const [lecturers, setLecturers] = useState<KrmLecturerRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [previewPage, setPreviewPage] = useState<'pernyataan' | 'krm'>('pernyataan');
  const [batchBusy, setBatchBusy] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  useEffect(() => {
    let active = true;
    fetchAdminStatus().then((status) => {
      if (active) {
        setAdminStatus(status);
        setCheckingAuth(false);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const canAccess =
    (adminStatus?.mode === 'server' && adminStatus.authenticated) ||
    (adminStatus?.mode === 'static' && localModeEnabled);

  // Auto-seed once from schedule when admin unlocks and list is empty (if schedule has lecturers)
  useEffect(() => {
    if (!canAccess || lecturers.length > 0) return;
    const fromSchedule = buildKrmRecordsFromSchedule(schedule.events);
    if (fromSchedule.length > 0) {
      setLecturers(fromSchedule);
      setSelectedId(fromSchedule[0].id);
      setCheckedIds(new Set(fromSchedule.map((l) => l.id)));
    }
  }, [canAccess, lecturers.length, schedule.events]);

  const filteredLecturers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return lecturers;
    return lecturers.filter(
      (l) =>
        l.nama.toLowerCase().includes(q) ||
        l.email.toLowerCase().includes(q) ||
        l.nppNidnSerdik.toLowerCase().includes(q)
    );
  }, [lecturers, search]);

  const selectedLecturer = useMemo(
    () => lecturers.find((l) => l.id === selectedId) ?? lecturers[0] ?? null,
    [lecturers, selectedId]
  );

  const handleAuthSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    if (!emailInput.trim()) {
      setNotice({ type: 'error', message: 'Masukkan email pemilik/admin terlebih dahulu.' });
      return;
    }
    if (adminStatus?.isSetupRequired) {
      if (passwordInput.length < 8) {
        setNotice({ type: 'error', message: 'Password admin minimal 8 karakter.' });
        return;
      }
      if (passwordInput !== passwordConfirm) {
        setNotice({ type: 'error', message: 'Konfirmasi password tidak cocok.' });
        return;
      }
      setAuthBusy(true);
      try {
        const { schedule: next, email } = await setupAdminPassword(emailInput, passwordInput);
        onDataUpdated(next);
        setAdminStatus({
          mode: 'server',
          configured: true,
          isSetupRequired: false,
          authenticated: true,
          email,
        });
        setEmailInput('');
        setPasswordInput('');
        setPasswordConfirm('');
      } catch (err) {
        setNotice({
          type: 'error',
          message: err instanceof Error ? err.message : 'Gagal mengatur password admin.',
        });
      } finally {
        setAuthBusy(false);
      }
      return;
    }

    if (!passwordInput) {
      setNotice({ type: 'error', message: 'Masukkan password admin.' });
      return;
    }
    setAuthBusy(true);
    try {
      const { schedule: next, email } = await loginAdmin(emailInput, passwordInput);
      onDataUpdated(next);
      setAdminStatus((prev) =>
        prev
          ? { ...prev, authenticated: true, email }
          : { mode: 'server', configured: true, isSetupRequired: false, authenticated: true, email }
      );
      setEmailInput('');
      setPasswordInput('');
    } catch (err) {
      setNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Email atau password admin tidak sesuai.',
      });
    } finally {
      setAuthBusy(false);
    }
  };

  const handleDownloadTemplate = () => {
    const blob = new Blob([KRM_CSV_TEMPLATE], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'template-krm-fk-udinus.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleImportCsv = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setNotice(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') return;
      const parsed = parseKrmCsv(reader.result);
      if (parsed.length === 0) {
        setNotice({
          type: 'error',
          message:
            'Tidak ditemukan data dosen pada berkas CSV. Gunakan tombol "Unduh Template CSV" untuk melihat format kolom yang sesuai.',
        });
        return;
      }
      setLecturers(parsed);
      setSelectedId(parsed[0].id);
      setCheckedIds(new Set(parsed.map((l) => l.id)));
      setNotice({
        type: 'success',
        message: `${parsed.length} dosen berhasil dimuat dari "${file.name}" (diproses lokal di memori).`,
      });
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  };

  const handlePullFromSchedule = () => {
    setNotice(null);
    const extracted = buildKrmRecordsFromSchedule(schedule.events);
    if (extracted.length === 0) {
      setNotice({
        type: 'error',
        message:
          'Nama dosen belum ditemukan di jadwal Gedung L saat ini. Silakan impor CSV KRM atau tambahkan dosen secara manual.',
      });
      return;
    }
    setLecturers(extracted);
    setSelectedId(extracted[0].id);
    setCheckedIds(new Set(extracted.map((l) => l.id)));
    setNotice({
      type: 'success',
      message: `${extracted.length} dosen berhasil ditarik dari jadwal aktif.`,
    });
  };

  const handleUploadLogo = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg'].includes(file.type)) {
      setNotice({ type: 'error', message: 'Logo harus berupa berkas PNG atau JPG.' });
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setNotice({ type: 'error', message: 'Ukuran logo maksimal 2 MB.' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setSettings((prev) => ({ ...prev, logoDataUrl: reader.result as string }));
        setNotice({ type: 'success', message: 'Logo resmi berhasil dipasang untuk cetak PDF.' });
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleAddLecturer = () => {
    const id = `manual-${Date.now()}`;
    const nextLec: KrmLecturerRecord = {
      id,
      nama: 'dr. Nama Dosen Baru',
      nppNidnSerdik: '',
      jabatanFungsional: 'Tenaga Pengajar (TP)',
      email: '',
      rows: [
        {
          id: `r-${Date.now()}`,
          mataKuliah: '',
          klpk: '',
          kdmk: '',
          progdi: 'Ked - S1',
          tanggal: '',
          jam: '7:00:00 - 8:40:00',
          ruang: '',
          topic: '',
        },
      ],
    };
    setLecturers((prev) => [...prev, nextLec]);
    setSelectedId(id);
    setCheckedIds((prev) => new Set([...prev, id]));
  };

  const handleDeleteLecturer = (id: string) => {
    setLecturers((prev) => {
      const filtered = prev.filter((l) => l.id !== id);
      if (selectedId === id) {
        setSelectedId(filtered[0]?.id ?? null);
      }
      return filtered;
    });
    setCheckedIds((prev) => {
      const copy = new Set(prev);
      copy.delete(id);
      return copy;
    });
  };

  const updateSelectedLecturerField = (
    field: keyof Omit<KrmLecturerRecord, 'id' | 'rows'>,
    value: string
  ) => {
    if (!selectedLecturer) return;
    setLecturers((prev) =>
      prev.map((l) => (l.id === selectedLecturer.id ? { ...l, [field]: value } : l))
    );
  };

  const addRowToSelected = () => {
    if (!selectedLecturer) return;
    const newRow: KrmScheduleRow = {
      id: `row-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      mataKuliah: '',
      klpk: '',
      kdmk: '',
      progdi: 'Ked - S1',
      tanggal: '',
      jam: '7:00:00 - 8:40:00',
      ruang: '',
      topic: '',
    };
    setLecturers((prev) =>
      prev.map((l) =>
        l.id === selectedLecturer.id ? { ...l, rows: [...l.rows, newRow] } : l
      )
    );
  };

  const updateRowField = (
    rowId: string,
    field: keyof Omit<KrmScheduleRow, 'id'>,
    value: string
  ) => {
    if (!selectedLecturer) return;
    setLecturers((prev) =>
      prev.map((l) =>
        l.id === selectedLecturer.id
          ? {
              ...l,
              rows: l.rows.map((r) => (r.id === rowId ? { ...r, [field]: value } : r)),
            }
          : l
      )
    );
  };

  const removeRowFromSelected = (rowId: string) => {
    if (!selectedLecturer) return;
    setLecturers((prev) =>
      prev.map((l) =>
        l.id === selectedLecturer.id
          ? { ...l, rows: l.rows.filter((r) => r.id !== rowId) }
          : l
      )
    );
  };

  const toggleCheck = (id: string) => {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleCheckAll = () => {
    if (checkedIds.size === lecturers.length && lecturers.length > 0) {
      setCheckedIds(new Set());
    } else {
      setCheckedIds(new Set(lecturers.map((l) => l.id)));
    }
  };

  const checkedLecturers = useMemo(
    () => lecturers.filter((l) => checkedIds.has(l.id)),
    [lecturers, checkedIds]
  );

  const handleBatchIndividualDownload = async () => {
    if (checkedLecturers.length === 0) return;
    setBatchBusy(true);
    try {
      for (const lec of checkedLecturers) {
        generateSingleKrmPdf(lec, settings);
        await new Promise((r) => setTimeout(r, 220));
      }
      setNotice({
        type: 'success',
        message: `${checkedLecturers.length} berkas PDF KRM berhasil diunduh.`,
      });
    } finally {
      setBatchBusy(false);
    }
  };

  const handleCombinedDownload = () => {
    if (checkedLecturers.length === 0) return;
    generateCombinedKrmPdf(checkedLecturers, settings);
    setNotice({
      type: 'success',
      message: `1 berkas PDF gabungan berisi ${checkedLecturers.length} dosen berhasil diunduh.`,
    });
  };

  if (checkingAuth) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-6 text-xs text-slate-500">
        Memeriksa status akses KRM Dosen...
      </div>
    );
  }

  // Gate behind owner auth on server mode, or privacy-first local mode notice on Netlify static host
  if (!canAccess) {
    return (
      <div className="space-y-6">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 text-balance">
            KRM &amp; Pernyataan Kesanggupan Mengajar
          </h1>
          <p className="text-sm text-slate-600 max-w-2xl">
            Khusus admin/pemilik untuk mencetak PDF resmi format <span className="font-mono">FM-UDINUS-BM-03-01/R01</span> (Pernyataan Kesanggupan Mengajar &amp; Kartu Rencana Mengajar) per dosen maupun massal.
          </p>
        </div>

        {notice && (
          <div className="flex items-start gap-2.5 px-4 py-3 rounded-md border bg-red-50 border-red-200 text-red-900 text-sm max-w-lg">
            <AlertCircle className="w-4 h-4 text-red-600 mt-0.5 shrink-0" />
            <span>{notice.message}</span>
          </div>
        )}

        {adminStatus?.mode === 'static' ? (
          <section className="bg-white border border-slate-200 rounded-lg p-6 max-w-2xl space-y-4">
            <div className="flex items-start gap-3">
              <ShieldCheck className="w-5 h-5 text-[#0B3B6E] shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1.5">
                <h2 className="text-base font-bold text-slate-900">
                  Data Dosen Terproteksi (Mode Lokal)
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Pada hosting publik Netlify, tidak ada data pribadi dosen (NPP, NIDN, email) yang disimpan di situs. Untuk tetap mencetak PDF KRM, Anda dapat membuka <strong>Mode Cetak Lokal</strong> dan memilih berkas CSV langsung dari komputer Anda — seluruh proses berjalan di memori browser dan otomatis terhapus saat halaman ditutup.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setLocalModeEnabled(true)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md bg-[#0B3B6E] hover:bg-[#082D54] text-white text-xs font-semibold cursor-pointer"
            >
              <FileText className="w-4 h-4" aria-hidden="true" />
              <span>Buka Generator KRM (Mode Lokal)</span>
            </button>
          </section>
        ) : (
          <section className="bg-white border border-slate-200 rounded-lg p-6 max-w-lg space-y-4">
            <div className="flex items-start gap-3">
              <Lock className="w-5 h-5 text-[#0B3B6E] shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <h2 className="text-base font-bold text-slate-900">
                  {adminStatus?.isSetupRequired
                    ? 'Buat Password Admin Terlebih Dahulu'
                    : 'Panel KRM Dosen (Khusus Admin)'}
                </h2>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Karena dokumen KRM memuat data NPP/NIDN dan email dosen, halaman ini dikunci khusus untuk{' '}
                  <span className="font-mono text-slate-900">safrizal.cahya@adm.dinus.ac.id</span>.
                </p>
              </div>
            </div>

            <form onSubmit={handleAuthSubmit} className="space-y-3">
              <div>
                <label
                  htmlFor="krm-admin-email"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Email Pemilik / Admin
                </label>
                <input
                  id="krm-admin-email"
                  type="email"
                  autoComplete="username"
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder="safrizal.cahya@adm.dinus.ac.id"
                  className="w-full h-10 px-3 rounded-md border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B3B6E]/25"
                />
              </div>

              <div>
                <label
                  htmlFor="krm-admin-pass"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  {adminStatus?.isSetupRequired
                    ? 'Password Admin Baru (minimal 8 karakter)'
                    : 'Password Pemilik / Admin'}
                </label>
                <input
                  id="krm-admin-pass"
                  type="password"
                  autoComplete={adminStatus?.isSetupRequired ? 'new-password' : 'current-password'}
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  className="w-full h-10 px-3 rounded-md border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B3B6E]/25"
                />
              </div>

              {adminStatus?.isSetupRequired && (
                <div>
                  <label
                    htmlFor="krm-admin-confirm"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Ulangi Password Admin
                  </label>
                  <input
                    id="krm-admin-confirm"
                    type="password"
                    value={passwordConfirm}
                    onChange={(e) => setPasswordConfirm(e.target.value)}
                    className="w-full h-10 px-3 rounded-md border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B3B6E]/25"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={authBusy}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md bg-[#0B3B6E] hover:bg-[#082D54] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {authBusy
                    ? 'Memverifikasi...'
                    : adminStatus?.isSetupRequired
                    ? 'Simpan & Buka Panel KRM'
                    : 'Masuk ke Panel KRM'}
                </span>
              </button>
            </form>
          </section>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header + Action Toolbar */}
      <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 text-balance">
            KRM &amp; Pernyataan Kesanggupan Mengajar
          </h1>
          <p className="text-sm text-slate-600">
            Cetak PDF landscape A4 sesuai format resmi <span className="font-mono">{settings.docCode}</span> (Halaman Pernyataan + Kartu Rencana Mengajar).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleDownloadTemplate}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 whitespace-nowrap cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Template CSV</span>
          </button>

          <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 whitespace-nowrap cursor-pointer">
            <Upload className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Impor CSV KRM</span>
            <input
              type="file"
              accept=".csv,text/csv,text/plain"
              onChange={handleImportCsv}
              className="hidden"
            />
          </label>

          <button
            type="button"
            onClick={handlePullFromSchedule}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Tarik dari Jadwal</span>
          </button>

          <button
            type="button"
            disabled={checkedLecturers.length === 0 || batchBusy}
            onClick={handleCombinedDownload}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[#0B3B6E] hover:bg-[#082D54] disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Unduh Gabungan ({checkedLecturers.length})</span>
          </button>

          <button
            type="button"
            disabled={checkedLecturers.length === 0 || batchBusy}
            onClick={handleBatchIndividualDownload}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-slate-800 whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{batchBusy ? 'Membuat PDF...' : `Unduh Per Dosen (${checkedLecturers.length})`}</span>
          </button>
        </div>
      </div>

      {notice && (
        <div
          role="status"
          className={`flex items-start gap-2.5 px-4 py-3 rounded-md border text-sm ${
            notice.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          {notice.type === 'success' ? (
            <Check className="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 text-red-600 mt-0.5 shrink-0" />
          )}
          <span>{notice.message}</span>
        </div>
      )}

      {/* Document Header Settings */}
      <section className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 items-end">
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Kode Formulir
            </label>
            <input
              type="text"
              value={settings.docCode}
              onChange={(e) => setSettings((s) => ({ ...s, docCode: e.target.value }))}
              className="w-full h-9 px-2.5 rounded-md border border-slate-300 text-xs font-mono text-slate-900"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Semester
            </label>
            <select
              value={settings.semester}
              onChange={(e) =>
                setSettings((s) => ({
                  ...s,
                  semester: e.target.value as 'Ganjil' | 'Genap',
                }))
              }
              className="w-full h-9 px-2.5 rounded-md border border-slate-300 text-xs text-slate-900 bg-white"
            >
              <option value="Ganjil">Ganjil</option>
              <option value="Genap">Genap</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Thn. Akademik
            </label>
            <input
              type="text"
              value={settings.academicYear}
              onChange={(e) => setSettings((s) => ({ ...s, academicYear: e.target.value }))}
              placeholder="2026-2027"
              className="w-full h-9 px-2.5 rounded-md border border-slate-300 text-xs text-slate-900"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Kota TTD
            </label>
            <input
              type="text"
              value={settings.city}
              onChange={(e) => setSettings((s) => ({ ...s, city: e.target.value }))}
              className="w-full h-9 px-2.5 rounded-md border border-slate-300 text-xs text-slate-900"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Tanggal TTD
            </label>
            <input
              type="text"
              value={settings.signDate}
              onChange={(e) => setSettings((s) => ({ ...s, signDate: e.target.value }))}
              className="w-full h-9 px-2.5 rounded-md border border-slate-300 text-xs text-slate-900"
            />
          </div>
          <div>
            <label className="w-full h-9 inline-flex items-center justify-center gap-1.5 px-3 rounded-md border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap">
              <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{settings.logoDataUrl ? 'Ganti Logo' : 'Upload Logo'}</span>
              <input
                type="file"
                accept="image/png,image/jpeg"
                onChange={handleUploadLogo}
                className="hidden"
              />
            </label>
          </div>
        </div>
      </section>

      {/* Main 2-column KRM Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Lecturer List */}
        <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={lecturers.length > 0 && checkedIds.size === lecturers.length}
                onChange={toggleCheckAll}
                className="rounded border-slate-300 accent-[#0B3B6E]"
              />
              <span>Daftar Dosen ({lecturers.length})</span>
            </label>
            <button
              type="button"
              onClick={handleAddLecturer}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0B3B6E] hover:underline cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Tambah</span>
            </button>
          </div>

          <div className="p-3 border-b border-slate-100">
            <div className="relative">
              <Search
                className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari nama dosen..."
                className="w-full h-8 pl-8 pr-2.5 rounded-md border border-slate-200 text-xs text-slate-900"
              />
            </div>
          </div>

          <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto">
            {filteredLecturers.length === 0 ? (
              <div className="px-4 py-10 text-center space-y-2 text-xs text-slate-500">
                <p>Belum ada daftar dosen.</p>
                <p>
                  Klik <strong>Impor CSV KRM</strong> atau <strong>Tambah</strong> untuk mulai membuat dokumen KRM.
                </p>
              </div>
            ) : (
              filteredLecturers.map((lec) => {
                const isActive = selectedLecturer?.id === lec.id;
                return (
                  <div
                    key={lec.id}
                    className={`px-4 py-3 flex items-start gap-2.5 transition-colors ${
                      isActive ? 'bg-[#EFF6FF]' : 'hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      aria-label={`Pilih ${lec.nama}`}
                      checked={checkedIds.has(lec.id)}
                      onChange={() => toggleCheck(lec.id)}
                      className="mt-1 rounded border-slate-300 accent-[#0B3B6E]"
                    />
                    <button
                      type="button"
                      onClick={() => setSelectedId(lec.id)}
                      className="flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <div className="text-xs font-semibold text-slate-900 truncate">
                        {lec.nama || 'Tanpa Nama'}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate mt-0.5 tabular-nums">
                        {lec.rows.length} sesi mengajar
                        {lec.email ? ` · ${lec.email}` : ''}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteLecturer(lec.id)}
                      aria-label={`Hapus ${lec.nama}`}
                      className="p-1 text-slate-400 hover:text-red-600 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* Right: Lecturer Editor + Live Official Preview */}
        <div className="lg:col-span-8 space-y-6">
          {!selectedLecturer ? (
            <div className="bg-white border border-slate-200 rounded-lg p-10 text-center space-y-3">
              <FileText className="w-8 h-8 text-slate-300 mx-auto" aria-hidden="true" />
              <div className="text-sm font-semibold text-slate-900">
                Siap membuat dokumen KRM PDF resmi
              </div>
              <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                Unduh <strong>Template CSV</strong>, isi daftar dosen beserta jadwal mengajarnya, lalu impor kembali untuk mengunduh PDF satu per satu maupun gabungan sekaligus.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={handleDownloadTemplate}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>Unduh Template CSV</span>
                </button>
                <button
                  type="button"
                  onClick={handleAddLecturer}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[#0B3B6E] hover:bg-[#082D54] text-white text-xs font-semibold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Tambah Dosen Manual</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Metadata editor */}
              <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-sm font-bold text-slate-900">
                    Data Identitas Dosen
                  </h2>
                  <button
                    type="button"
                    onClick={() => generateSingleKrmPdf(selectedLecturer, settings)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-[#0B3B6E] hover:bg-[#082D54] text-white text-xs font-semibold cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Unduh PDF Dosen Ini</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Nama Lengkap &amp; Gelar
                    </label>
                    <input
                      type="text"
                      value={selectedLecturer.nama}
                      onChange={(e) => updateSelectedLecturerField('nama', e.target.value)}
                      placeholder="Contoh: dr. Nama Lengkap, Sp.PK, MARS"
                      className="w-full h-9 px-3 rounded-md border border-slate-300 text-xs text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      NPP | NIDN | SERDIK
                    </label>
                    <input
                      type="text"
                      value={selectedLecturer.nppNidnSerdik}
                      onChange={(e) =>
                        updateSelectedLecturerField('nppNidnSerdik', e.target.value)
                      }
                      placeholder="Contoh: 0686.11.2024.xxx / 0631xxxxxx"
                      className="w-full h-9 px-3 rounded-md border border-slate-300 text-xs font-mono text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Jabatan Fungsional
                    </label>
                    <input
                      type="text"
                      value={selectedLecturer.jabatanFungsional}
                      onChange={(e) =>
                        updateSelectedLecturerField('jabatanFungsional', e.target.value)
                      }
                      placeholder="Contoh: Tenaga Pengajar (TP)"
                      className="w-full h-9 px-3 rounded-md border border-slate-300 text-xs text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Email Resmi Dosen
                    </label>
                    <input
                      type="email"
                      value={selectedLecturer.email}
                      onChange={(e) => updateSelectedLecturerField('email', e.target.value)}
                      placeholder="Contoh: nama.dosen@dsn.dinus.ac.id"
                      className="w-full h-9 px-3 rounded-md border border-slate-300 text-xs text-slate-900"
                    />
                  </div>
                </div>
              </section>

              {/* Editable teaching rows table */}
              <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                  <h2 className="text-xs font-bold text-slate-900">
                    Baris Jadwal Mengajar ({selectedLecturer.rows.length})
                  </h2>
                  <button
                    type="button"
                    onClick={addRowToSelected}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#0B3B6E] hover:underline cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Tambah Baris</span>
                  </button>
                </div>

                <div className="overflow-x-auto matrix-scroll">
                  <table className="w-full border-collapse min-w-[920px] text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600">
                      <tr>
                        <th className="px-2 py-2 text-left font-semibold">Nama Mata Kuliah</th>
                        <th className="px-2 py-2 text-left font-semibold w-24">Klpk</th>
                        <th className="px-2 py-2 text-left font-semibold w-24">Kdmk</th>
                        <th className="px-2 py-2 text-left font-semibold w-20">Progdi</th>
                        <th className="px-2 py-2 text-left font-semibold w-36">Tanggal</th>
                        <th className="px-2 py-2 text-left font-semibold w-32">Jam</th>
                        <th className="px-2 py-2 text-left font-semibold w-24">Ruang</th>
                        <th className="px-2 py-2 text-left font-semibold">Topic / Materi</th>
                        <th className="px-2 py-2 w-8" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {selectedLecturer.rows.map((r) => (
                        <tr key={r.id}>
                          <td className="p-1">
                            <input
                              type="text"
                              value={r.mataKuliah}
                              onChange={(e) =>
                                updateRowField(r.id, 'mataKuliah', e.target.value)
                              }
                              className="w-full h-8 px-2 rounded border border-slate-200 text-xs"
                            />
                          </td>
                          <td className="p-1">
                            <input
                              type="text"
                              value={r.klpk}
                              onChange={(e) => updateRowField(r.id, 'klpk', e.target.value)}
                              className="w-full h-8 px-2 rounded border border-slate-200 text-xs"
                            />
                          </td>
                          <td className="p-1">
                            <input
                              type="text"
                              value={r.kdmk}
                              onChange={(e) => updateRowField(r.id, 'kdmk', e.target.value)}
                              className="w-full h-8 px-2 rounded border border-slate-200 text-xs font-mono"
                            />
                          </td>
                          <td className="p-1">
                            <input
                              type="text"
                              value={r.progdi}
                              onChange={(e) => updateRowField(r.id, 'progdi', e.target.value)}
                              className="w-full h-8 px-2 rounded border border-slate-200 text-xs"
                            />
                          </td>
                          <td className="p-1">
                            <input
                              type="text"
                              value={r.tanggal}
                              onChange={(e) =>
                                updateRowField(r.id, 'tanggal', e.target.value)
                              }
                              className="w-full h-8 px-2 rounded border border-slate-200 text-xs"
                            />
                          </td>
                          <td className="p-1">
                            <input
                              type="text"
                              value={r.jam}
                              onChange={(e) => updateRowField(r.id, 'jam', e.target.value)}
                              className="w-full h-8 px-2 rounded border border-slate-200 text-xs font-mono"
                            />
                          </td>
                          <td className="p-1">
                            <input
                              type="text"
                              value={r.ruang}
                              onChange={(e) => updateRowField(r.id, 'ruang', e.target.value)}
                              className="w-full h-8 px-2 rounded border border-slate-200 text-xs font-mono"
                            />
                          </td>
                          <td className="p-1">
                            <input
                              type="text"
                              value={r.topic}
                              onChange={(e) => updateRowField(r.id, 'topic', e.target.value)}
                              className="w-full h-8 px-2 rounded border border-slate-200 text-xs"
                            />
                          </td>
                          <td className="p-1 text-center">
                            <button
                              type="button"
                              onClick={() => removeRowFromSelected(r.id)}
                              aria-label="Hapus baris"
                              className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Official Document Preview */}
              <section className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-bold text-slate-700">
                    Pratinjau Dokumen PDF
                  </div>
                  <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setPreviewPage('pernyataan')}
                      className={`px-3 py-1 text-xs font-semibold rounded-md cursor-pointer ${
                        previewPage === 'pernyataan'
                          ? 'bg-white text-[#0B3B6E] shadow-xs'
                          : 'text-slate-600'
                      }`}
                    >
                      Pernyataan Kesanggupan
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewPage('krm')}
                      className={`px-3 py-1 text-xs font-semibold rounded-md cursor-pointer ${
                        previewPage === 'krm'
                          ? 'bg-white text-[#0B3B6E] shadow-xs'
                          : 'text-slate-600'
                      }`}
                    >
                      Kartu Rencana Mengajar
                    </button>
                  </div>
                </div>

                <div className="bg-white border border-slate-300 rounded-md p-6 overflow-x-auto text-[11px] text-black leading-snug">
                  <div className="min-w-[780px] space-y-4">
                    {previewPage === 'pernyataan' ? (
                      <>
                        <div className="flex items-start justify-between">
                          {settings.logoDataUrl ? (
                            <img
                              src={settings.logoDataUrl}
                              alt="Logo Udinus"
                              referrerPolicy="no-referrer"
                              className="w-12 h-12 object-contain"
                            />
                          ) : (
                            <div className="w-12 h-12 rounded-full border-2 border-[#0B3B6E] flex flex-col items-center justify-center text-[7px] font-bold text-[#0B3B6E]">
                              <span>FK</span>
                              <span>UDINUS</span>
                            </div>
                          )}
                          <div className="font-mono text-[10px]">{settings.docCode}</div>
                        </div>

                        <div className="text-center font-bold text-sm">
                          PERNYATAAN KESANGGUPAN MENGAJAR
                        </div>

                        <div>Saya yang bertanda tangan di bawah ini :</div>
                      </>
                    ) : (
                      <div className="border border-black py-3 text-center">
                        <div className="font-bold text-sm">KARTU RENCANA MENGAJAR</div>
                        <div className="text-xs mt-0.5">
                          SEMESTER {settings.semester.toUpperCase()}{' '}
                          {settings.academicYear.replace('-', '/')}
                        </div>
                      </div>
                    )}

                    <div className="pl-3 space-y-0.5">
                      <div className="flex gap-2">
                        <span className="w-36 shrink-0">Nama</span>
                        <span>: {selectedLecturer.nama || '-'}</span>
                      </div>
                      <div className="flex gap-2">
                        <span className="w-36 shrink-0">NPP | NIDN | SERDIK</span>
                        <span>: {selectedLecturer.nppNidnSerdik || '-'}</span>
                      </div>
                      <div className="flex gap-2">
                        <span className="w-36 shrink-0">Jabatan Fungsional</span>
                        <span>: {selectedLecturer.jabatanFungsional || '-'}</span>
                      </div>
                      <div className="flex gap-2">
                        <span className="w-36 shrink-0">Email</span>
                        <span>: {selectedLecturer.email || '-'}</span>
                      </div>
                    </div>

                    {previewPage === 'pernyataan' && (
                      <div className="space-y-0.5">
                        <div>
                          Menyatakan BERSEDIA &amp; SANGGUP menjadi dosen pengampu pada Semester{' '}
                          {settings.semester}, Thn . Akademik {settings.academicYear}
                        </div>
                        <div>
                          Untuk MATA KULIAH dengan JADWAL TETAP sebagaimana tersebut dalam tabel di bawah ini dan tidak akan melakukan penggantian jadwal di kemudian hari
                        </div>
                      </div>
                    )}

                    <table className="w-full border-collapse border border-black text-[10px]">
                      <thead>
                        <tr className="bg-[#D4D6DA]">
                          <th className="border border-black p-1.5">Nama Mata Kuliah</th>
                          <th className="border border-black p-1.5">Klpk</th>
                          <th className="border border-black p-1.5">Kdmk</th>
                          <th className="border border-black p-1.5">Progdi</th>
                          <th className="border border-black p-1.5">Tanggal</th>
                          <th className="border border-black p-1.5">Jam</th>
                          <th className="border border-black p-1.5">Ruang</th>
                          <th className="border border-black p-1.5">Topic / Materi</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selectedLecturer.rows.map((r) => (
                          <tr key={r.id}>
                            <td className="border border-black p-1.5">{r.mataKuliah}</td>
                            <td className="border border-black p-1.5">{r.klpk}</td>
                            <td className="border border-black p-1.5">{r.kdmk}</td>
                            <td className="border border-black p-1.5 text-center">{r.progdi}</td>
                            <td className="border border-black p-1.5">{r.tanggal}</td>
                            <td className="border border-black p-1.5 text-center">{r.jam}</td>
                            <td className="border border-black p-1.5">{r.ruang}</td>
                            <td className="border border-black p-1.5">{r.topic}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>

                    {previewPage === 'pernyataan' ? (
                      <div className="pt-3 space-y-4">
                        <div className="flex justify-between items-start gap-6">
                          <div>
                            <div className="font-bold">Catatan :</div>
                            <div>
                              Bila ada perubahan jadwal karena sesuatu hal, hubungi TU masing-masing
                            </div>
                          </div>
                          <div className="text-center pr-6">
                            <div>
                              {settings.city}, {settings.signDate}
                            </div>
                            <div>Dosen Yang Bersangkutan,</div>
                            <div className="h-12" />
                            <div>{selectedLecturer.nama || '______________________'}</div>
                          </div>
                        </div>
                        <div className="inline-block border border-black px-2 py-1 font-bold text-[10px]">
                          Lembar ini untuk dikembalikan ke TU Fakultas, untuk diarsip sebagai bukti kesanggupan dan bukti adanya data
                        </div>
                      </div>
                    ) : (
                      <ol className="list-decimal list-inside space-y-0.5 text-[10px] pt-2">
                        <li>Lembar ini untuk disimpan sebagai pegangan mengajar</li>
                        <li>Manfaatkan SiAdin Dosen guna kelancaran Proses Belajar Mengajar Anda</li>
                        <li>
                          Login SiAdin Dosen memerlukan aktivasi. Jika belum aktivasi silahkan hubungi TU masing-masing fakultas.
                        </li>
                        <li>Gunakan official email Dosen untuk transaksi akademik anda.</li>
                      </ol>
                    )}
                  </div>
                </div>
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
