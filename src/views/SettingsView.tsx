import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Clock,
  Copy,
  Database,
  Download,
  FileText,
  FolderOpen,
  Globe,
  HardDrive,
  Network,
  Printer,
  Receipt,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
  Upload,
  Wifi,
  X,
} from 'lucide-react';
import {
  api,
  getServerBaseUrl,
  resolveAuthDownloadUrl,
  setServerBaseUrl,
  testServerConnection,
} from '../api';
import { KitchenPrintersPanel } from '../components/KitchenPrintersPanel';
import { OwnerSummaryAndCloudPanel } from '../components/OwnerSummaryAndCloudPanel';
import { ZatcaPhase2Panel } from '../components/ZatcaPhase2Panel';
import { DICT, type Lang } from '../i18n';

interface SettingsProps {
  lang: Lang;
  settings: any;
  onSettingsUpdated: (next: any) => void;
  onRerunWizard?: () => void;
  onDataCleaned?: (wasFactoryReset: boolean) => void;
  onToast: (msg: string, isError?: boolean) => void;
}

export function SettingsView({
  lang,
  settings,
  onSettingsUpdated,
  onRerunWizard,
  onDataCleaned,
  onToast,
}: SettingsProps) {
  const t = DICT[lang];
  const isAr = lang === 'ar';

  const [form, setForm] = useState<any>(settings || {});
  const [saving, setSaving] = useState(false);

  // Installed OS Printers (via Electron IPC when running as Desktop .exe)
  const [printers, setPrinters] = useState<Array<{ name: string; displayName: string; isDefault: boolean }>>([]);
  const [loadingPrinters, setLoadingPrinters] = useState(false);

  // Multi-Kitchen Category -> Printer Routing state (e.g. Drinks, Grills, Shawarma)
  const [menuCategories, setMenuCategories] = useState<any[]>([]);
  const [catPrinterMap, setCatPrinterMap] = useState<Record<number, string>>({});
  const [savingRouting, setSavingRouting] = useState(false);

  // Client-Server LAN state
  const [netInfo, setNetInfo] = useState<any>(null);
  const [remoteUrl, setRemoteUrl] = useState(getServerBaseUrl());
  const [testingNet, setTestingNet] = useState(false);

  // Data Cleanup Modal state
  const [cleanModalScope, setCleanModalScope] = useState<'transactions' | 'full_clean' | 'factory_reset' | null>(null);
  const [cleanPin, setCleanPin] = useState('');
  const [cleaning, setCleaning] = useState(false);

  // Database location & Daily Automatic Backup state
  const [storageCfg, setStorageCfg] = useState<any>(null);
  const [autoBackupEnabled, setAutoBackupEnabled] = useState(false);
  const [autoBackupDir, setAutoBackupDir] = useState('');
  const [backupKeepDays, setBackupKeepDays] = useState('30');
  const [customDbDir, setCustomDbDir] = useState('');
  const [savingStorage, setSavingStorage] = useState(false);
  const [backingUpNow, setBackingUpNow] = useState(false);
  const [movingDb, setMovingDb] = useState(false);

  const loadStorageConfig = async () => {
    try {
      const cfg = await api('/api/storage/config');
      setStorageCfg(cfg);
      setAutoBackupEnabled(Boolean(cfg.auto_backup_enabled));
      setAutoBackupDir(String(cfg.auto_backup_dir || ''));
      setBackupKeepDays(String(cfg.backup_keep_days || 30));
      setCustomDbDir(String(cfg.db_dir || ''));
    } catch {
      // ignore
    }
  };

  const loadCategoryPrinters = async () => {
    try {
      const res = await api('/api/menu');
      const cats = res?.categories || [];
      setMenuCategories(cats);
      const map: Record<number, string> = {};
      for (const c of cats) map[c.id] = String(c.printer_name || '');
      setCatPrinterMap(map);
    } catch {
      // ignore
    }
  };

  const handleSaveKitchenRouting = async () => {
    setSavingRouting(true);
    try {
      const mappings = menuCategories.map((c) => ({
        id: c.id,
        printer_name: String(catPrinterMap[c.id] || '').trim(),
      }));
      const updatedCats = await api('/api/menu/categories/printers', {
        method: 'PUT',
        body: JSON.stringify({ mappings }),
      });
      setMenuCategories(updatedCats || []);
      onToast(
        isAr
          ? 'تم حفظ توزيع طابعات المطبخ لكل الأقسام بنجاح — سيذهب كل صنف لطابعة قسمه تلقائياً!'
          : 'Multi-kitchen category printer routing saved!',
      );
    } catch (e: any) {
      onToast(e.message, true);
    } finally {
      setSavingRouting(false);
    }
  };

  const handleTestStationPrinter = async (cat: any) => {
    const printerName = String(catPrinterMap[cat.id] || form.kitchen_printer_name || form.printer_name || '').trim();
    const html = `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><style>@page{size:80mm auto;margin:3mm;}body{font-family:Tahoma,Arial,sans-serif;width:72mm;padding:8px;text-align:center;}</style></head><body>
      <h2 style="margin:0 0 6px;">اختبار طابعة قسم</h2>
      <div style="font-size:20px;font-weight:900;border:2px solid #000;padding:6px;border-radius:6px;">${cat.name_ar}</div>
      <div style="margin-top:8px;font-size:13px;">الطابعة: <strong>${printerName || 'الافتراضية'}</strong></div>
      <div style="margin-top:6px;font-size:12px;">Mahmoud restaurant — ${new Date().toLocaleTimeString('ar-SA')}</div>
    </body></html>`;
    if (window.laserDesktop?.printHtml) {
      const res = await window.laserDesktop.printHtml({
        html,
        printerName: printerName || undefined,
        silent: Boolean(printerName),
      });
      if (res?.ok) {
        onToast(isAr ? `تم إرسال طباعة تجريبية لقسم "${cat.name_ar}" (${printerName || 'الافتراضية'})` : `Test ticket sent to ${cat.name_en}`);
      } else {
        onToast(res?.error || (isAr ? 'تعذر الطباعة على هذه الطابعة' : 'Printer test failed'), true);
      }
    } else {
      onToast(
        isAr
          ? `جاهز للتوجيه: قسم "${cat.name_ar}" → طابعة "${printerName || 'طابعة المطبخ العامة'}" (الطباعة المباشرة الصامتة تعمل في تطبيق ويندوز .exe)`
          : `Routing ready: ${cat.name_en} -> ${printerName || 'Default Kitchen Printer'}`,
      );
    }
  };

  useEffect(() => {
    if (settings) setForm(settings);
  }, [settings]);

  const loadPrinters = async () => {
    if (!window.laserDesktop?.getPrinters) return;
    setLoadingPrinters(true);
    try {
      const list = await window.laserDesktop.getPrinters();
      setPrinters(Array.isArray(list) ? list : []);
    } catch {
      setPrinters([]);
    } finally {
      setLoadingPrinters(false);
    }
  };

  useEffect(() => {
    api('/api/network/info')
      .then((res) => setNetInfo(res))
      .catch(() => {});
    loadPrinters();
    loadStorageConfig();
    loadCategoryPrinters();
  }, []);

  const handleChooseDbFolder = async () => {
    if (window.laserDesktop?.chooseDbFolder) {
      setMovingDb(true);
      try {
        const res = await window.laserDesktop.chooseDbFolder();
        if (res?.canceled) return;
        if (res?.ok) {
          await loadStorageConfig();
          onToast(
            isAr
              ? `تم نقل قاعدة البيانات بنجاح إلى: ${res.dbPath}`
              : `Database moved successfully to: ${res.dbPath}`,
          );
        } else {
          onToast(res?.error || 'Failed to move database', true);
        }
      } finally {
        setMovingDb(false);
      }
      return;
    }
    // Standalone / Web server fallback: move DB to entered folder path
    if (!customDbDir.trim()) {
      onToast(isAr ? 'يرجى إدخال مسار مجلد قاعدة البيانات' : 'Enter target database folder path', true);
      return;
    }
    setMovingDb(true);
    try {
      const res = await api('/api/storage/move-db', {
        method: 'POST',
        body: JSON.stringify({ target_dir: customDbDir.trim() }),
      });
      setStorageCfg(res.config);
      setCustomDbDir(res.db_dir || customDbDir.trim());
      onToast(
        isAr
          ? `تم نقل قاعدة البيانات بنجاح إلى: ${res.db_path}`
          : `Database moved successfully to: ${res.db_path}`,
      );
    } catch (e: any) {
      onToast(e.message, true);
    } finally {
      setMovingDb(false);
    }
  };

  const handleChooseBackupFolder = async () => {
    if (!window.laserDesktop?.chooseFolder) return;
    const res = await window.laserDesktop.chooseFolder({
      title: isAr ? 'اختر مجلد النسخ الاحتياطي التلقائي اليومي' : 'Choose Daily Auto-Backup Folder',
    });
    if (!res?.canceled && res?.dirPath) {
      setAutoBackupDir(res.dirPath);
    }
  };

  const handleSaveBackupConfig = async () => {
    if (autoBackupEnabled && !autoBackupDir.trim()) {
      onToast(
        isAr ? 'يرجى اختيار أو إدخال مجلد النسخ الاحتياطي التلقائي أولاً' : 'Please choose a backup folder first',
        true,
      );
      return;
    }
    setSavingStorage(true);
    try {
      const next = await api('/api/storage/config', {
        method: 'PUT',
        body: JSON.stringify({
          auto_backup_enabled: autoBackupEnabled,
          auto_backup_dir: autoBackupDir.trim(),
          backup_keep_days: Math.max(1, Math.min(365, Number(backupKeepDays) || 30)),
        }),
      });
      setStorageCfg(next);
      onToast(
        autoBackupEnabled
          ? isAr
            ? 'تم حفظ وتفعيل النسخ الاحتياطي التلقائي اليومي بنجاح'
            : 'Daily automatic backup enabled & saved'
          : isAr
            ? 'تم حفظ إعدادات النسخ الاحتياطي'
            : 'Backup settings saved',
      );
    } catch (e: any) {
      onToast(e.message, true);
    } finally {
      setSavingStorage(false);
    }
  };

  const handleBackupNow = async () => {
    if (!autoBackupDir.trim()) {
      onToast(isAr ? 'يرجى اختيار مجلد النسخ الاحتياطي أولاً' : 'Select backup folder first', true);
      return;
    }
    setBackingUpNow(true);
    try {
      const res = await api('/api/storage/backup-now', {
        method: 'POST',
        body: JSON.stringify({ dir: autoBackupDir.trim() }),
      });
      if (res.config) setStorageCfg(res.config);
      onToast(
        isAr
          ? `تم إنشاء نسخة احتياطية فورية بنجاح: ${res.fileName}`
          : `Instant backup created: ${res.fileName}`,
      );
    } catch (e: any) {
      onToast(e.message, true);
    } finally {
      setBackingUpNow(false);
    }
  };

  const handleExportDbCopy = async () => {
    if (window.laserDesktop?.exportDbCopy) {
      const res = await window.laserDesktop.exportDbCopy();
      if (!res?.canceled) {
        if (res?.ok) {
          onToast(isAr ? `تم حفظ نسخة قاعدة البيانات في: ${res.filePath}` : `Database copy saved to: ${res.filePath}`);
        } else {
          onToast(res?.error || 'Export failed', true);
        }
      }
      return;
    }
    window.open(resolveAuthDownloadUrl('/api/backup'), '_blank');
  };

  const applyPreset = async (presetKey: string) => {
    try {
      const updated = await api('/api/settings/preset', {
        method: 'POST',
        body: JSON.stringify({ preset_key: presetKey }),
      });
      setForm(updated);
      onSettingsUpdated(updated);
      onToast(isAr ? 'تم تطبيق إعدادات العملة والضريبة بنجاح' : 'Regional tax & currency preset applied');
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const isTaxOn = form.tax_enabled !== 0;
      const updated = await api('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          ...form,
          tax_enabled: isTaxOn,
          tax_rate: isTaxOn ? Number(form.tax_rate) : 0,
          tax_inclusive: isTaxOn ? Boolean(form.tax_inclusive) : false,
          enable_zatca_qr: isTaxOn ? Boolean(form.enable_zatca_qr) : false,
          require_pin_on_startup: form.require_pin_on_startup !== 0,
          printer_name: String(form.printer_name || '').trim(),
          kitchen_printer_name: String(form.kitchen_printer_name || '').trim(),
          invoice_format: form.invoice_format === 'a4' ? 'a4' : '80mm',
          default_delivery_fee: Math.max(0, Number(form.default_delivery_fee || 0)),
          auto_print_receipt: Boolean(form.auto_print_receipt),
          auto_print_kitchen: Boolean(form.auto_print_kitchen),
          open_cash_drawer: Boolean(form.open_cash_drawer),
          loyalty_enabled: form.loyalty_enabled !== 0,
        }),
      });
      setForm(updated);
      onSettingsUpdated(updated);
      onToast(isAr ? 'تم حفظ الإعدادات بنجاح' : 'Settings saved successfully');
    } catch (e: any) {
      onToast(e.message, true);
    } finally {
      setSaving(false);
    }
  };

  const handleConnectRemoteServer = async () => {
    const cleaned = remoteUrl.trim();
    if (!cleaned) {
      setServerBaseUrl('');
      onToast(isAr ? 'تم الرجوع إلى وضع السيرفر المحلي — جاري إعادة التحميل...' : 'Switched back to Local Main Server...');
      setTimeout(() => window.location.reload(), 600);
      return;
    }
    setTestingNet(true);
    try {
      const check = await testServerConnection(cleaned);
      if (!check.ok) {
        onToast(
          isAr
            ? `تعذر الاتصال بالسيرفر (${check.error || 'تحقق من الـ IP والمنفذ'})`
            : `Could not reach server (${check.error || 'check IP and port'})`,
          true,
        );
        return;
      }
      setServerBaseUrl(cleaned);
      onToast(
        isAr
          ? `تم الاتصال بالسيرفر بنجاح (${check.latencyMs}ms) — جاري إعادة التحميل...`
          : `Connected to LAN server (${check.latencyMs}ms) — reloading...`,
      );
      setTimeout(() => window.location.reload(), 700);
    } finally {
      setTestingNet(false);
    }
  };

  const handleExecuteClean = async () => {
    if (!cleanModalScope || !cleanPin.trim()) return;
    setCleaning(true);
    try {
      await api('/api/settings/clean-data', {
        method: 'POST',
        body: JSON.stringify({ admin_pin: cleanPin.trim(), scope: cleanModalScope }),
      });
      const wasFactory = cleanModalScope === 'factory_reset';
      setCleanModalScope(null);
      setCleanPin('');
      onToast(
        wasFactory
          ? isAr ? 'تمت إعادة ضبط المصنع — جاري فتح معالج الإعداد...' : 'Factory reset complete — launching wizard...'
          : isAr ? 'تم تنظيف البيانات بنجاح!' : 'Data cleaned successfully!',
      );
      onDataCleaned?.(wasFactory);
    } catch (e: any) {
      onToast(e.message, true);
    } finally {
      setCleaning(false);
    }
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let binary = '';
      for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
      const base64 = btoa(binary);
      await api('/api/restore', { method: 'POST', body: JSON.stringify({ base64 }) });
      onToast(isAr ? 'تمت استعادة قاعدة البيانات — جاري التحديث...' : 'Database restored — reloading...');
      setTimeout(() => window.location.reload(), 800);
    } catch (err: any) {
      onToast(err.message, true);
    }
  };

  const activeRemote = getServerBaseUrl();
  const isTaxOn = form.tax_enabled !== 0;

  return (
    <div className="stack-md">
      {/* CLIENT-SERVER LAN NETWORK CARD */}
      <div className="card" style={{ borderColor: 'hsl(214, 65%, 80%)' }}>
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <Network size={16} style={{ marginInlineEnd: 6, color: 'var(--slate-blue)' }} />
              {isAr ? 'العمل بنظام السيرفر والعملاء (Client-Server على الشبكة المحلية LAN)' : 'LAN Client-Server Multi-Device Mode'}
            </h2>
            <p className="card-subtitle">
              {isAr
                ? 'شغّل جهازاً واحداً كسيرفر رئيسي، واربط به أي عدد من أجهزة الكاشير والتابلت على نفس شبكة الواي فاي أو LAN.'
                : 'Run one PC as the Main Server and connect unlimited Cashier PCs or tablets on the same Wi-Fi/LAN.'}
            </p>
          </div>
          <span className={`badge ${activeRemote ? 'badge-blue' : 'badge-emerald'}`}>
            <Wifi size={12} />
            {activeRemote
              ? isAr ? 'وضع العميل (Client)' : 'Client Mode'
              : isAr ? 'وضع السيرفر الرئيسي (Main Server)' : 'Main Server Mode'}
          </span>
        </div>

        <div className="grid-2">
          <div className="wizard-subbox stack-sm">
            <strong style={{ fontSize: 13.5 }}>
              {isAr ? '1. عنوان هذا السيرفر لربط الأجهزة الأخرى:' : '1. This Server LAN Address (for other terminals):'}
            </strong>
            <div className="stack-sm" style={{ gap: 6 }}>
              {(netInfo?.lanUrls?.length ? netInfo.lanUrls : [`http://127.0.0.1:${netInfo?.port || 3456}`]).map((u: string) => (
                <div key={u} className="row-between" style={{ padding: '6px 10px', background: 'var(--bg-surface)', borderRadius: 8, border: '1px solid var(--border-color)' }}>
                  <code className="mono" style={{ fontWeight: 700, color: 'var(--slate-blue)' }}>{u}</code>
                  <button
                    className="btn btn-sm"
                    onClick={() => {
                      navigator.clipboard?.writeText(u);
                      onToast(isAr ? 'تم نسخ عنوان السيرفر' : 'Server URL copied');
                    }}
                  >
                    <Copy size={13} />
                    {isAr ? 'نسخ' : 'Copy'}
                  </button>
                </div>
              ))}
            </div>
            <div className="text-muted" style={{ fontSize: 12 }}>
              {isAr
                ? 'افتح هذا الرابط من المتصفح على أي تابلت/جهاز آخر، أو أدخله في خانة "وضع العميل" على أجهزة الكاشير الأخرى.'
                : 'Open this URL on any tablet browser, or enter it in Client Mode on other Cashier PCs.'}
            </div>
          </div>

          <div className="wizard-subbox stack-sm">
            <strong style={{ fontSize: 13.5 }}>
              {isAr ? '2. ربط هذا الجهاز كعميل (Client) بسيرفر رئيسي آخر:' : '2. Connect This PC as a Client to Another Main Server:'}
            </strong>
            <div className="form-group">
              <label className="form-label">{isAr ? 'عنوان السيرفر الرئيسي (IP:Port)' : 'Main Server URL (IP:Port)'}</label>
              <input
                id="settings-remote-server-url"
                className="input mono"
                placeholder="http://192.168.1.10:3456"
                value={remoteUrl}
                onChange={(e) => setRemoteUrl(e.target.value)}
              />
            </div>
            <div className="row-gap">
              <button
                id="settings-connect-server-btn"
                className="btn btn-primary btn-sm"
                disabled={testingNet}
                onClick={handleConnectRemoteServer}
              >
                <Network size={14} />
                {testingNet
                  ? isAr ? 'جاري اختبار الاتصال...' : 'Testing...'
                  : remoteUrl.trim()
                    ? isAr ? 'اختبار الاتصال والربط كعميل' : 'Test & Connect as Client'
                    : isAr ? 'استخدام هذا الجهاز كسيرفر رئيسي' : 'Use Local Main Server'}
              </button>
              {activeRemote && (
                <button
                  className="btn btn-sm"
                  onClick={() => {
                    setServerBaseUrl('');
                    setRemoteUrl('');
                    window.location.reload();
                  }}
                >
                  {isAr ? 'فصل والعودة للمحلي' : 'Disconnect Client'}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* PRINTER & INVOICE FORMAT (80mm / A4 / PDF) CARD */}
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <Printer size={16} style={{ marginInlineEnd: 6, color: 'var(--accent)' }} />
              {isAr ? 'إعدادات الطابعة وشكل الفاتورة (80mm / A4 / PDF)' : 'Printer & Invoice Format Settings (80mm / A4 / PDF)'}
            </h2>
            <p className="card-subtitle">
              {isAr
                ? 'اختر الطابعة الافتراضية على جهازك وحدد تصميم الفاتورة الافتراضي (حرارية 80mm أو ورق رسمي A4 مع إمكانية التحميل PDF).'
                : 'Choose your default Windows/system printer and preferred invoice paper layout (80mm thermal or formal A4 + PDF export).'}
            </p>
          </div>
          {window.laserDesktop?.isElectron && (
            <button className="btn btn-sm" onClick={loadPrinters} disabled={loadingPrinters}>
              <RefreshCw size={13} />
              {isAr ? 'تحديث الطابعات' : 'Refresh Printers'}
            </button>
          )}
        </div>

        <div className="grid-2">
          <div className="stack-sm">
            <label className="form-label">{isAr ? 'الطابعة الافتراضية للنظام' : 'Default Receipt / Invoice Printer'}</label>
            {printers.length > 0 ? (
              <select
                id="settings-printer-select"
                className="select"
                value={form.printer_name || ''}
                onChange={(e) => setForm({ ...form, printer_name: e.target.value })}
              >
                <option value="">{isAr ? '— طابعة النظام الافتراضية (Default OS Printer) —' : '— System Default Printer —'}</option>
                {printers.map((p) => (
                  <option key={p.name} value={p.name}>
                    {p.displayName || p.name} {p.isDefault ? (isAr ? '(الافتراضية)' : '(Default)') : ''}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id="settings-printer-select"
                className="input"
                placeholder={isAr ? 'اسم الطابعة (مثال: Epson TM-T20 أو اتركه فارغاً للافتراضية)' : 'Printer Name (e.g. Epson TM-T20 or blank for default)'}
                value={form.printer_name || ''}
                onChange={(e) => setForm({ ...form, printer_name: e.target.value })}
              />
            )}
            <div className="text-muted" style={{ fontSize: 12 }}>
              {printers.length > 0
                ? isAr
                  ? `تم اكتشاف ${printers.length} طابعة مثبتة على جهازك.`
                  : `Detected ${printers.length} installed printer(s) on this computer.`
                : isAr
                  ? 'عند تشغيل البرنامج على ويندوز (.exe) تظهر قائمة جميع الطابعات المثبتة تلقائياً هنا، ويمكنك كتابة اسم الطابعة يدوياً أيضاً.'
                  : 'All installed Windows printers appear automatically in the Desktop .exe app, or type a printer name manually.'}
            </div>
          </div>

          <div className="stack-sm">
            <label className="form-label">{isAr ? 'شكل الفاتورة الافتراضي' : 'Default Invoice Layout'}</label>
            <div className="grid-2" style={{ gap: 10 }}>
              <button
                id="settings-format-80mm"
                type="button"
                className={`wizard-mini-choice ${form.invoice_format !== 'a4' ? 'selected' : ''}`}
                onClick={() => setForm({ ...form, invoice_format: '80mm' })}
              >
                <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Receipt size={15} />
                  {isAr ? 'فاتورة حرارية 80mm' : '80mm Thermal Receipt'}
                </strong>
                <span className="text-muted" style={{ fontSize: 11.5 }}>
                  {isAr ? 'مناسبة لطابعات الكاشير الحرارية (رول 80 مم)' : 'Compact roll format for POS thermal printers'}
                </span>
              </button>

              <button
                id="settings-format-a4"
                type="button"
                className={`wizard-mini-choice ${form.invoice_format === 'a4' ? 'selected' : ''}`}
                onClick={() => setForm({ ...form, invoice_format: 'a4' })}
              >
                <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <FileText size={15} />
                  {isAr ? 'فاتورة رسمية A4' : 'Formal A4 Invoice'}
                </strong>
                <span className="text-muted" style={{ fontSize: 11.5 }}>
                  {isAr ? 'مناسبة للطابعات المكتبية وتصدير ملفات PDF' : 'Full-page layout for office printers & PDF'}
                </span>
              </button>
            </div>
          </div>
        </div>

        <div className="grid-2" style={{ marginTop: 14 }}>
          <div className="stack-sm">
            <label className="form-label">
              {isAr ? 'طابعة المطبخ المخصصة (بون التحضير 80mm)' : 'Dedicated Kitchen Prep Printer (80mm)'}
            </label>
            {printers.length > 0 ? (
              <select
                id="settings-kitchen-printer-select"
                className="select"
                value={form.kitchen_printer_name || ''}
                onChange={(e) => setForm({ ...form, kitchen_printer_name: e.target.value })}
              >
                <option value="">
                  {isAr ? '— نفس طابعة الكاشير الافتراضية —' : '— Same as Default POS Printer —'}
                </option>
                {printers.map((p) => (
                  <option key={p.name} value={p.name}>
                    {p.displayName || p.name}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id="settings-kitchen-printer-select"
                className="input"
                placeholder={
                  isAr
                    ? 'اسم طابعة المطبخ على الشبكة/USB (اتركه فارغاً لاستخدام طابعة الكاشير)'
                    : 'Kitchen Printer Name (leave blank to use default receipt printer)'
                }
                value={form.kitchen_printer_name || ''}
                onChange={(e) => setForm({ ...form, kitchen_printer_name: e.target.value })}
              />
            )}
          </div>

          <div className="stack-sm">
            <label className="form-label">
              {isAr ? 'رسوم التوصيل الافتراضية لطلبات التوصيل' : 'Default Delivery Fee'}
            </label>
            <input
              id="settings-default-delivery-fee"
              type="number"
              min={0}
              step="0.5"
              className="input mono"
              placeholder="0"
              value={form.default_delivery_fee ?? 0}
              onChange={(e) => setForm({ ...form, default_delivery_fee: e.target.value })}
            />
            <div className="text-muted" style={{ fontSize: 12 }}>
              {isAr
                ? 'تُضاف تلقائياً عند اختيار قناة "توصيل" في نقطة البيع مع إمكانية تعديلها أو تصفيرها لكل فاتورة.'
                : 'Auto-filled on Delivery orders in POS and editable per invoice.'}
            </div>
          </div>
        </div>

        {/* Auto-Print Receipt, Auto-Print Kitchen Ticket, Cash Drawer & Loyalty */}
        <div
          id="settings-autoprint-box"
          style={{
            marginTop: 14,
            padding: 14,
            borderRadius: 12,
            background: 'var(--bg-subtle)',
            border: '1px solid var(--border-color)',
          }}
          className="grid-2"
        >
          <label className="row-gap" style={{ cursor: 'pointer', gap: 10, flexWrap: 'nowrap', alignItems: 'flex-start' }}>
            <input
              id="settings-auto-print-receipt"
              type="checkbox"
              style={{ marginTop: 3, flexShrink: 0 }}
              checked={Boolean(form.auto_print_receipt)}
              onChange={(e) => setForm({ ...form, auto_print_receipt: e.target.checked ? 1 : 0 })}
            />
            <div>
              <strong style={{ fontSize: 13.5 }}>
                {isAr ? 'طباعة فاتورة العميل تلقائياً بعد الدفع' : 'Auto-Print Customer Receipt on Payment'}
              </strong>
              <div className="text-muted" style={{ fontSize: 11.5 }}>
                {isAr ? 'تُطبع الفاتورة مباشرة على طابعة الكاشير فور تأكيد الدفع' : 'Silently prints customer receipt right after checkout'}
              </div>
            </div>
          </label>

          <label className="row-gap" style={{ cursor: 'pointer', gap: 10, flexWrap: 'nowrap', alignItems: 'flex-start' }}>
            <input
              id="settings-auto-print-kitchen"
              type="checkbox"
              style={{ marginTop: 3, flexShrink: 0 }}
              checked={Boolean(form.auto_print_kitchen)}
              onChange={(e) => setForm({ ...form, auto_print_kitchen: e.target.checked ? 1 : 0 })}
            />
            <div>
              <strong style={{ fontSize: 13.5 }}>
                {isAr ? 'طباعة بون المطبخ تلقائياً (عند الدفع أو حجز/إضافة طاولة)' : 'Auto-Print Kitchen Ticket (Paid & Unpaid Table Orders)'}
              </strong>
              <div className="text-muted" style={{ fontSize: 11.5 }}>
                {isAr
                  ? 'يرسل نسخة المطبخ تلقائياً لطابعة المطبخ أو طابعة كل قسم (حتى لو لم يدفع عميل الطاولة بعد)'
                  : 'Auto-routes kitchen tickets by category printer on checkout, table hold & appended items'}
              </div>
            </div>
          </label>

          <label className="row-gap" style={{ cursor: 'pointer', gap: 10, flexWrap: 'nowrap', alignItems: 'flex-start' }}>
            <input
              id="settings-open-cash-drawer"
              type="checkbox"
              style={{ marginTop: 3, flexShrink: 0 }}
              checked={Boolean(form.open_cash_drawer)}
              onChange={(e) => setForm({ ...form, open_cash_drawer: e.target.checked ? 1 : 0 })}
            />
            <div>
              <strong style={{ fontSize: 13.5 }}>
                {isAr ? 'فتح درج الكاش تلقائياً عند الدفع النقدي' : 'Auto-Open Cash Drawer on Cash Payment'}
              </strong>
              <div className="text-muted" style={{ fontSize: 11.5 }}>
                {isAr ? 'يرسل نبضة فتح لدرج النقود المتصل بطابعة الكاشير' : 'Triggers RJ11 cash drawer pulse on receipt printer'}
              </div>
            </div>
          </label>

          <label className="row-gap" style={{ cursor: 'pointer', gap: 10, flexWrap: 'nowrap', alignItems: 'flex-start' }}>
            <input
              id="settings-loyalty-enabled"
              type="checkbox"
              style={{ marginTop: 3, flexShrink: 0 }}
              checked={form.loyalty_enabled !== 0}
              onChange={(e) => setForm({ ...form, loyalty_enabled: e.target.checked ? 1 : 0 })}
            />
            <div>
              <strong style={{ fontSize: 13.5 }}>
                {isAr ? 'تفعيل برنامج نقاط الولاء للعملاء' : 'Enable Customer Loyalty Points'}
              </strong>
              <div className="text-muted" style={{ fontSize: 11.5 }}>
                {isAr ? 'تجميع نقاط تلقائياً لرقم جوال العميل مع كل فاتورة مدفوعة' : 'Auto-awards points to customer accounts on paid orders'}
              </div>
            </div>
          </label>
        </div>

        {/* MULTI-KITCHEN PRINTERS ROUTING TABLE (تخصيص طابعة لكل قسم: مشويات / شاورما / مشروبات) */}
        <div
          id="settings-kitchen-routing-box"
          style={{
            marginTop: 14,
            padding: 14,
            borderRadius: 12,
            background: 'var(--bg-subtle)',
            border: '1px solid var(--border-color)',
          }}
          className="stack-sm"
        >
          <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
            <div>
              <strong style={{ fontSize: 14, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Printer size={15} style={{ color: 'var(--accent)' }} />
                {isAr
                  ? 'توزيع طابعات المطبخ حسب الأقسام (مشويات • شاورما • مشروبات...)'
                  : 'Multi-Kitchen Station Printers by Category (Grills • Shawarma • Drinks...)'}
              </strong>
              <div className="text-muted" style={{ fontSize: 12, marginTop: 2 }}>
                {isAr
                  ? 'عند إصدار فاتورة تحتوي أصنافاً من عدة أقسام (مثل بيبسي + شاورما + مشاوي)، يُطبع لكل قسم بون مستقل على طابعته تلقائياً.'
                  : 'When an order has items from multiple categories (e.g. Pepsi + Shawarma + Grills), each category prints its own dedicated ticket to its assigned printer automatically.'}
              </div>
            </div>
            <button
              id="settings-save-kitchen-routing-btn"
              type="button"
              className="btn btn-primary btn-sm"
              disabled={savingRouting}
              onClick={handleSaveKitchenRouting}
            >
              <Save size={14} />
              {savingRouting
                ? isAr ? 'جاري الحفظ...' : 'Saving...'
                : isAr ? 'حفظ توزيع الطابعات' : 'Save Printer Routing'}
            </button>
          </div>

          {menuCategories.length === 0 ? (
            <div className="text-muted" style={{ fontSize: 12.5, padding: '8px 0' }}>
              {isAr ? 'لا توجد أقسام بعد — أضف أقسامك من صفحة "الأقسام والمنتجات" لتخصيص طابعة لكل قسم.' : 'No categories yet — add categories in Catalog to assign station printers.'}
            </div>
          ) : (
            <div className="table-wrap" style={{ marginTop: 4 }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{isAr ? 'القسم / محطة التحضير' : 'Category / Prep Station'}</th>
                    <th>{isAr ? 'طابعة المطبخ المخصصة لهذا القسم' : 'Assigned Kitchen Printer'}</th>
                    <th style={{ width: 130 }}>{isAr ? 'اختبار الطابعة' : 'Test Print'}</th>
                  </tr>
                </thead>
                <tbody>
                  {menuCategories.map((cat) => (
                    <tr key={cat.id}>
                      <td>
                        <div className="row-gap" style={{ gap: 8 }}>
                          <span
                            style={{
                              width: 12,
                              height: 12,
                              borderRadius: 4,
                              background: cat.color || '#b45309',
                              display: 'inline-block',
                              flexShrink: 0,
                            }}
                          />
                          <strong>{isAr ? cat.name_ar : cat.name_en}</strong>
                        </div>
                      </td>
                      <td>
                        {printers.length > 0 ? (
                          <select
                            id={`settings-cat-printer-${cat.id}`}
                            className="select"
                            value={catPrinterMap[cat.id] || ''}
                            onChange={(e) =>
                              setCatPrinterMap((prev) => ({ ...prev, [cat.id]: e.target.value }))
                            }
                          >
                            <option value="">
                              {isAr ? '— طابعة المطبخ العامة الافتراضية —' : '— Default Kitchen Printer —'}
                            </option>
                            {printers.map((p) => (
                              <option key={p.name} value={p.name}>
                                {p.displayName || p.name}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            id={`settings-cat-printer-${cat.id}`}
                            className="input"
                            placeholder={
                              isAr
                                ? `مثال: طابعة ${cat.name_ar} (اتركه فارغاً لطابعة المطبخ العامة)`
                                : `e.g. ${cat.name_en}-Printer (blank = default kitchen)`
                            }
                            value={catPrinterMap[cat.id] || ''}
                            onChange={(e) =>
                              setCatPrinterMap((prev) => ({ ...prev, [cat.id]: e.target.value }))
                            }
                          />
                        )}
                      </td>
                      <td>
                        <button
                          id={`test-cat-printer-${cat.id}`}
                          type="button"
                          className="btn btn-sm"
                          onClick={() => handleTestStationPrinter(cat)}
                        >
                          <Printer size={13} />
                          {isAr ? 'اختبار' : 'Test'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* v4.0.0: Unlimited Custom Commercial Sub-Printers Manager */}
      <KitchenPrintersPanel
        lang={lang}
        settings={settings}
        installedPrinters={printers}
        onToast={onToast}
      />

      {/* v4.0.0: ZATCA Phase 2 (Fatoora UBL 2.1 XML & Hash Chain) */}
      <ZatcaPhase2Panel
        lang={lang}
        settings={settings}
        onSettingsSaved={() => api('/api/settings').then((s) => onSettingsUpdated(s)).catch(() => {})}
        onToast={onToast}
      />

      {/* v4.0.0: Cloud Backup Sync & Daily Owner Closing Summary */}
      <OwnerSummaryAndCloudPanel
        lang={lang}
        settings={settings}
        onSettingsSaved={() => api('/api/settings').then((s) => onSettingsUpdated(s)).catch(() => {})}
        onToast={onToast}
      />

      {/* Regional Presets */}
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <Globe size={16} style={{ marginInlineEnd: 6 }} />
              {t.regionalPresets}
            </h2>
            <p className="card-subtitle">
              {isAr
                ? 'اختر قالباً جاهزاً أو خصّص العملة ونسبة الضريبة بحرية من الأسفل'
                : 'Pick a regional preset or customize currency and tax rules freely below'}
            </p>
          </div>
        </div>
        <div className="grid-3">
          <button
            id="preset-saudi-btn"
            className={`btn btn-lg ${form.preset_key === 'saudi' ? 'btn-primary' : ''}`}
            style={{ whiteSpace: 'normal', lineHeight: 1.35, minHeight: 54, textAlign: 'center' }}
            onClick={() => applyPreset('saudi')}
          >
            {t.saudiPreset}
          </button>
          <button
            id="preset-egypt-btn"
            className={`btn btn-lg ${form.preset_key === 'egypt' ? 'btn-primary' : ''}`}
            style={{ whiteSpace: 'normal', lineHeight: 1.35, minHeight: 54, textAlign: 'center' }}
            onClick={() => applyPreset('egypt')}
          >
            {t.egyptPreset}
          </button>
          <button
            id="preset-uae-btn"
            className={`btn btn-lg ${form.preset_key === 'uae' ? 'btn-primary' : ''}`}
            style={{ whiteSpace: 'normal', lineHeight: 1.35, minHeight: 54, textAlign: 'center' }}
            onClick={() => applyPreset('uae')}
          >
            {t.uaePreset}
          </button>
        </div>
      </div>

      {/* Restaurant Profile & Tax/Security Config */}
      <div className="grid-2">
        <div className="card stack-md">
          <h2 className="card-title">{t.restaurantProfile}</h2>
          <div className="form-grid">
            <div className="form-group">
              <label className="form-label">{isAr ? 'اسم المطعم (عربي)' : 'Restaurant Name (AR)'}</label>
              <input className="input" value={form.restaurant_name_ar || ''} onChange={(e) => setForm({ ...form, restaurant_name_ar: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">{isAr ? 'اسم المطعم (إنجليزي)' : 'Restaurant Name (EN)'}</label>
              <input className="input" value={form.restaurant_name_en || ''} onChange={(e) => setForm({ ...form, restaurant_name_en: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">{t.vatNo}</label>
              <input className="input mono" disabled={!isTaxOn} value={form.vat_number || ''} onChange={(e) => setForm({ ...form, vat_number: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">{isAr ? 'السجل التجاري' : 'CR Number'}</label>
              <input className="input mono" value={form.cr_number || ''} onChange={(e) => setForm({ ...form, cr_number: e.target.value })} />
            </div>
            <div className="form-group full">
              <label className="form-label">{isAr ? 'العنوان (عربي)' : 'Address (AR)'}</label>
              <input className="input" value={form.address_ar || ''} onChange={(e) => setForm({ ...form, address_ar: e.target.value })} />
            </div>
            <div className="form-group full">
              <label className="form-label">{isAr ? 'العنوان (إنجليزي)' : 'Address (EN)'}</label>
              <input className="input" value={form.address_en || ''} onChange={(e) => setForm({ ...form, address_en: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">{isAr ? 'الهاتف' : 'Phone'}</label>
              <input className="input mono" value={form.phone || ''} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">{isAr ? 'تذييل الفاتورة' : 'Receipt Footer'}</label>
              <input className="input" value={form.receipt_footer_ar || ''} onChange={(e) => setForm({ ...form, receipt_footer_ar: e.target.value })} />
            </div>
          </div>
        </div>

        <div className="card stack-md">
          <h2 className="card-title">{t.taxCurrencyConfig}</h2>

          {/* PROMINENT TAX-ENABLED / TAX-FREE TOGGLE */}
          <div
            style={{
              padding: '12px 14px',
              borderRadius: 10,
              border: `1.5px solid ${isTaxOn ? 'var(--emerald)' : 'var(--accent)'}`,
              background: isTaxOn ? 'var(--emerald-soft)' : 'var(--accent-soft)',
            }}
          >
            <label className="row-between" style={{ cursor: 'pointer' }}>
              <div>
                <div style={{ fontWeight: 800, fontSize: 14 }}>
                  {isTaxOn
                    ? isAr ? 'الضريبة مفعّلة (محل خاضع للضريبة)' : 'Tax Enabled (Taxable Business)'
                    : isAr ? 'نظام بدون ضريبة (0% — غير خاضع للضريبة)' : 'Tax-Free Mode (0% — No Tax on Invoices)'}
                </div>
                <div className="text-muted" style={{ fontSize: 12, marginTop: 2 }}>
                  {isTaxOn
                    ? isAr ? 'تُحسب الضريبة تلقائياً على كل فاتورة وتُرحّل لحساب الضريبة.' : 'Tax is calculated on invoices and posted to VAT Payable.'
                    : isAr ? 'لن تظهر سطور الضريبة أو رمز ZATCA على الفواتير (فاتورة مبيعات عادية).' : 'VAT lines and tax QR are hidden; invoices print as standard Sales Invoices.'}
                </div>
              </div>
              <input
                id="settings-tax-enabled"
                type="checkbox"
                style={{ width: 20, height: 20, accentColor: 'var(--emerald)' }}
                checked={isTaxOn}
                onChange={(e) => {
                  const enabled = e.target.checked ? 1 : 0;
                  setForm({
                    ...form,
                    tax_enabled: enabled,
                    tax_rate: enabled ? (Number(form.tax_rate) > 0 ? form.tax_rate : 15) : 0,
                  });
                }}
              />
            </label>
          </div>

          <div className="form-grid">
            <div className="form-group">
              <label className="form-label">{isAr ? 'رمز العملة (ISO)' : 'Currency Code'}</label>
              <input className="input mono" value={form.currency_code || ''} onChange={(e) => setForm({ ...form, currency_code: e.target.value, preset_key: 'custom' })} />
            </div>
            <div className="form-group">
              <label className="form-label">{isAr ? 'نسبة الضريبة (%)' : 'Tax Rate (%)'}</label>
              <input
                id="settings-tax-rate"
                type="number"
                step="0.5"
                disabled={!isTaxOn}
                className="input mono"
                value={isTaxOn ? (form.tax_rate ?? 15) : 0}
                onChange={(e) => setForm({ ...form, tax_rate: e.target.value, preset_key: 'custom' })}
              />
            </div>
            <div className="form-group">
              <label className="form-label">{isAr ? 'اختصار العملة (عربي)' : 'Symbol (AR)'}</label>
              <input className="input" value={form.currency_symbol_ar || ''} onChange={(e) => setForm({ ...form, currency_symbol_ar: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">{isAr ? 'اختصار العملة (إنجليزي)' : 'Symbol (EN)'}</label>
              <input className="input" value={form.currency_symbol_en || ''} onChange={(e) => setForm({ ...form, currency_symbol_en: e.target.value })} />
            </div>
            <div className="form-group full" style={{ opacity: isTaxOn ? 1 : 0.45 }}>
              <label className="row-gap" style={{ cursor: isTaxOn ? 'pointer' : 'not-allowed', marginTop: 6 }}>
                <input
                  type="checkbox"
                  disabled={!isTaxOn}
                  checked={isTaxOn && Boolean(form.tax_inclusive)}
                  onChange={(e) => setForm({ ...form, tax_inclusive: e.target.checked ? 1 : 0 })}
                />
                <strong>{t.taxInclusive}</strong>
              </label>
            </div>
            <div className="form-group full" style={{ opacity: isTaxOn ? 1 : 0.45 }}>
              <label className="row-gap" style={{ cursor: isTaxOn ? 'pointer' : 'not-allowed' }}>
                <input
                  type="checkbox"
                  disabled={!isTaxOn}
                  checked={isTaxOn && Boolean(form.enable_zatca_qr)}
                  onChange={(e) => setForm({ ...form, enable_zatca_qr: e.target.checked ? 1 : 0 })}
                />
                <strong>{t.enableQr}</strong>
              </label>
            </div>
            <div className="form-group full">
              <label className="row-gap" style={{ cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={form.require_pin_on_startup !== 0}
                  onChange={(e) => setForm({ ...form, require_pin_on_startup: e.target.checked ? 1 : 0 })}
                />
                <strong>
                  <ShieldCheck size={14} style={{ marginInlineEnd: 4, color: 'var(--emerald)' }} />
                  {isAr ? 'طلب الرقم السري تلقائياً عند كل تشغيل للبرنامج' : 'Require PIN Passcode on Every Startup'}
                </strong>
              </label>
            </div>
          </div>

          <div style={{ marginTop: 'auto', display: 'flex', justifyContent: 'flex-end' }}>
            <button id="save-settings-btn" className="btn btn-primary btn-lg" disabled={saving} onClick={handleSave}>
              <Save size={16} />
              {t.save}
            </button>
          </div>
        </div>
      </div>

      {/* Database Location & Daily Automatic Backup */}
      <div className="card stack-md" id="settings-storage-card">
        <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h2 className="card-title">
              <Database size={16} style={{ marginInlineEnd: 6 }} />
              {isAr ? 'موقع قاعدة البيانات والنسخ الاحتياطي التلقائي اليومي' : 'Database Location & Daily Automatic Backup'}
            </h2>
            <p className="card-subtitle">
              {isAr
                ? 'اختر مكان حفظ قاعدة البيانات لتتمكن من سحبها خارجياً في أي وقت، وفعّل النسخ الاحتياطي التلقائي اليومي في المجلد الذي تختاره.'
                : 'Choose where your SQLite database is stored so you can copy it anytime, and configure daily automatic backups to any folder.'}
            </p>
          </div>
          <div className="row-gap" style={{ flexWrap: 'wrap' }}>
            <button id="settings-export-db-btn" className="btn btn-emerald btn-sm" onClick={handleExportDbCopy}>
              <Download size={15} />
              {isAr ? 'سحب نسخة قاعدة البيانات (.db)' : 'Export DB Copy (.db)'}
            </button>
            <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
              <Upload size={15} />
              {t.restoreBackup}
              <input type="file" accept=".db,.sqlite" style={{ display: 'none' }} onChange={handleRestoreFile} />
            </label>
            {onRerunWizard && (
              <button id="rerun-wizard-btn" className="btn btn-sm" onClick={onRerunWizard}>
                <RotateCcw size={15} />
                {isAr ? 'إعادة تشغيل معالج الإعداد' : 'Re-run Setup Wizard'}
              </button>
            )}
          </div>
        </div>

        <div className="grid-2" style={{ gap: 14 }}>
          {/* 1. Database Location */}
          <div
            style={{
              padding: 14,
              borderRadius: 12,
              background: 'var(--bg-subtle)',
              border: '1px solid var(--border-color)',
              minWidth: 0,
              overflow: 'hidden',
            }}
            className="stack-sm"
          >
            <div className="row-between">
              <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 14 }}>
                <HardDrive size={15} style={{ color: 'var(--amber)' }} />
                {isAr ? 'موقع ملف قاعدة البيانات الحالي' : 'Current Database File Location'}
              </strong>
              {window.laserDesktop?.openFolder && storageCfg?.db_dir && (
                <button
                  id="settings-open-db-folder-btn"
                  className="btn btn-ghost btn-sm"
                  onClick={() => window.laserDesktop?.openFolder?.(storageCfg.db_dir)}
                >
                  <FolderOpen size={14} />
                  {isAr ? 'فتح المجلد' : 'Open Folder'}
                </button>
              )}
            </div>

            <div
              id="settings-db-path"
              className="mono"
              dir="ltr"
              style={{
                fontSize: 12,
                padding: '8px 10px',
                borderRadius: 8,
                background: 'var(--bg-surface)',
                border: '1px solid var(--border-color)',
                wordBreak: 'break-all',
                overflowWrap: 'anywhere',
                whiteSpace: 'normal',
                maxWidth: '100%',
              }}
            >
              {storageCfg?.db_path || (isAr ? 'قاعدة بيانات محلية' : 'Local SQLite Database')}
            </div>

            {!window.laserDesktop?.chooseDbFolder && (
              <div className="form-group">
                <label className="form-label" style={{ fontSize: 12 }}>
                  {isAr ? 'مسار المجلد الجديد لقاعدة البيانات' : 'Target Database Folder Path'}
                </label>
                <input
                  id="settings-custom-db-dir-input"
                  className="input mono"
                  dir="ltr"
                  placeholder="D:\MahmoudRestaurantData"
                  value={customDbDir}
                  onChange={(e) => setCustomDbDir(e.target.value)}
                />
              </div>
            )}

            <div className="row-gap" style={{ marginTop: 4 }}>
              <button
                id="settings-change-db-dir-btn"
                className="btn btn-primary btn-sm"
                disabled={movingDb}
                onClick={handleChooseDbFolder}
              >
                <FolderOpen size={14} />
                {movingDb
                  ? isAr ? 'جاري نقل قاعدة البيانات...' : 'Moving Database...'
                  : window.laserDesktop?.chooseDbFolder
                    ? isAr ? 'اختيار موقع جديد لقاعدة البيانات' : 'Choose New Database Folder'
                    : isAr ? 'نقل قاعدة البيانات لهذا المسار' : 'Move Database to Folder'}
              </button>
            </div>
            <div className="text-muted" style={{ fontSize: 11.5 }}>
              {isAr
                ? 'يمكنك اختيار أي مجلد على القرص D أو فلاشة خارجية لحفظ ملف mahmoud-restaurant.db وسحبه بسهولة.'
                : 'Pick any folder on D:\\ or an external drive so you can easily access or copy mahmoud-restaurant.db.'}
            </div>
          </div>

          {/* 2. Daily Automatic Backup */}
          <div
            style={{
              padding: 14,
              borderRadius: 12,
              background: 'var(--bg-subtle)',
              border: '1px solid var(--border-color)',
            }}
            className="stack-sm"
          >
            <div className="row-between">
              <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 14 }}>
                <Clock size={15} style={{ color: 'var(--emerald)' }} />
                {isAr ? 'النسخ الاحتياطي التلقائي اليومي' : 'Daily Automatic Backup'}
              </strong>
              <label className="row-gap" style={{ cursor: 'pointer', gap: 6 }}>
                <input
                  id="settings-auto-backup-toggle"
                  type="checkbox"
                  checked={autoBackupEnabled}
                  onChange={(e) => setAutoBackupEnabled(e.target.checked)}
                />
                <span className={`badge ${autoBackupEnabled ? 'badge-emerald' : 'badge-neutral'}`}>
                  {autoBackupEnabled ? (isAr ? 'مفعّل يومياً' : 'Enabled Daily') : (isAr ? 'متوقف' : 'Disabled')}
                </span>
              </label>
            </div>

            <div className="form-group">
              <label className="form-label" style={{ fontSize: 12 }}>
                {isAr ? 'مجلد حفظ النسخ الاحتياطية اليومية' : 'Daily Backup Folder'}
              </label>
              <div className="row-gap" style={{ gap: 6 }}>
                <input
                  id="settings-backup-dir-input"
                  className="input mono"
                  dir="ltr"
                  style={{ flex: 1 }}
                  placeholder={isAr ? 'مثال: D:\\RestaurantBackups' : 'e.g. D:\\RestaurantBackups'}
                  value={autoBackupDir}
                  onChange={(e) => setAutoBackupDir(e.target.value)}
                />
                {window.laserDesktop?.chooseFolder && (
                  <button
                    id="settings-choose-backup-dir-btn"
                    type="button"
                    className="btn btn-sm"
                    onClick={handleChooseBackupFolder}
                  >
                    <FolderOpen size={14} />
                    {isAr ? 'اختيار مجلد' : 'Browse'}
                  </button>
                )}
              </div>
            </div>

            <div className="row-gap" style={{ alignItems: 'flex-end', flexWrap: 'wrap', gap: 8 }}>
              <div className="form-group" style={{ width: 120 }}>
                <label className="form-label" style={{ fontSize: 11.5 }}>
                  {isAr ? 'الاحتفاظ بآخر (يوم)' : 'Keep Last (Days)'}
                </label>
                <input
                  id="settings-backup-keep-days"
                  type="number"
                  min={1}
                  max={365}
                  className="input mono"
                  value={backupKeepDays}
                  onChange={(e) => setBackupKeepDays(e.target.value)}
                />
              </div>
              <button
                id="settings-save-backup-config-btn"
                className="btn btn-primary btn-sm"
                disabled={savingStorage}
                onClick={handleSaveBackupConfig}
              >
                <Save size={14} />
                {isAr ? 'حفظ الإعدادات' : 'Save Backup'}
              </button>
              <button
                id="settings-backup-now-btn"
                className="btn btn-emerald btn-sm"
                disabled={backingUpNow || !autoBackupDir.trim()}
                onClick={handleBackupNow}
              >
                <Download size={14} />
                {backingUpNow
                  ? isAr ? 'جاري النسخ...' : 'Backing up...'
                  : isAr ? 'نسخ احتياطي الآن' : 'Backup Now'}
              </button>
              {window.laserDesktop?.openFolder && autoBackupDir.trim() && (
                <button
                  className="btn btn-ghost btn-sm"
                  onClick={() => window.laserDesktop?.openFolder?.(autoBackupDir.trim())}
                >
                  <FolderOpen size={14} />
                </button>
              )}
            </div>

            <div className="text-muted" style={{ fontSize: 12 }}>
              {storageCfg?.last_auto_backup_date ? (
                <span id="settings-last-backup-info" className="text-emerald">
                  {isAr ? '✓ آخر نسخة يومية:' : '✓ Last daily backup:'}{' '}
                  <strong className="mono">{storageCfg.last_auto_backup_date}</strong>
                  {storageCfg.recent_backups?.length > 0 && (
                    <span>
                      {' '}
                      ({storageCfg.recent_backups.length} {isAr ? 'نسخ محفوظة' : 'saved files'})
                    </span>
                  )}
                </span>
              ) : (
                <span>
                  {isAr
                    ? 'لم يتم أخذ نسخة تلقائية بعد — اختر المجلد وفعّل الخيار للحفظ التلقائي كل يوم.'
                    : 'No automatic backup taken yet — select a folder and enable daily backup.'}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* DATA CLEANUP & FACTORY RESET (ADMIN PIN PROTECTED) */}
      <div className="card" style={{ borderColor: 'hsl(0, 62%, 82%)', background: 'var(--crimson-soft)' }}>
        <div className="card-header">
          <div>
            <h2 className="card-title text-crimson">
              <AlertTriangle size={16} style={{ marginInlineEnd: 6 }} />
              {isAr ? 'تنظيف البيانات وتصفير النظام' : 'Clean Data & Reset System'}
            </h2>
            <p className="card-subtitle">
              {isAr
                ? 'تتطلب هذه العمليات الرقم السري للمدير الرئيسي. يُنصح بأخذ نسخة احتياطية قبل التنظيف.'
                : 'Protected by Master Admin PIN. Download a .db backup before cleaning data.'}
            </p>
          </div>
        </div>

        <div className="grid-3">
          <button
            id="clean-transactions-btn"
            className="btn btn-danger"
            onClick={() => {
              setCleanPin('');
              setCleanModalScope('transactions');
            }}
          >
            <Trash2 size={15} />
            {isAr ? 'تنظيف الفواتير والحركات فقط' : 'Clean Transactions Only'}
          </button>

          <button
            id="clean-full-btn"
            className="btn btn-danger"
            onClick={() => {
              setCleanPin('');
              setCleanModalScope('full_clean');
            }}
          >
            <Trash2 size={15} />
            {isAr ? 'تنظيف شامل (بدون أي منتجات)' : 'Full Clean (Zero Products)'}
          </button>

          <button
            id="clean-factory-btn"
            className="btn btn-danger"
            onClick={() => {
              setCleanPin('');
              setCleanModalScope('factory_reset');
            }}
          >
            <RotateCcw size={15} />
            {isAr ? 'إعادة ضبط المصنع بالكامل' : 'Full Factory Reset'}
          </button>
        </div>
      </div>

      {/* CONFIRM CLEAN DATA MODAL */}
      {cleanModalScope && (
        <div className="modal-backdrop">
          <div className="modal modal-sm">
            <div className="modal-header">
              <h3 className="modal-title text-crimson">
                <AlertTriangle size={16} style={{ marginInlineEnd: 6 }} />
                {isAr ? 'تأكيد تنظيف البيانات' : 'Confirm Data Cleanup'}
              </h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setCleanModalScope(null)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body stack-md">
              <div style={{ fontSize: 13.5, lineHeight: 1.6 }}>
                {cleanModalScope === 'transactions'
                  ? isAr
                    ? 'سيتم مسح جميع الفواتير، المشتريات، المصروفات، العهد، الورديات، والقيود اليومية وتصفير كميات المخزون، مع الاحتفاظ بالمنتجات والوصفات والموظفين.'
                    : 'Deletes all invoices, purchases, expenses, custodies, shifts, and journal entries while keeping your products, recipes, and staff.'
                  : cleanModalScope === 'full_clean'
                    ? isAr
                      ? 'سيتم مسح جميع الفواتير والقيود + مسح جميع المنتجات والمواد الخام والوصفات والموردين لتبدأ من الصفر وتضيف منتجاتك بنفسك.'
                      : 'Deletes all transactions AND all products, recipes, ingredients, and suppliers so you start from zero.'
                    : isAr
                      ? 'سيتم تصفير كامل النظام وإعادة فتح معالج الإعداد الأولي من البداية.'
                      : 'Wipes all data and re-launches the First-Run Setup Wizard.'}
              </div>

              <div className="form-group">
                <label className="form-label">
                  {isAr ? 'أدخل الرقم السري للمدير الرئيسي للتأكيد:' : 'Enter Master Admin PIN to confirm:'}
                </label>
                <input
                  id="clean-admin-pin-input"
                  type="password"
                  className="input mono"
                  placeholder="••••"
                  value={cleanPin}
                  onChange={(e) => setCleanPin(e.target.value)}
                  autoFocus
                />
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setCleanModalScope(null)}>{t.cancel}</button>
              <button
                id="confirm-clean-btn"
                className="btn btn-danger"
                disabled={cleaning || cleanPin.length < 4}
                onClick={handleExecuteClean}
              >
                <Trash2 size={15} />
                {cleaning
                  ? isAr ? 'جاري التنظيف...' : 'Cleaning...'
                  : isAr ? 'تأكيد التنظيف النهائي' : 'Confirm Wipe'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
