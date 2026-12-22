import { useEffect, useState } from 'react';
import { CheckCircle2, Download, FileCode2, KeyRound, Save, Send, ShieldCheck } from 'lucide-react';
import { api, fmtMoney } from '../api';
import type { Lang } from '../i18n';

interface Props {
  lang: Lang;
  settings: any;
  onSettingsSaved: () => void;
  onToast: (msg: string, isError?: boolean) => void;
}

export function ZatcaPhase2Panel({ lang, settings, onSettingsSaved, onToast }: Props) {
  const isAr = lang === 'ar';
  const sym = isAr ? settings?.currency_symbol_ar || 'ر.س' : settings?.currency_symbol_en || 'SAR';
  const [status, setStatus] = useState<any>(null);
  const [invoices, setInvoices] = useState<any[]>([]);
  const [form, setForm] = useState({
    zatca_phase: Number(settings?.zatca_phase || 1),
    zatca_env: settings?.zatca_env || 'sandbox',
    zatca_crn: settings?.zatca_crn || settings?.cr_number || '',
    zatca_street: settings?.zatca_street || '',
    zatca_building: settings?.zatca_building || '',
    zatca_district: settings?.zatca_district || '',
    zatca_city: settings?.zatca_city || 'الرياض',
    zatca_postal_code: settings?.zatca_postal_code || '',
    zatca_csid: settings?.zatca_csid || '',
  });
  const [busyId, setBusyId] = useState<number | null>(null);

  const loadAll = async () => {
    try {
      const [st, inv] = await Promise.all([api('/api/zatca/status'), api('/api/zatca/invoices')]);
      setStatus(st);
      setInvoices(Array.isArray(inv) ? inv : []);
      setForm((prev) => ({
        ...prev,
        zatca_phase: Number(st.zatca_phase || 1),
        zatca_env: st.zatca_env || 'sandbox',
        zatca_crn: st.zatca_crn || prev.zatca_crn,
        zatca_street: st.zatca_street || prev.zatca_street,
        zatca_building: st.zatca_building || prev.zatca_building,
        zatca_district: st.zatca_district || prev.zatca_district,
        zatca_city: st.zatca_city || prev.zatca_city,
        zatca_postal_code: st.zatca_postal_code || prev.zatca_postal_code,
      }));
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleSave = async () => {
    try {
      await api('/api/settings', { method: 'PUT', body: JSON.stringify(form) });
      onToast(isAr ? 'تم حفظ إعدادات الفوترة الإلكترونية ZATCA المرحلة الثانية' : 'ZATCA Phase 2 settings saved');
      onSettingsSaved();
      await loadAll();
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleGenerateKeys = async () => {
    try {
      const res = await api('/api/zatca/generate-keys', { method: 'POST' });
      onToast(isAr ? res.message_ar : res.message_en);
      onSettingsSaved();
      await loadAll();
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleDownloadXml = async (orderId: number, orderNo: string) => {
    setBusyId(orderId);
    try {
      const res = await api(`/api/zatca/orders/${orderId}/xml`, { method: 'POST' });
      const blob = new Blob([res.xml], { type: 'application/xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ZATCA-${orderNo}.xml`;
      a.click();
      URL.revokeObjectURL(url);
      onToast(isAr ? `تم توليد وتحميل ملف UBL 2.1 XML للفاتورة ${orderNo}` : `UBL 2.1 XML downloaded for ${orderNo}`);
      await loadAll();
    } catch (e: any) {
      onToast(e.message, true);
    } finally {
      setBusyId(null);
    }
  };

  const handleSubmitOrder = async (orderId: number) => {
    setBusyId(orderId);
    try {
      const res = await api(`/api/zatca/orders/${orderId}/submit`, { method: 'POST' });
      onToast(
        isAr
          ? `تمت المعالجة بنجاح (${res.zatca_status === 'cleared' ? 'اعتماد B2B' : 'إبلاغ B2C'}) — ICV #${res.icv}`
          : `Processed (${res.zatca_status}) — ICV #${res.icv}`,
      );
      await loadAll();
    } catch (e: any) {
      onToast(e.message, true);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="panel" id="zatca-phase2-panel">
      <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h3 style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <ShieldCheck size={18} />
            {isAr ? 'الفوترة الإلكترونية — ZATCA المرحلة الثانية (فاتورة UBL 2.1)' : 'ZATCA Phase 2 (Fatoora UBL 2.1 XML & Hash Chain)'}
          </h3>
          <p className="muted" style={{ fontSize: 12, marginTop: 2 }}>
            {isAr
              ? 'توليد ملفات UBL 2.1 XML الموقّعة تشفيرياً، تسلسل ICV و PIH (SHA-256)، ورمز QR للمرحلة الثانية (Tags 1-9) مع الاعتماد والإبلاغ.'
              : 'Generates cryptographically signed UBL 2.1 XML, SHA-256 ICV/PIH hash chain, Phase 2 TLV QR (Tags 1–9), and B2B Clearance / B2C Reporting.'}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button id="zatca-gen-keys-btn" className="btn btn-outline btn-sm" onClick={handleGenerateKeys}>
            <KeyRound size={14} /> {isAr ? 'توليد مفاتيح ECDSA وشهادة تجريبية' : 'Generate ECDSA Keys & CSID'}
          </button>
          <button className="btn btn-primary btn-sm" onClick={handleSave}>
            <Save size={14} /> {isAr ? 'حفظ الإعدادات' : 'Save ZATCA Config'}
          </button>
        </div>
      </div>

      <div className="panel-body">
        {status && (
          <div className="kpi-grid" style={{ marginBottom: 14 }}>
            <div className="kpi-card">
              <div className="kpi-label">{isAr ? 'وضع التشغيل' : 'Active Phase'}</div>
              <div className="kpi-value">{status.zatca_phase === 2 ? (isAr ? 'المرحلة الثانية' : 'Phase 2') : isAr ? 'المرحلة الأولى' : 'Phase 1'}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">{isAr ? 'حالة التوقيع التشفيري' : 'Crypto Keys / CSID'}</div>
              <div className="kpi-value" style={{ fontSize: 15, color: status.has_private_key ? 'var(--success)' : 'var(--warning)' }}>
                {status.has_private_key ? (isAr ? 'مُفعّل وجاهز ✓' : 'Active & Signed ✓') : isAr ? 'غير مُولّد' : 'Not Configured'}
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">{isAr ? 'عداد الفواتير (ICV)' : 'ICV Counter'}</div>
              <div className="kpi-value mono">{status.icv_counter}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">{isAr ? 'فواتير مُبلّغة / مُعتمدة' : 'Reported / Cleared'}</div>
              <div className="kpi-value mono">{status.stats?.submitted_count || 0} / {status.stats?.total_paid || 0}</div>
            </div>
          </div>
        )}

        <div className="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
          <label className="field">
            <span>{isAr ? 'مرحلة ZATCA' : 'ZATCA Phase'}</span>
            <select
              className="input"
              value={form.zatca_phase}
              onChange={(e) => setForm({ ...form, zatca_phase: Number(e.target.value) })}
            >
              <option value={1}>{isAr ? 'المرحلة الأولى (QR TLV 1-5)' : 'Phase 1 (QR TLV)'}</option>
              <option value={2}>{isAr ? 'المرحلة الثانية (XML + توقيع + PIH)' : 'Phase 2 (UBL XML + Crypto)'}</option>
            </select>
          </label>
          <label className="field">
            <span>{isAr ? 'بيئة الربط' : 'Environment'}</span>
            <select
              className="input"
              value={form.zatca_env}
              onChange={(e) => setForm({ ...form, zatca_env: e.target.value })}
            >
              <option value="sandbox">Sandbox ({isAr ? 'تجريبي' : 'Test'})</option>
              <option value="simulation">Simulation ({isAr ? 'محاكاة فاتورة' : 'Fatoora Sim'})</option>
              <option value="production">Production ({isAr ? 'إنتاج فعلي' : 'Live'})</option>
            </select>
          </label>
          <label className="field">
            <span>{isAr ? 'السجل التجاري (CRN)' : 'CRN'}</span>
            <input className="input" value={form.zatca_crn} onChange={(e) => setForm({ ...form, zatca_crn: e.target.value })} />
          </label>
          <label className="field">
            <span>{isAr ? 'الشارع' : 'Street'}</span>
            <input className="input" value={form.zatca_street} onChange={(e) => setForm({ ...form, zatca_street: e.target.value })} />
          </label>
          <label className="field">
            <span>{isAr ? 'رقم المبنى' : 'Building No.'}</span>
            <input className="input" value={form.zatca_building} onChange={(e) => setForm({ ...form, zatca_building: e.target.value })} />
          </label>
          <label className="field">
            <span>{isAr ? 'الحي' : 'District'}</span>
            <input className="input" value={form.zatca_district} onChange={(e) => setForm({ ...form, zatca_district: e.target.value })} />
          </label>
          <label className="field">
            <span>{isAr ? 'المدينة' : 'City'}</span>
            <input className="input" value={form.zatca_city} onChange={(e) => setForm({ ...form, zatca_city: e.target.value })} />
          </label>
          <label className="field">
            <span>{isAr ? 'الرمز البريدي' : 'Postal Code'}</span>
            <input className="input" value={form.zatca_postal_code} onChange={(e) => setForm({ ...form, zatca_postal_code: e.target.value })} />
          </label>
        </div>

        {/* Invoices Hash Chain & XML Table */}
        <div style={{ marginTop: 16 }}>
          <strong style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
            <FileCode2 size={15} />
            {isAr ? 'سجل فواتير المرحلة الثانية وسلسلة التشفير (ICV / SHA-256)' : 'Phase 2 Invoices & Cryptographic Hash Chain'}
          </strong>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{isAr ? 'الفاتورة' : 'Invoice'}</th>
                  <th>{isAr ? 'النوع' : 'Type'}</th>
                  <th>ICV</th>
                  <th>{isAr ? 'الإجمالي' : 'Total'}</th>
                  <th>{isAr ? 'الحالة' : 'Status'}</th>
                  <th>{isAr ? 'إجراءات' : 'Actions'}</th>
                </tr>
              </thead>
              <tbody>
                {invoices.slice(0, 15).map((inv) => (
                  <tr key={inv.id}>
                    <td className="mono">{inv.order_no}</td>
                    <td>{Number(inv.is_b2b_invoice) === 1 ? <span className="badge badge-info">B2B Standard</span> : <span className="badge badge-muted">B2C Simplified</span>}</td>
                    <td className="mono">{inv.zatca_icv || '—'}</td>
                    <td className="mono">{fmtMoney(inv.total_amount, sym)}</td>
                    <td>
                      {inv.zatca_status === 'cleared' || inv.zatca_status === 'reported' ? (
                        <span className="badge badge-success" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <CheckCircle2 size={12} /> {inv.zatca_status === 'cleared' ? (isAr ? 'مُعتمدة' : 'Cleared') : isAr ? 'مُبلّغة' : 'Reported'}
                        </span>
                      ) : inv.zatca_status === 'generated' ? (
                        <span className="badge badge-warning">{isAr ? 'XML جاهز' : 'XML Ready'}</span>
                      ) : (
                        <span className="badge badge-muted">{isAr ? 'بانتظار التوليد' : 'Pending'}</span>
                      )}
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          className="btn btn-outline btn-sm"
                          disabled={busyId === inv.id}
                          onClick={() => handleDownloadXml(inv.id, inv.order_no)}
                        >
                          <Download size={12} /> XML
                        </button>
                        <button
                          className="btn btn-primary btn-sm"
                          disabled={busyId === inv.id}
                          onClick={() => handleSubmitOrder(inv.id)}
                        >
                          <Send size={12} /> {isAr ? 'إبلاغ' : 'Report'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {invoices.length === 0 && (
                  <tr>
                    <td colSpan={6} className="muted" style={{ textAlign: 'center', padding: 16 }}>
                      {isAr ? 'لا توجد فواتير مدفوعة بعد' : 'No paid invoices yet'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
