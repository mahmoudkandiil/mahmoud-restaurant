import { useEffect, useState } from 'react';
import { Cloud, Copy, ExternalLink, RefreshCw, Save, Send } from 'lucide-react';
import { api, fmtMoney } from '../api';
import type { Lang } from '../i18n';

interface Props {
  lang: Lang;
  settings: any;
  onSettingsSaved: () => void;
  onToast: (msg: string, isError?: boolean) => void;
}

export function OwnerSummaryAndCloudPanel({ lang, settings, onSettingsSaved, onToast }: Props) {
  const isAr = lang === 'ar';
  const sym = isAr ? settings?.currency_symbol_ar || 'ر.س' : settings?.currency_symbol_en || 'SAR';
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [report, setReport] = useState<any>(null);
  const [cloudPath, setCloudPath] = useState(settings?.cloud_sync_path || '');
  const [cloudEnabled, setCloudEnabled] = useState(Number(settings?.cloud_sync_enabled || 0) === 1);
  const [ownerWhatsapp, setOwnerWhatsapp] = useState(settings?.owner_whatsapp || '');
  const [ownerEmail, setOwnerEmail] = useState(settings?.owner_email || '');
  const [ownerWebhook, setOwnerWebhook] = useState(settings?.owner_webhook_url || '');
  const [syncing, setSyncing] = useState(false);

  const loadSummary = async (targetDate = date) => {
    try {
      const res = await api(`/api/reports/owner-daily-summary?date=${encodeURIComponent(targetDate)}`);
      setReport(res);
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  useEffect(() => {
    loadSummary(date);
  }, [date]);

  const handleSaveCloudSettings = async () => {
    try {
      await api('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          cloud_sync_path: cloudPath,
          cloud_sync_enabled: cloudEnabled ? 1 : 0,
          owner_whatsapp: ownerWhatsapp,
          owner_email: ownerEmail,
          owner_webhook_url: ownerWebhook,
        }),
      });
      onToast(isAr ? 'تم حفظ إعدادات المزامنة السحابية وتقارير المالك' : 'Cloud sync & owner summary settings saved');
      onSettingsSaved();
      await loadSummary(date);
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleSyncNow = async () => {
    if (!cloudPath.trim()) {
      onToast(isAr ? 'يرجى تحديد مسار مجلد Google Drive أو OneDrive أولاً' : 'Specify Google Drive / OneDrive sync folder path first', true);
      return;
    }
    setSyncing(true);
    try {
      const res = await api('/api/backup/cloud-sync', {
        method: 'POST',
        body: JSON.stringify({ cloud_sync_path: cloudPath }),
      });
      onToast(isAr ? `تمت المزامنة السحابية بنجاح: ${res.filePath}` : `Cloud backup synced: ${res.filePath}`);
      onSettingsSaved();
      await loadSummary(date);
    } catch (e: any) {
      onToast(e.message, true);
    } finally {
      setSyncing(false);
    }
  };

  const copySummary = async () => {
    const txt = isAr ? report?.message_ar : report?.message_en;
    if (!txt) return;
    try {
      await navigator.clipboard.writeText(txt);
      onToast(isAr ? 'تم نسخ ملخص إغلاق اليوم' : 'Daily summary copied');
    } catch {
      onToast(isAr ? 'تعذر النسخ التلقائي' : 'Copy failed', true);
    }
  };

  return (
    <div className="panel" id="cloud-owner-panel">
      <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h3 style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Cloud size={18} />
            {isAr ? 'النسخ الاحتياطي السحابي وملخص إغلاق اليوم للمالك' : 'Cloud Backup Sync & Daily Owner Summary'}
          </h3>
          <p className="muted" style={{ fontSize: 12, marginTop: 2 }}>
            {isAr
              ? 'مزامنة تلقائية لمجلد Google Drive / OneDrive مع إرسال فوري لملخص الأرباح والمبيعات اليومي للمالك عبر واتساب أو Webhook.'
              : 'Auto-sync backups to Google Drive / OneDrive folder and send daily closing profit reports to the owner via WhatsApp or Webhook.'}
          </p>
        </div>
      </div>
      <div className="panel-body">
        <div className="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))' }}>
          <label className="field">
            <span>{isAr ? 'مسار مجلد المزامنة السحابية (Google Drive / OneDrive)' : 'Cloud Sync Folder Path (Google Drive / OneDrive)'}</span>
            <input
              className="input"
              placeholder="C:\Users\Owner\Google Drive\MahmoudBackups"
              value={cloudPath}
              onChange={(e) => setCloudPath(e.target.value)}
            />
          </label>
          <label className="field">
            <span>{isAr ? 'رقم واتساب المالك (مع مفتاح الدولة)' : 'Owner WhatsApp Number (with country code)'}</span>
            <input
              className="input"
              placeholder="9665XXXXXXXX"
              value={ownerWhatsapp}
              onChange={(e) => setOwnerWhatsapp(e.target.value)}
            />
          </label>
          <label className="field">
            <span>{isAr ? 'بريد المالك الإلكتروني (اختياري)' : 'Owner Email (Optional)'}</span>
            <input
              className="input"
              placeholder="owner@restaurant.com"
              value={ownerEmail}
              onChange={(e) => setOwnerEmail(e.target.value)}
            />
          </label>
          <label className="field">
            <span>{isAr ? 'رابط Webhook للإشعار التلقائي (اختياري)' : 'Webhook URL (Optional)'}</span>
            <input
              className="input"
              placeholder="https://hooks.example.com/..."
              value={ownerWebhook}
              onChange={(e) => setOwnerWebhook(e.target.value)}
            />
          </label>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, marginTop: 10 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
            <input type="checkbox" checked={cloudEnabled} onChange={(e) => setCloudEnabled(e.target.checked)} />
            {isAr ? 'تفعيل المزامنة السحابية التلقائية يومياً' : 'Enable daily automatic cloud sync'}
          </label>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn btn-outline btn-sm" onClick={handleSaveCloudSettings}>
              <Save size={14} /> {isAr ? 'حفظ الإعدادات' : 'Save Settings'}
            </button>
            <button id="cloud-sync-now-btn" className="btn btn-primary btn-sm" disabled={syncing} onClick={handleSyncNow}>
              <RefreshCw size={14} /> {syncing ? (isAr ? 'جاري المزامنة...' : 'Syncing...') : isAr ? 'مزامنة سحابية الآن' : 'Sync to Cloud Now'}
            </button>
          </div>
        </div>
        {report?.last_cloud_sync_at && (
          <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>
            {isAr ? 'آخر مزامنة سحابية:' : 'Last Cloud Sync:'} <span className="mono">{report.last_cloud_sync_at.slice(0, 19).replace('T', ' ')}</span>
          </div>
        )}

        {/* Daily Owner Report Preview */}
        {report?.summary && (
          <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--border-color)' }}>
            <div className="row-between" style={{ marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <strong>{isAr ? 'ملخص إغلاق اليوم للمالك' : 'Daily Owner Closing Summary'}</strong>
                <input
                  type="date"
                  className="input"
                  style={{ width: 155 }}
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button className="btn btn-outline btn-sm" onClick={copySummary}>
                  <Copy size={14} /> {isAr ? 'نسخ التقرير' : 'Copy Text'}
                </button>
                <a
                  href={isAr ? report.wa_link_ar : report.wa_link_en}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-primary btn-sm"
                  style={{ textDecoration: 'none' }}
                >
                  <Send size={14} /> {isAr ? 'إرسال للمالك عبر واتساب' : 'Send via WhatsApp'} <ExternalLink size={12} />
                </a>
              </div>
            </div>

            <div className="kpi-grid" style={{ marginBottom: 10 }}>
              <div className="kpi-card">
                <div className="kpi-label">{isAr ? 'إجمالي المبيعات' : 'Gross Sales'}</div>
                <div className="kpi-value">{fmtMoney(report.summary.gross_sales, sym)}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">{isAr ? 'تكلفة البضاعة (COGS)' : 'COGS'}</div>
                <div className="kpi-value">{fmtMoney(report.summary.cogs, sym)}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">{isAr ? 'المصروفات' : 'Expenses'}</div>
                <div className="kpi-value">{fmtMoney(report.summary.expenses, sym)}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">{isAr ? 'صافي الربح التقديري' : 'Est. Net Profit'}</div>
                <div className="kpi-value" style={{ color: report.summary.estimated_profit >= 0 ? 'var(--success)' : 'var(--danger)' }}>
                  {fmtMoney(report.summary.estimated_profit, sym)}
                </div>
              </div>
            </div>

            <pre
              style={{
                whiteSpace: 'pre-wrap',
                padding: 12,
                borderRadius: 8,
                background: 'var(--bg-subtle, rgba(0,0,0,0.04))',
                border: '1px solid var(--border-color)',
                fontSize: 12.5,
                lineHeight: 1.6,
                margin: 0,
              }}
            >
              {isAr ? report.message_ar : report.message_en}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}
