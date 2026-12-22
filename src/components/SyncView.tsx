import {
  AlertCircle,
  Check,
  Copy,
  Download,
  ExternalLink,
  Lock,
  LogOut,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { buildIcsCalendar, triggerIcsDownload } from '../lib/calendarUtils.ts';
import {
  fetchAdminStatus,
  loadScheduleData,
  loginAdmin,
  logoutAdmin,
  resetScheduleData,
  revokeWebhookSecret,
  rotateWebhookSecret,
  setupAdminPassword,
  syncMasterCsv,
  syncSheetUrl,
  updateAutoSyncConfig,
} from '../lib/scheduleClient.ts';
import {
  COHORT_LIST,
  type AdminStatus,
  type ScheduleApiResponse,
  type SheetSourceConfig,
} from '../lib/scheduleTypes.ts';

interface SyncViewProps {
  data: ScheduleApiResponse;
  onDataUpdated: (next: ScheduleApiResponse) => void;
}

function formatDateTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function SyncView({ data, onDataUpdated }: SyncViewProps) {
  const [adminStatus, setAdminStatus] = useState<AdminStatus | null>(null);
  const [checkingStatus, setCheckingStatus] = useState(true);

  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  const [mode, setMode] = useState<'master' | 'per-cohort'>(data.sourceConfig.mode);
  const [masterUrl, setMasterUrl] = useState(data.sourceConfig.masterUrl);
  const [cohortUrls, setCohortUrls] = useState<SheetSourceConfig['cohortUrls']>({
    ...data.sourceConfig.cohortUrls,
  });

  const [csvText, setCsvText] = useState('');
  const [csvLabel, setCsvLabel] = useState('');
  const [syncingUrl, setSyncingUrl] = useState(false);
  const [syncingCsv, setSyncingCsv] = useState(false);
  const [savingAutoSync, setSavingAutoSync] = useState(false);
  const [refreshingLive, setRefreshingLive] = useState(false);
  const [webhookBusy, setWebhookBusy] = useState(false);
  const [copiedScript, setCopiedScript] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [showResetConfirm, setShowResetConfirm] = useState(false);

  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const [copiedFeed, setCopiedFeed] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchAdminStatus().then((status) => {
      if (active) {
        setAdminStatus(status);
        setCheckingStatus(false);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    setMode(data.sourceConfig.mode);
    setMasterUrl(data.sourceConfig.masterUrl);
    setCohortUrls({ ...data.sourceConfig.cohortUrls });
  }, [data.sourceConfig]);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  const feedRows = [
    { id: 'all', label: 'Semua Jadwal Gedung L', count: data.schedule.events.length },
    {
      id: 'mahasiswa',
      label: 'Semua Mahasiswa (2023–2026)',
      count: data.schedule.events.filter((e) =>
        ['2026', '2025', '2024', '2023'].includes(e.cohort)
      ).length,
    },
    ...COHORT_LIST.map((c) => ({
      id: c.id,
      label: c.label,
      count: data.schedule.events.filter((e) => e.cohort === c.id).length,
    })),
  ];

  const handleCopyFeed = async (id: string) => {
    const url = `${origin}/api/calendar.ics?cohort=${encodeURIComponent(id)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedFeed(id);
      setTimeout(() => setCopiedFeed(null), 2000);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = url;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopiedFeed(id);
      setTimeout(() => setCopiedFeed(null), 2000);
    }
  };

  const handleDownloadFeedIcs = (id: string, label: string) => {
    const filtered = data.schedule.events.filter((e) => {
      if (id === 'all') return true;
      if (id === 'mahasiswa') return ['2026', '2025', '2024', '2023'].includes(e.cohort);
      return e.cohort === id;
    });
    const ics = buildIcsCalendar(filtered, `Jadwal FK Udinus — ${label}`, data.sequence);
    triggerIcsDownload(ics, `jadwal-fk-udinus-${id}.ics`);
  };

  const handleAdminSetup = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!emailInput.trim()) {
      setFeedback({ type: 'error', message: 'Masukkan email pemilik/admin terlebih dahulu.' });
      return;
    }
    if (passwordInput.length < 8) {
      setFeedback({ type: 'error', message: 'Password admin minimal 8 karakter.' });
      return;
    }
    if (passwordInput !== passwordConfirm) {
      setFeedback({ type: 'error', message: 'Konfirmasi password tidak cocok.' });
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
      setFeedback({
        type: 'success',
        message: 'Akses pemilik berhasil dikunci untuk email terdaftar.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Gagal mengatur password admin.',
      });
    } finally {
      setAuthBusy(false);
    }
  };

  const handleAdminLogin = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!emailInput.trim() || !passwordInput) {
      setFeedback({ type: 'error', message: 'Masukkan email dan password admin terlebih dahulu.' });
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
      setFeedback({
        type: 'success',
        message: 'Berhasil masuk sebagai pemilik/admin.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Email atau password admin tidak sesuai.',
      });
    } finally {
      setAuthBusy(false);
    }
  };

  const handleAdminLogout = async () => {
    await logoutAdmin();
    setAdminStatus((prev) => (prev ? { ...prev, authenticated: false, email: undefined } : prev));
    setMasterUrl('');
    setCohortUrls({ '2026': '', '2025': '', '2024': '', '2023': '' });
    setCsvText('');
    setCsvLabel('');
    setFeedback({
      type: 'success',
      message: 'Sesi admin ditutup. Portal kembali ke mode lihat saja.',
    });
  };

  const handleSheetSync = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSyncingUrl(true);
    try {
      const next = await syncSheetUrl(mode, masterUrl, cohortUrls);
      onDataUpdated(next);
      const latest = next.logs[0];
      setFeedback({
        type: 'success',
        message: `Sinkronisasi berhasil. ${latest.totalEvents} agenda dimuat (+${latest.addedCount} baru, ~${latest.modifiedCount} diubah, -${latest.removedCount} dihapus). Revisi kalender #${next.sequence}.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Terjadi kesalahan saat sinkronisasi.';
      if (msg.toLowerCase().includes('admin')) {
        setAdminStatus((prev) => (prev ? { ...prev, authenticated: false } : prev));
      }
      setFeedback({ type: 'error', message: msg });
    } finally {
      setSyncingUrl(false);
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCsvLabel(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCsvText(reader.result);
      }
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleManualCsvSync = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!csvText.trim()) {
      setFeedback({
        type: 'error',
        message: 'Pilih berkas CSV atau tempel teks CSV terlebih dahulu.',
      });
      return;
    }
    setSyncingCsv(true);
    try {
      const next = await syncMasterCsv(
        csvText,
        csvLabel.trim() || 'Unggah CSV Manual'
      );
      onDataUpdated(next);
      const latest = next.logs[0];
      setFeedback({
        type: 'success',
        message: `CSV berhasil diterapkan. ${latest.totalEvents} agenda aktif (+${latest.addedCount} baru, ~${latest.modifiedCount} diubah, -${latest.removedCount} dihapus). Revisi kalender #${next.sequence}.`,
      });
      setCsvText('');
      setCsvLabel('');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menerapkan CSV.';
      if (msg.toLowerCase().includes('admin')) {
        setAdminStatus((prev) => (prev ? { ...prev, authenticated: false } : prev));
      }
      setFeedback({ type: 'error', message: msg });
    } finally {
      setSyncingCsv(false);
    }
  };

  const handleConfirmReset = async () => {
    setResetting(true);
    setFeedback(null);
    try {
      const next = await resetScheduleData();
      onDataUpdated(next);
      setShowResetConfirm(false);
      setMasterUrl('');
      setCohortUrls({ '2026': '', '2025': '', '2024': '', '2023': '' });
      setFeedback({
        type: 'success',
        message: 'Jadwal berhasil dipulihkan ke berkas asli SIMULASI_JADWAL_PENGGUNAAN_GEDUNG_L.',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memulihkan data.';
      if (msg.toLowerCase().includes('admin')) {
        setAdminStatus((prev) => (prev ? { ...prev, authenticated: false } : prev));
      }
      setFeedback({ type: 'error', message: msg });
    } finally {
      setResetting(false);
    }
  };

  const handleSaveAutoSync = async (enabled: boolean, intervalSeconds: number) => {
    setSavingAutoSync(true);
    setFeedback(null);
    try {
      const next = await updateAutoSyncConfig(enabled, intervalSeconds);
      onDataUpdated(next);
      setFeedback({
        type: 'success',
        message: enabled
          ? `Sinkronisasi otomatis aktif (cek perubahan setiap ${intervalSeconds >= 60 ? `${intervalSeconds / 60} menit` : `${intervalSeconds} detik`}).`
          : 'Sinkronisasi otomatis dinonaktifkan.',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan pengaturan otomatis.';
      if (msg.toLowerCase().includes('admin')) {
        setAdminStatus((prev) => (prev ? { ...prev, authenticated: false } : prev));
      }
      setFeedback({ type: 'error', message: msg });
    } finally {
      setSavingAutoSync(false);
    }
  };

  const handleRotateWebhook = async () => {
    setWebhookBusy(true);
    setFeedback(null);
    try {
      const next = await rotateWebhookSecret();
      onDataUpdated(next);
      setFeedback({
        type: 'success',
        message: 'Kode webhook baru berhasil dibuat. Salin skrip Google Apps Script di bawah ke spreadsheet Anda.',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal membuat kode webhook.';
      setFeedback({ type: 'error', message: msg });
    } finally {
      setWebhookBusy(false);
    }
  };

  const handleRevokeWebhook = async () => {
    setWebhookBusy(true);
    setFeedback(null);
    try {
      const next = await revokeWebhookSecret();
      onDataUpdated(next);
      setFeedback({
        type: 'success',
        message: 'Webhook sinkronisasi instan telah dinonaktifkan.',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menonaktifkan webhook.';
      setFeedback({ type: 'error', message: msg });
    } finally {
      setWebhookBusy(false);
    }
  };

  const autoSync = data.autoSync ?? {
    enabled: true,
    intervalSeconds: 60,
    hasSourceUrl: false,
  };
  const webhookUrl = `${origin}/api/sync/webhook`;
  const appsScriptCode = autoSync.webhookSecret
    ? `function onSpreadsheetChanged() {\n  var url = '${webhookUrl}';\n  var secret = '${autoSync.webhookSecret}';\n  UrlFetchApp.fetch(url, {\n    method: 'post',\n    muteHttpExceptions: true,\n    headers: { 'x-sync-secret': secret },\n  });\n}`
    : '';

  const handleCopyAppsScript = async () => {
    if (!appsScriptCode) return;
    try {
      await navigator.clipboard.writeText(appsScriptCode);
      setCopiedScript(true);
      setTimeout(() => setCopiedScript(false), 2000);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = appsScriptCode;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopiedScript(true);
      setTimeout(() => setCopiedScript(false), 2000);
    }
  };

  const isAuthenticatedAdmin = adminStatus?.mode === 'server' && adminStatus.authenticated;

  return (
    <div className="space-y-8">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 text-balance">
            Sinkronisasi Google Sheets & Calendar
          </h1>
          <p className="text-sm text-slate-600 max-w-2xl">
            Mahasiswa, dosen, dan staff dapat melihat jadwal serta berlangganan feed kalender{' '}
            <span className="font-mono">.ics</span> secara langsung. Pengubahan data jadwal hanya dibuka untuk pemilik/admin.
          </p>
        </div>

        {isAuthenticatedAdmin && (
          <div className="flex flex-wrap items-center gap-2 self-start lg:self-auto">
            {adminStatus?.email && (
              <span className="text-xs text-slate-600 font-mono mr-1">
                Admin aktif: <strong className="text-slate-900">{adminStatus.email}</strong>
              </span>
            )}
            <button
              type="button"
              onClick={() => setShowResetConfirm(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 whitespace-nowrap cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Pulihkan Data Asli</span>
            </button>
            <button
              type="button"
              onClick={handleAdminLogout}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 whitespace-nowrap cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Kunci Sesi Admin</span>
            </button>
          </div>
        )}
      </div>

      {feedback && (
        <div
          role="status"
          className={`flex items-start gap-2.5 px-4 py-3 rounded-md border text-sm ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          {feedback.type === 'success' ? (
            <Check className="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 text-red-600 mt-0.5 shrink-0" />
          )}
          <span>{feedback.message}</span>
        </div>
      )}

      {/* Section 1: Public Read-Only Google Calendar Feed URLs */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              01. Link Langganan Google Calendar Mahasiswa
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Akses lihat saja untuk mahasiswa, dosen, dan staff. Tambahkan URL ini sekali di Google Calendar (Kalender lain → Dari URL).
            </p>
          </div>
          <div className="text-xs text-slate-600 tabular-nums">
            Revisi feed aktif: <strong className="font-mono">#{data.sequence}</strong>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse min-w-[680px] text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
              <tr>
                <th className="px-6 py-2.5 text-left font-semibold">Kelompok</th>
                <th className="px-4 py-2.5 text-right font-semibold">Agenda</th>
                <th className="px-4 py-2.5 text-left font-semibold">URL Feed (.ics)</th>
                <th className="px-6 py-2.5 text-right font-semibold">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {feedRows.map((row) => {
                const url = `${origin}/api/calendar.ics?cohort=${encodeURIComponent(row.id)}`;
                const isCopied = copiedFeed === row.id;
                return (
                  <tr key={row.id} className="hover:bg-slate-50/70">
                    <td className="px-6 py-3 text-xs font-semibold text-slate-900 whitespace-nowrap">
                      {row.label}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600 text-right tabular-nums whitespace-nowrap">
                      {row.count}
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-600 truncate max-w-[320px]">
                      {url}
                    </td>
                    <td className="px-6 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleCopyFeed(row.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-800 cursor-pointer"
                        >
                          {isCopied ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                              <span>Disalin</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              <span>Salin</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadFeedIcs(row.id, row.label)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-800 cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>.ics</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <span>
            Di Google Calendar desktop, klik ikon <strong>+</strong> di samping <em>Kalender lain</em> → <strong>Dari URL</strong>.
          </span>
          <a
            href="https://calendar.google.com/calendar/u/0/r/settings/addbyurl"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-semibold text-[#0B3B6E] hover:underline"
          >
            <span>Buka Halaman Tambah URL Google Calendar</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </section>

      {/* Section 2: Owner-Only Schedule Management */}
      {checkingStatus ? (
        <div className="bg-white border border-slate-200 rounded-lg p-6 text-xs text-slate-500">
          Memeriksa status akses pengelola...
        </div>
      ) : adminStatus?.mode === 'static' ? (
        <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <ShieldCheck className="w-5 h-5 text-[#0B3B6E] shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1.5">
                <h2 className="text-base font-bold text-slate-900">
                  {autoSync.hasSourceUrl
                    ? '02. Sinkronisasi Otomatis Google Sheets Aktif (Netlify)'
                    : '02. Mode Lihat Saja Aktif (Terproteksi)'}
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed max-w-2xl">
                  {autoSync.hasSourceUrl ? (
                    <>
                      Situs publik ini otomatis menarik data terbaru dari Google Sheets melalui server Netlify (diperbarui sekitar setiap <strong>30–60 detik</strong>) dalam mode <strong>hanya baca (read-only)</strong> sehingga mahasiswa, dosen, dan staff tidak dapat mengubah jadwal.
                    </>
                  ) : (
                    <>
                      Situs publik ini berjalan dalam mode <strong>hanya baca (read-only)</strong> sehingga mahasiswa, dosen, dan staff tidak dapat mengubah jadwal. Tidak ada tautan rahasia atau kredensial yang disimpan di sisi browser.
                    </>
                  )}
                </p>
              </div>
            </div>

            {autoSync.hasSourceUrl && (
              <button
                type="button"
                disabled={refreshingLive}
                onClick={async () => {
                  setRefreshingLive(true);
                  setFeedback(null);
                  try {
                    const next = await loadScheduleData();
                    onDataUpdated(next);
                    setFeedback({
                      type: 'success',
                      message: `Data terbaru berhasil dimuat (${next.schedule.events.length} agenda).`,
                    });
                  } catch (err) {
                    setFeedback({
                      type: 'error',
                      message: err instanceof Error ? err.message : 'Gagal memeriksa pembaruan.',
                    });
                  } finally {
                    setRefreshingLive(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[#0B3B6E] hover:bg-[#082D54] disabled:opacity-60 text-white text-xs font-semibold whitespace-nowrap self-start cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshingLive ? 'animate-spin' : ''}`} aria-hidden="true" />
                <span>{refreshingLive ? 'Memeriksa...' : 'Cek Pembaruan Sekarang'}</span>
              </button>
            )}
          </div>

          {!autoSync.hasSourceUrl && (
            <div className="pt-3 border-t border-slate-100 space-y-2 text-xs text-slate-600 max-w-2xl">
              <div className="font-semibold text-slate-900">
                Cara mengaktifkan sinkronisasi otomatis Google Sheets di Netlify:
              </div>
              <ol className="list-decimal list-inside space-y-1 leading-relaxed">
                <li>
                  Pastikan spreadsheet diset ke <strong>Bagikan → Siapa saja yang memiliki tautan dapat melihat</strong>.
                </li>
                <li>
                  Di dashboard Netlify, buka <strong>Site configuration → Environment variables</strong>, lalu tambahkan key <span className="font-mono text-slate-900">GOOGLE_SHEET_CSV_URL</span> berisi tautan tab Google Sheets Anda (pisahkan dengan <strong>koma</strong> jika ada beberapa tab periode seperti JADWAL I, II, III, IV).
                </li>
                <li>
                  Lakukan <strong>Deploys → Trigger deploy</strong> sekali. Setelah itu, setiap perubahan di Google Sheets otomatis tampil di website dan feed kalender <span className="font-mono">.ics</span> dalam hitungan detik tanpa perlu <em>push</em> ulang.
                </li>
              </ol>
            </div>
          )}

          {autoSync.hasSourceUrl && autoSync.lastCheckedAt && (
            <div className="pt-2 border-t border-slate-100 text-xs text-slate-500 tabular-nums">
              Terakhir diperiksa dari Google Sheets:{' '}
              <strong className="text-slate-800">{formatDateTime(autoSync.lastCheckedAt)}</strong>
            </div>
          )}
        </section>
      ) : !isAuthenticatedAdmin ? (
        <section className="bg-white border border-slate-200 rounded-lg p-6 max-w-lg space-y-4">
          <div className="flex items-start gap-3">
            <Lock className="w-5 h-5 text-[#0B3B6E] shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1">
              <h2 className="text-base font-bold text-slate-900">
                {adminStatus?.isSetupRequired
                  ? '02. Buat Password Pemilik (Pengaturan Awal)'
                  : '02. Panel Pemilik / Admin (Terkunci)'}
              </h2>
              <p className="text-xs text-slate-600 leading-relaxed">
                {adminStatus?.isSetupRequired ? (
                  <>
                    Akses admin dikunci khusus untuk email pemilik{' '}
                    <span className="font-mono text-slate-900">safrizal.cahya@adm.dinus.ac.id</span>.
                    Masukkan email tersebut dan buat password admin sekali di sini.
                  </>
                ) : (
                  <>
                    Hanya akun pemilik{' '}
                    <span className="font-mono text-slate-900">safrizal.cahya@adm.dinus.ac.id</span>{' '}
                    yang dapat menarik pembaruan Google Sheets, mengunggah CSV, atau memulihkan jadwal. Pengunjung lain tetap dapat melihat jadwal dan berlangganan kalender.
                  </>
                )}
              </p>
            </div>
          </div>

          {adminStatus?.isSetupRequired ? (
            <form onSubmit={handleAdminSetup} className="space-y-3 pt-1">
              <div>
                <label
                  htmlFor="admin-setup-email"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Email Pemilik / Admin
                </label>
                <input
                  id="admin-setup-email"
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
                  htmlFor="admin-setup-pass"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Password Admin Baru (minimal 8 karakter)
                </label>
                <input
                  id="admin-setup-pass"
                  type="password"
                  autoComplete="new-password"
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  className="w-full h-10 px-3 rounded-md border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B3B6E]/25"
                />
              </div>
              <div>
                <label
                  htmlFor="admin-setup-confirm"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Ulangi Password Admin
                </label>
                <input
                  id="admin-setup-confirm"
                  type="password"
                  autoComplete="new-password"
                  value={passwordConfirm}
                  onChange={(e) => setPasswordConfirm(e.target.value)}
                  className="w-full h-10 px-3 rounded-md border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B3B6E]/25"
                />
              </div>
              <button
                type="submit"
                disabled={authBusy}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md bg-[#0B3B6E] hover:bg-[#082D54] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{authBusy ? 'Menyimpan...' : 'Simpan & Kunci Akses Admin'}</span>
              </button>
            </form>
          ) : (
            <form onSubmit={handleAdminLogin} className="space-y-3 pt-1">
              <div>
                <label
                  htmlFor="admin-login-email"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Email Pemilik / Admin
                </label>
                <input
                  id="admin-login-email"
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
                  htmlFor="admin-login-pass"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Password Pemilik / Admin
                </label>
                <input
                  id="admin-login-pass"
                  type="password"
                  autoComplete="current-password"
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder="Masukkan password admin"
                  className="w-full h-10 px-3 rounded-md border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B3B6E]/25"
                />
              </div>
              <button
                type="submit"
                disabled={authBusy}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md bg-[#0B3B6E] hover:bg-[#082D54] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{authBusy ? 'Memverifikasi...' : 'Masuk sebagai Admin'}</span>
              </button>
            </form>
          )}
        </section>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          <form
            onSubmit={handleSheetSync}
            className="bg-white border border-slate-200 rounded-lg p-6 space-y-5"
          >
            <div className="space-y-1">
              <h2 className="text-base font-bold text-slate-900">
                02. Tarik Data dari Google Sheets
              </h2>
              <p className="text-xs text-slate-500">
                Khusus admin. Pastikan sheet dibagikan publik (<em>Siapa saja memiliki tautan dapat melihat</em>) atau <em>Publikasikan ke web → CSV</em>.
              </p>
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
              <button
                type="button"
                onClick={() => setMode('master')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  mode === 'master'
                    ? 'bg-white text-[#0B3B6E] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                1 Link Master Gedung L
              </button>
              <button
                type="button"
                onClick={() => setMode('per-cohort')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  mode === 'per-cohort'
                    ? 'bg-white text-[#0B3B6E] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                4 Sheet per Angkatan
              </button>
            </div>

            {mode === 'master' ? (
              <div className="space-y-2">
                <label
                  htmlFor="master-sheet-url"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Tautan Google Sheets Master (Semua Angkatan)
                </label>
                <input
                  id="master-sheet-url"
                  type="url"
                  value={masterUrl}
                  onChange={(e) => setMasterUrl(e.target.value)}
                  placeholder="https://docs.google.com/spreadsheets/d/.../edit#gid=0"
                  className="w-full h-10 px-3 rounded-md border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0B3B6E]/25"
                />
                <p className="text-[11px] text-slate-500">
                  Tautan spreadsheet disimpan di server dan tidak ditampilkan ke pengunjung umum.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {(['2026', '2025', '2024', '2023'] as const).map((year) => (
                  <div key={year} className="space-y-1">
                    <label
                      htmlFor={`sheet-url-${year}`}
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Sheet Angkatan {year}
                    </label>
                    <input
                      id={`sheet-url-${year}`}
                      type="url"
                      value={cohortUrls[year]}
                      onChange={(e) =>
                        setCohortUrls((prev) => ({ ...prev, [year]: e.target.value }))
                      }
                      placeholder="https://docs.google.com/spreadsheets/d/.../edit#gid=..."
                      className="w-full h-9 px-3 rounded-md border border-slate-300 bg-white text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0B3B6E]/25"
                    />
                  </div>
                ))}
                <p className="text-[11px] text-slate-500">
                  Mendukung format kolom <span className="font-mono">Tanggal, Jam, Kegiatan, Ruang</span> atau format master 8 kolom.
                </p>
              </div>
            )}

            <button
              type="submit"
              disabled={syncingUrl}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md bg-[#0B3B6E] hover:bg-[#082D54] disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingUrl ? 'animate-spin' : ''}`} />
              <span>{syncingUrl ? 'Menyinkronkan...' : 'Sinkronkan dari Google Sheets'}</span>
            </button>
          </form>

          <form
            onSubmit={handleManualCsvSync}
            className="bg-white border border-slate-200 rounded-lg p-6 space-y-5"
          >
            <div className="space-y-1">
              <h2 className="text-base font-bold text-slate-900">
                03. Unggah atau Tempel CSV Manual
              </h2>
              <p className="text-xs text-slate-500">
                Khusus admin. Cocok untuk memperbarui jadwal dari ekspor Excel / Google Sheets (format Gedung L).
              </p>
            </div>

            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-md border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-800 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Pilih Berkas CSV</span>
                  <input
                    type="file"
                    accept=".csv,text/csv,text/plain"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                </label>
                {csvLabel && (
                  <span className="text-xs text-slate-600 truncate max-w-[220px]">
                    {csvLabel}
                  </span>
                )}
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="manual-csv-textarea"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Atau tempel isi CSV langsung
                </label>
                <textarea
                  id="manual-csv-textarea"
                  rows={5}
                  value={csvText}
                  onChange={(e) => setCsvText(e.target.value)}
                  placeholder="Minggu 1 / Minggu 7,,KBE SUSULAN_mgg1/ Angkatan 2026,..."
                  className="w-full p-3 rounded-md border border-slate-300 bg-white font-mono text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0B3B6E]/25"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={syncingCsv}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-60 text-slate-900 text-xs font-semibold transition-colors cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{syncingCsv ? 'Memproses...' : 'Terapkan Perubahan CSV'}</span>
            </button>
          </form>

          {/* Section 4: Automatic Sync & Instant Google Sheets Webhook */}
          <section className="lg:col-span-2 bg-white border border-slate-200 rounded-lg p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div className="space-y-1">
                <h2 className="text-base font-bold text-slate-900">
                  04. Sinkronisasi Otomatis &amp; Pemicu Langsung
                </h2>
                <p className="text-xs text-slate-600 max-w-2xl">
                  Saat tautan Google Sheets tersimpan, server otomatis mengecek perubahan sesuai interval dan langsung memperbarui tampilan semua pengguna yang sedang membuka website tanpa perlu muat ulang halaman.
                </p>
              </div>
              {autoSync.lastCheckedAt && (
                <div className="text-xs text-slate-500 tabular-nums whitespace-nowrap">
                  Terakhir diperiksa: <strong className="text-slate-800">{formatDateTime(autoSync.lastCheckedAt)}</strong>
                </div>
              )}
            </div>

            {autoSync.lastError && (
              <div className="flex items-start gap-2 px-3.5 py-2.5 rounded-md border border-red-200 bg-red-50 text-xs text-red-900">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
                <span>Pemeriksaan otomatis terakhir gagal: {autoSync.lastError}</span>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-1 border-t border-slate-100">
              {/* Auto-poll settings */}
              <div className="space-y-3 pt-4">
                <div className="text-xs font-bold text-slate-800">
                  A. Cek Perubahan Otomatis (Server)
                </div>
                <label className="flex items-center gap-2.5 text-xs text-slate-800 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoSync.enabled}
                    disabled={savingAutoSync}
                    onChange={(e) =>
                      handleSaveAutoSync(e.target.checked, autoSync.intervalSeconds)
                    }
                    className="w-4 h-4 rounded border-slate-300 accent-[#0B3B6E]"
                  />
                  <span>Aktifkan pengecekan otomatis dari Google Sheets</span>
                </label>

                <div className="flex flex-wrap items-center gap-3">
                  <label
                    htmlFor="auto-sync-interval"
                    className="text-xs font-medium text-slate-600"
                  >
                    Interval pengecekan:
                  </label>
                  <select
                    id="auto-sync-interval"
                    value={autoSync.intervalSeconds}
                    disabled={savingAutoSync}
                    onChange={(e) =>
                      handleSaveAutoSync(autoSync.enabled, Number(e.target.value))
                    }
                    className="h-9 px-3 rounded-md border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B3B6E]/25"
                  >
                    <option value={30}>Setiap 30 detik</option>
                    <option value={60}>Setiap 1 menit</option>
                    <option value={180}>Setiap 3 menit</option>
                    <option value={300}>Setiap 5 menit</option>
                    <option value={900}>Setiap 15 menit</option>
                  </select>
                </div>

                {!autoSync.hasSourceUrl && (
                  <p className="text-[11px] text-amber-800">
                    Simpan minimal satu tautan Google Sheets di panel 02 terlebih dahulu agar sinkronisasi otomatis mulai berjalan.
                  </p>
                )}
              </div>

              {/* Instant Webhook via Google Apps Script */}
              <div className="space-y-3 pt-4 md:border-l md:border-slate-100 md:pl-6">
                <div className="text-xs font-bold text-slate-800">
                  B. Sinkron Instan Saat Diedit (Google Apps Script)
                </div>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  Pasang kode pemicu berikut di <strong>Ekstensi → Apps Script</strong> pada spreadsheet Anda agar setiap kali sel diubah, Google langsung memberi tahu website dalam hitungan detik.
                </p>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={webhookBusy}
                    onClick={handleRotateWebhook}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#0B3B6E] hover:bg-[#082D54] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${webhookBusy ? 'animate-spin' : ''}`} aria-hidden="true" />
                    <span>
                      {autoSync.webhookSecret
                        ? 'Perbarui Kode Webhook'
                        : 'Buat Kode Webhook Instan'}
                    </span>
                  </button>
                  {autoSync.webhookSecret && (
                    <button
                      type="button"
                      disabled={webhookBusy}
                      onClick={handleRevokeWebhook}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-60 text-xs font-semibold text-slate-700 cursor-pointer"
                    >
                      <span>Nonaktifkan</span>
                    </button>
                  )}
                </div>

                {autoSync.webhookSecret ? (
                  <div className="space-y-2">
                    <div className="relative">
                      <pre className="p-3 rounded-md bg-slate-900 text-slate-100 font-mono text-[11px] leading-relaxed overflow-x-auto">
                        <code>{appsScriptCode}</code>
                      </pre>
                      <button
                        type="button"
                        onClick={handleCopyAppsScript}
                        className="absolute top-2 right-2 inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-700 hover:bg-slate-600 text-[11px] font-medium text-white cursor-pointer"
                      >
                        {copiedScript ? (
                          <>
                            <Check className="w-3 h-3" aria-hidden="true" />
                            <span>Disalin</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" aria-hidden="true" />
                            <span>Salin</span>
                          </>
                        )}
                      </button>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Setelah menyimpan skrip, buka ikon <strong>Pemicu (Triggers)</strong> di Apps Script → tambahkan pemicu untuk fungsi <span className="font-mono">onSpreadsheetChanged</span> → pilih event <strong>Saat berubah (On change)</strong>. Kode webhook bersifat rahasia; jangan bagikan ke luar tim admin.
                    </p>
                  </div>
                ) : autoSync.webhookConfigured ? (
                  <p className="text-[11px] text-slate-600">
                    Webhook aktif menggunakan kode rahasia server (<span className="font-mono">SYNC_WEBHOOK_SECRET</span>). Arahkan pemicu ke <span className="font-mono">{webhookUrl}</span> dengan header <span className="font-mono">x-sync-secret</span>.
                  </p>
                ) : null}
              </div>
            </div>
          </section>
        </div>
      )}

      {/* Section 3: Public Read-Only Change History */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h2 className="text-base font-bold text-slate-900">
            Riwayat Sinkronisasi &amp; Perubahan
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Catatan pembaruan jadwal agar mahasiswa, dosen, dan staff mengetahui revisi terbaru.
          </p>
        </div>

        <div className="divide-y divide-slate-100">
          {data.logs.map((log) => (
            <div key={log.id} className="px-6 py-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                  <span className="font-mono font-bold text-[#0B3B6E]">
                    Revisi #{log.sequence}
                  </span>
                  <span aria-hidden="true" className="text-slate-300">·</span>
                  <span className="font-semibold text-slate-900">{log.sourceLabel}</span>
                  <span aria-hidden="true" className="text-slate-300">·</span>
                  <span className="text-slate-500 tabular-nums">
                    {formatDateTime(log.timestamp)}
                  </span>
                </div>
                <div className="text-xs text-slate-600 tabular-nums">
                  {log.totalEvents} total ·{' '}
                  <span className="text-emerald-700">+{log.addedCount} baru</span> ·{' '}
                  <span className="text-amber-700">~{log.modifiedCount} diubah</span> ·{' '}
                  <span className="text-red-700">-{log.removedCount} dihapus</span>
                </div>
              </div>

              {log.changes.length > 0 && (
                <div className="mt-2 space-y-1.5 border-t border-slate-100 pt-2.5">
                  {log.changes.slice(0, 8).map((ch, idx) => (
                    <div key={`${ch.cohort}-${ch.dateIso}-${idx}`} className="text-xs text-slate-700">
                      <span
                        className={`font-semibold mr-2 ${
                          ch.kind === 'added'
                            ? 'text-emerald-700'
                            : ch.kind === 'modified'
                            ? 'text-amber-700'
                            : 'text-red-700'
                        }`}
                      >
                        {ch.kind === 'added'
                          ? 'Baru'
                          : ch.kind === 'modified'
                          ? 'Diubah'
                          : 'Dihapus'}
                      </span>
                      <span className="font-medium text-slate-900">{ch.summary}:</span>{' '}
                      {ch.kind === 'modified' ? (
                        <span className="text-slate-600">
                          <span className="line-through opacity-70">{ch.before}</span> →{' '}
                          <span>{ch.after}</span>
                        </span>
                      ) : (
                        <span className="text-slate-600">{ch.after || ch.before}</span>
                      )}
                    </div>
                  ))}
                  {log.changes.length > 8 && (
                    <div className="text-xs text-slate-500">
                      +{log.changes.length - 8} perubahan lainnya
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      {showResetConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reset-confirm-title"
        >
          <div
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px]"
            onClick={() => setShowResetConfirm(false)}
          />
          <div className="relative z-10 w-full max-w-md bg-white rounded-lg border border-slate-200 shadow-xl p-6 space-y-4">
            <h3 id="reset-confirm-title" className="text-base font-bold text-slate-900">
              Pulihkan jadwal ke data asli?
            </h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              Tindakan ini akan mengganti jadwal aktif saat ini dengan berkas awal{' '}
              <span className="font-mono text-xs">SIMULASI_JADWAL_PENGGUNAAN_GEDUNG_L</span>{' '}
              serta menghapus konfigurasi tautan Google Sheets tersimpan.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowResetConfirm(false)}
                className="px-4 py-2 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={resetting}
                onClick={handleConfirmReset}
                className="px-4 py-2 rounded-md bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
              >
                {resetting ? 'Memulihkan...' : 'Ya, Pulihkan'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
