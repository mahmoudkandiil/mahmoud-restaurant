import { useEffect, useState } from 'react';
import {
  Banknote,
  Clock,
  Lock,
  PlayCircle,
  Plus,
  Printer,
  Users,
  X,
} from 'lucide-react';
import { api, fmtMoney } from '../api';
import { DICT, pickName, type Lang } from '../i18n';

interface ShiftsProps {
  lang: Lang;
  settings: any;
  currentUser: any;
  onToast: (msg: string, isError?: boolean) => void;
  onDataChanged: () => void;
}

export function ShiftsView({ lang, settings, currentUser, onToast, onDataChanged }: ShiftsProps) {
  const t = DICT[lang];
  const sym = lang === 'ar' ? settings?.currency_symbol_ar : settings?.currency_symbol_en;

  const [tab, setTab] = useState<'shifts' | 'staff'>('shifts');
  const [shifts, setShifts] = useState<any[]>([]);
  const [currentShift, setCurrentShift] = useState<any>(null);
  const [users, setUsers] = useState<any[]>([]);

  // Modals
  const [showOpenShift, setShowOpenShift] = useState(false);
  const [openingCash, setOpeningCash] = useState('1000');

  const [showCloseShift, setShowCloseShift] = useState(false);
  const [actualCash, setActualCash] = useState('');
  const [closeNotes, setCloseNotes] = useState('');

  const [zReportShift, setZReportShift] = useState<any>(null);

  const canManageStaff =
    !currentUser?.role || currentUser.role === 'admin' || currentUser.role === 'accountant';

  const [showAddUser, setShowAddUser] = useState(false);
  const [editingUserId, setEditingUserId] = useState<number | null>(null);
  const [newUser, setNewUser] = useState({
    name_ar: '',
    name_en: '',
    role: 'cashier',
    pin: '',
    phone: '',
    monthly_salary: '4000',
    is_active: 1,
  });

  const load = async () => {
    const [sh, cur, us] = await Promise.all([
      api('/api/shifts'),
      api('/api/shifts/current'),
      api('/api/users'),
    ]);
    setShifts(sh || []);
    setCurrentShift(cur);
    setUsers(us || []);
  };

  useEffect(() => {
    load();
  }, []);

  const handleOpenShift = async () => {
    try {
      await api('/api/shifts/open', {
        method: 'POST',
        body: JSON.stringify({
          cashier_id: currentUser?.id || 3,
          opening_cash: Number(openingCash || 0),
        }),
      });
      setShowOpenShift(false);
      await load();
      onDataChanged();
      onToast(lang === 'ar' ? 'تم فتح وردية جديدة بنجاح' : 'New shift opened');
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const isAr = lang === 'ar';

  const describeVariance = (raw: number | null | undefined) => {
    const v = Number(raw || 0);
    const abs = Math.abs(v);
    if (v >= 0.01) {
      return {
        kind: 'overage' as const,
        label: isAr ? 'زيادة في الصندوق' : 'Cash Overage (Surplus)',
        shortBadge: isAr ? `زيادة +${fmtMoney(abs, sym)}` : `Overage +${fmtMoney(abs, sym)}`,
        detail: isAr
          ? `زيادة في الصندوق بمبلغ +${fmtMoney(abs, sym)}`
          : `Cash Overage (Surplus) of +${fmtMoney(abs, sym)}`,
        badgeClass: 'badge-blue',
        textClass: 'text-emerald',
        bg: 'hsl(214, 75%, 95%)',
        border: 'hsl(214, 65%, 78%)',
      };
    }
    if (v <= -0.01) {
      return {
        kind: 'shortage' as const,
        label: isAr ? 'عجز في الصندوق' : 'Cash Shortage (Deficit)',
        shortBadge: isAr ? `عجز -${fmtMoney(abs, sym)}` : `Shortage -${fmtMoney(abs, sym)}`,
        detail: isAr
          ? `عجز في الصندوق بمبلغ -${fmtMoney(abs, sym)}`
          : `Cash Shortage (Deficit) of -${fmtMoney(abs, sym)}`,
        badgeClass: 'badge-crimson',
        textClass: 'text-crimson',
        bg: 'var(--crimson-soft)',
        border: 'hsl(0, 62%, 82%)',
      };
    }
    return {
      kind: 'balanced' as const,
      label: isAr ? 'الصندوق مطابق تماماً' : 'Exact Match (Balanced)',
      shortBadge: isAr ? `مطابق (${fmtMoney(0, sym)})` : `Balanced (${fmtMoney(0, sym)})`,
      detail: isAr
        ? 'الصندوق مطابق تماماً — لا يوجد عجز أو زيادة (0.00)'
        : 'Drawer Balanced — No Shortage or Overage (0.00)',
      badgeClass: 'badge-emerald',
      textClass: 'text-emerald',
      bg: 'var(--emerald-soft)',
      border: 'hsl(152, 48%, 74%)',
    };
  };

  const handleCloseShift = async () => {
    if (!currentShift) return;
    try {
      const closed = await api(`/api/shifts/${currentShift.id}/close`, {
        method: 'POST',
        body: JSON.stringify({
          actual_cash: Number(actualCash || 0),
          notes: closeNotes,
        }),
      });
      setShowCloseShift(false);
      setZReportShift(closed);
      await load();
      onDataChanged();
      const info = describeVariance(closed.variance);
      onToast(
        isAr
          ? `تم إغلاق الوردية — ${info.detail}`
          : `Shift closed — ${info.detail}`,
      );
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleSaveUser = async () => {
    try {
      if (editingUserId) {
        await api(`/api/users/${editingUserId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            ...newUser,
            monthly_salary: Number(newUser.monthly_salary || 0),
            is_active: Boolean(newUser.is_active),
          }),
        });
        onToast(lang === 'ar' ? 'تم تحديث بيانات وصلاحيات الموظف بنجاح' : 'Employee updated');
      } else {
        await api('/api/users', {
          method: 'POST',
          body: JSON.stringify({ ...newUser, monthly_salary: Number(newUser.monthly_salary || 0) }),
        });
        onToast(lang === 'ar' ? 'تمت إضافة الموظف بنجاح' : 'Employee added');
      }
      setShowAddUser(false);
      setEditingUserId(null);
      setNewUser({ name_ar: '', name_en: '', role: 'cashier', pin: '', phone: '', monthly_salary: '4000', is_active: 1 });
      await load();
      onDataChanged();
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const openEditUser = (u: any) => {
    setEditingUserId(u.id);
    setNewUser({
      name_ar: u.name_ar || '',
      name_en: u.name_en || '',
      role: u.role || 'cashier',
      pin: String(u.pin || ''),
      phone: u.phone || '',
      monthly_salary: String(u.monthly_salary ?? 0),
      is_active: u.is_active ? 1 : 0,
    });
    setShowAddUser(true);
  };

  const handlePostPayroll = async () => {
    try {
      const r = await api('/api/users/post-payroll', {
        method: 'POST',
        body: JSON.stringify({ payment_source: 'bank' }),
      });
      onDataChanged();
      onToast(
        lang === 'ar'
          ? `تم ترحيل مسير الرواتب (${fmtMoney(r.totalPayroll, sym)}) وقيده محاسبياً`
          : `Monthly payroll (${fmtMoney(r.totalPayroll, sym)}) posted to General Ledger`,
      );
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const expectedNow = Number(currentShift?.expected_cash || 0);
  const previewVariance = Number(actualCash || 0) - expectedNow;

  return (
    <div className="stack-md">
      <div className="tabs">
        <button className={`tab-btn ${tab === 'shifts' ? 'active' : ''}`} onClick={() => setTab('shifts')}>
          <Clock size={16} />
          {t.shiftsZReport}
        </button>
        {canManageStaff && (
          <button className={`tab-btn ${tab === 'staff' ? 'active' : ''}`} onClick={() => setTab('staff')}>
            <Users size={16} />
            {t.staffList}
          </button>
        )}
      </div>

      {tab === 'shifts' && (
        <div className="stack-md">
          {/* Active Shift Monitor */}
          {currentShift ? (
            <div className="card" style={{ borderColor: 'hsl(152, 48%, 74%)' }}>
              <div className="card-header">
                <div>
                  <div className="row-gap">
                    <span className="badge badge-emerald">{t.shiftOpen}</span>
                    <h2 className="card-title mono">{currentShift.shift_no}</h2>
                  </div>
                  <p className="card-subtitle">
                    {lang === 'ar' ? 'الكاشير:' : 'Cashier:'}{' '}
                    <strong>{lang === 'ar' ? currentShift.cashier_name_ar : currentShift.cashier_name_en}</strong> •{' '}
                    {String(currentShift.opened_at).slice(0, 16).replace('T', ' ')}
                  </p>
                </div>
                <button
                  id="close-shift-btn"
                  className="btn btn-primary"
                  onClick={() => {
                    setActualCash(String(currentShift.expected_cash));
                    setCloseNotes('');
                    setShowCloseShift(true);
                  }}
                >
                  <Lock size={15} />
                  {t.closeShiftZ}
                </button>
              </div>

              <div className="grid-4">
                <div className="kpi-card">
                  <span className="kpi-label">{t.openingCash}</span>
                  <div className="kpi-value num" style={{ fontSize: 19 }}>{fmtMoney(currentShift.opening_cash, sym)}</div>
                </div>
                <div className="kpi-card">
                  <span className="kpi-label">{lang === 'ar' ? 'مبيعات الكاش' : 'Cash Sales'}</span>
                  <div className="kpi-value num text-emerald" style={{ fontSize: 19 }}>{fmtMoney(currentShift.cash_sales, sym)}</div>
                </div>
                <div className="kpi-card">
                  <span className="kpi-label">{lang === 'ar' ? 'البطاقة + التوصيل' : 'Card + Delivery'}</span>
                  <div className="kpi-value num" style={{ fontSize: 19 }}>
                    {fmtMoney(Number(currentShift.card_sales) + Number(currentShift.delivery_sales), sym)}
                  </div>
                </div>
                <div className="kpi-card" style={{ background: 'var(--accent-soft)', borderColor: 'var(--accent)' }}>
                  <span className="kpi-label">{t.expectedCash}</span>
                  <div className="kpi-value num" style={{ fontSize: 20, color: 'var(--accent-text)' }}>
                    {fmtMoney(currentShift.expected_cash, sym)}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="card row-between">
              <div>
                <h2 className="card-title">{t.shiftClosed}</h2>
                <p className="card-subtitle">
                  {lang === 'ar'
                    ? 'افتح وردية كاشير جديدة لتتبع المبيعات النقدية وجرد الصندوق في نهاية اليوم'
                    : 'Open a cashier shift to track cash drawer sales and issue a daily Z-Report'}
                </p>
              </div>
              <button className="btn btn-emerald" onClick={() => setShowOpenShift(true)}>
                <PlayCircle size={16} />
                {t.openNewShift}
              </button>
            </div>
          )}

          {/* Shifts History */}
          <div className="card">
            <div className="card-header">
              <h2 className="card-title">{lang === 'ar' ? 'سجل الورديات وتقارير Z' : 'Shifts & Z-Reports Archive'}</h2>
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{lang === 'ar' ? 'رقم الوردية' : 'Shift #'}</th>
                    <th>{lang === 'ar' ? 'الكاشير' : 'Cashier'}</th>
                    <th>{lang === 'ar' ? 'الفتح' : 'Opened'}</th>
                    <th>{lang === 'ar' ? 'إجمالي المبيعات' : 'Total Sales'}</th>
                    <th>{t.expectedCash}</th>
                    <th>{t.actualCash}</th>
                    <th>{t.cashVariance}</th>
                    <th>{t.status}</th>
                    <th>{t.actions}</th>
                  </tr>
                </thead>
                <tbody>
                    {shifts.map((s) => {
                      const vInfo = describeVariance(s.variance);
                      return (
                        <tr key={s.id}>
                          <td className="mono" style={{ fontWeight: 700 }}>{s.shift_no}</td>
                          <td>{isAr ? s.cashier_name_ar : s.cashier_name_en}</td>
                          <td className="mono" style={{ fontSize: 12 }}>{String(s.opened_at).slice(0, 16).replace('T', ' ')}</td>
                          <td className="num" style={{ fontWeight: 700 }}>{fmtMoney(s.total_sales, sym)}</td>
                          <td className="num">{fmtMoney(s.expected_cash)}</td>
                          <td className="num">{s.actual_cash != null ? fmtMoney(s.actual_cash) : '—'}</td>
                          <td>
                            {s.status === 'closed' ? (
                              <span className={`badge ${vInfo.badgeClass}`} style={{ fontWeight: 700 }}>
                                {vInfo.shortBadge}
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td>
                            <span className={`badge ${s.status === 'open' ? 'badge-emerald' : 'badge-neutral'}`}>
                              {s.status === 'open' ? t.open : (isAr ? 'مغلقة' : 'Closed')}
                            </span>
                          </td>
                          <td>
                            <button className="btn btn-sm" onClick={() => setZReportShift(s)}>
                              <Printer size={13} />
                              Z-Report
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
      )}

      {tab === 'staff' && canManageStaff && (
        <div className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">{t.staffList}</h2>
              <p className="card-subtitle">
                {lang === 'ar'
                  ? `إجمالي الرواتب الشهرية النشطة: ${fmtMoney(
                      users.filter((u) => u.is_active).reduce((s, u) => s + Number(u.monthly_salary || 0), 0),
                      sym,
                    )}`
                  : `Active Monthly Payroll: ${fmtMoney(
                      users.filter((u) => u.is_active).reduce((s, u) => s + Number(u.monthly_salary || 0), 0),
                      sym,
                    )}`}
              </p>
            </div>
            <div className="row-gap">
              <button className="btn" onClick={handlePostPayroll}>
                <Banknote size={15} />
                {t.postPayroll}
              </button>
              <button
                className="btn btn-primary"
                onClick={() => {
                  setEditingUserId(null);
                  setNewUser({ name_ar: '', name_en: '', role: 'cashier', pin: '', phone: '', monthly_salary: '4000', is_active: 1 });
                  setShowAddUser(true);
                }}
              >
                <Plus size={15} />
                {t.addEmployee}
              </button>
            </div>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{lang === 'ar' ? 'الموظف' : 'Employee'}</th>
                  <th>{lang === 'ar' ? 'الصلاحية (RBAC)' : 'Role (RBAC)'}</th>
                  <th>PIN</th>
                  <th>{lang === 'ar' ? 'الجوال' : 'Phone'}</th>
                  <th>{lang === 'ar' ? 'الراتب الشهري' : 'Monthly Salary'}</th>
                  <th>{t.status}</th>
                  <th>{t.actions}</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id}>
                    <td>
                      <strong>{pickName(u, lang)}</strong>
                      <div className="text-muted" style={{ fontSize: 11.5 }}>
                        {lang === 'ar' ? u.name_en : u.name_ar}
                      </div>
                    </td>
                    <td>
                      <span className="badge badge-blue">
                        {t[`role_${u.role}` as keyof typeof t] || u.role}
                      </span>
                    </td>
                    <td className="mono">{u.pin}</td>
                    <td className="mono">{u.phone}</td>
                    <td className="num" style={{ fontWeight: 700 }}>{fmtMoney(u.monthly_salary, sym)}</td>
                    <td>
                      <span className={`badge ${u.is_active ? 'badge-emerald' : 'badge-neutral'}`}>
                        {u.is_active ? (lang === 'ar' ? 'نشط' : 'Active') : (lang === 'ar' ? 'موقوف' : 'Inactive')}
                      </span>
                    </td>
                    <td>
                      <button className="btn btn-sm" onClick={() => openEditUser(u)}>
                        {lang === 'ar' ? 'تعديل الصلاحية / PIN' : 'Edit Role / PIN'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* OPEN SHIFT MODAL */}
      {showOpenShift && (
        <div className="modal-backdrop">
          <div className="modal modal-sm">
            <div className="modal-header">
              <h3 className="modal-title">{t.openNewShift}</h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setShowOpenShift(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body">
              <div className="form-group">
                <label className="form-label">{t.openingCash}</label>
                <input
                  type="number"
                  className="input mono"
                  value={openingCash}
                  onChange={(e) => setOpeningCash(e.target.value)}
                />
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setShowOpenShift(false)}>{t.cancel}</button>
              <button className="btn btn-emerald" onClick={handleOpenShift}>{t.openNewShift}</button>
            </div>
          </div>
        </div>
      )}

      {/* CLOSE SHIFT MODAL */}
      {showCloseShift && currentShift && (() => {
        const previewInfo = describeVariance(previewVariance);
        return (
          <div className="modal-backdrop">
            <div className="modal modal-sm" id="close-shift-modal">
              <div className="modal-header">
                <h3 className="modal-title">{t.closeShiftZ}</h3>
                <button className="btn btn-ghost btn-sm" onClick={() => setShowCloseShift(false)}>
                  <X size={16} />
                </button>
              </div>
              <div className="modal-body stack-md">
                <div className="row-between">
                  <span>{t.expectedCash}:</span>
                  <strong className="num">{fmtMoney(expectedNow, sym)}</strong>
                </div>
                <div className="form-group">
                  <label className="form-label">{t.actualCash}</label>
                  <input
                    id="shift-actual-cash-input"
                    type="number"
                    step="0.5"
                    className="input mono"
                    value={actualCash}
                    onChange={(e) => setActualCash(e.target.value)}
                    autoFocus
                  />
                </div>
                <div
                  id="shift-variance-box"
                  style={{
                    padding: '12px 14px',
                    borderRadius: 10,
                    background: previewInfo.bg,
                    border: `1.5px solid ${previewInfo.border}`,
                  }}
                >
                  <div className="row-between">
                    <span style={{ fontWeight: 800, fontSize: 13.5 }} className={previewInfo.textClass}>
                      {previewInfo.kind === 'overage'
                        ? isAr ? '▲ زيادة في الصندوق:' : '▲ Cash Overage:'
                        : previewInfo.kind === 'shortage'
                          ? isAr ? '▼ عجز في الصندوق:' : '▼ Cash Shortage:'
                          : isAr ? '✓ حالة الصندوق:' : '✓ Drawer Status:'}
                    </span>
                    <strong className={`num ${previewInfo.textClass}`} style={{ fontSize: 15 }}>
                      {previewInfo.kind === 'overage'
                        ? `+${fmtMoney(Math.abs(previewVariance), sym)}`
                        : previewInfo.kind === 'shortage'
                          ? `-${fmtMoney(Math.abs(previewVariance), sym)}`
                          : isAr ? 'مطابق (0.00)' : 'Balanced (0.00)'}
                    </strong>
                  </div>
                  <div className="text-muted" style={{ fontSize: 11.5, marginTop: 4 }}>
                    {previewInfo.kind === 'overage'
                      ? isAr
                        ? 'النقدية الفعلية أكبر من المتوقع — سيتم تسجيل المبلغ كـ "زيادة صندوق" في القيد المحاسبي.'
                        : 'Actual cash exceeds expected — will post as Cash Overage to GL.'
                      : previewInfo.kind === 'shortage'
                        ? isAr
                          ? 'النقدية الفعلية أقل من المتوقع — سيتم تسجيل المبلغ كـ "عجز صندوق" في القيد المحاسبي.'
                          : 'Actual cash is below expected — will post as Cash Shortage to GL.'
                        : isAr
                          ? 'النقدية الفعلية مطابقة للنقدية المتوقعة تماماً.'
                          : 'Actual counted cash matches expected cash exactly.'}
                  </div>
                </div>
                <div className="form-group">
                  <label className="form-label">{t.notes}</label>
                  <input className="input" value={closeNotes} onChange={(e) => setCloseNotes(e.target.value)} />
                </div>
              </div>
              <div className="modal-footer">
                <button className="btn" onClick={() => setShowCloseShift(false)}>{t.cancel}</button>
                <button id="confirm-close-shift-btn" className="btn btn-primary" onClick={handleCloseShift}>
                  {t.closeShiftZ}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Z-REPORT MODAL */}
      {zReportShift && (() => {
        const zInfo = describeVariance(zReportShift.variance);
        return (
          <div className="modal-backdrop">
            <div className="modal modal-sm" id="zreport-modal">
              <div className="modal-header no-print">
                <h3 className="modal-title">Z-Report — {zReportShift.shift_no}</h3>
                <button className="btn btn-ghost btn-sm" onClick={() => setZReportShift(null)}>
                  <X size={16} />
                </button>
              </div>
              <div className="modal-body" style={{ background: 'var(--bg-subtle)' }}>
                <div className="receipt-paper printable-area">
                  <div className="receipt-center">
                    <img
                      src="./logo.png"
                      alt={t.brandName}
                      style={{ width: 42, height: 42, borderRadius: 9, margin: '0 auto 5px', display: 'block' }}
                    />
                    <div style={{ fontSize: 16, fontWeight: 800 }}>
                      {isAr ? settings?.restaurant_name_ar : settings?.restaurant_name_en}
                    </div>
                    <div style={{ fontSize: 13, fontWeight: 800, marginTop: 4 }}>
                      {isAr ? 'تقرير إغلاق الصندوق (Z-Report)' : 'End-of-Shift Z-Report'}
                    </div>
                    <div className="mono" style={{ fontSize: 12 }}>{zReportShift.shift_no}</div>
                  </div>
                  <hr className="receipt-divider" />
                  <div className="row-between"><span>{isAr ? 'الكاشير' : 'Cashier'}:</span><strong>{isAr ? zReportShift.cashier_name_ar : zReportShift.cashier_name_en}</strong></div>
                  <div className="row-between"><span>{isAr ? 'عدد الفواتير' : 'Orders'}:</span><span className="mono">{zReportShift.orders_count}</span></div>
                  <hr className="receipt-divider" />
                  <div className="row-between"><span>{isAr ? 'مبيعات نقدية' : 'Cash Sales'}:</span><span className="mono">{fmtMoney(zReportShift.cash_sales, sym)}</span></div>
                  <div className="row-between"><span>{isAr ? 'مبيعات بطاقة' : 'Card Sales'}:</span><span className="mono">{fmtMoney(zReportShift.card_sales, sym)}</span></div>
                  <div className="row-between"><span>{isAr ? 'تطبيقات التوصيل' : 'Delivery Apps'}:</span><span className="mono">{fmtMoney(zReportShift.delivery_sales, sym)}</span></div>
                  {Number(zReportShift.wallet_sales || 0) > 0 && (
                    <div className="row-between"><span>{isAr ? 'محافظ العملاء' : 'Customer Wallets'}:</span><span className="mono">{fmtMoney(zReportShift.wallet_sales, sym)}</span></div>
                  )}
                  {Number(zReportShift.gift_card_sales || 0) > 0 && (
                    <div className="row-between"><span>{isAr ? 'بطاقات الهدايا' : 'Gift Cards'}:</span><span className="mono">{fmtMoney(zReportShift.gift_card_sales, sym)}</span></div>
                  )}
                  {Number(zReportShift.credit_sales || 0) > 0 && (
                    <div className="row-between"><span>{isAr ? 'مبيعات آجلة' : 'Credit Sales'}:</span><span className="mono">{fmtMoney(zReportShift.credit_sales, sym)}</span></div>
                  )}
                  <div className="row-between"><span>{t.tax}:</span><span className="mono">{fmtMoney(zReportShift.total_vat, sym)}</span></div>
                  <div className="row-between" style={{ fontWeight: 800, marginTop: 6 }}>
                    <span>{isAr ? 'إجمالي المبيعات' : 'Gross Sales'}:</span>
                    <span className="mono">{fmtMoney(zReportShift.total_sales, sym)}</span>
                  </div>
                  <hr className="receipt-divider" />
                  <div className="row-between"><span>{t.openingCash}:</span><span className="mono">{fmtMoney(zReportShift.opening_cash, sym)}</span></div>
                  <div className="row-between"><span>{isAr ? 'مصروفات نقدية' : 'Cash Expenses'}:</span><span className="mono">-{fmtMoney(zReportShift.cash_expenses, sym)}</span></div>
                  <div className="row-between" style={{ fontWeight: 700 }}><span>{t.expectedCash}:</span><span className="mono">{fmtMoney(zReportShift.expected_cash, sym)}</span></div>
                  <div className="row-between" style={{ fontWeight: 700 }}><span>{t.actualCash}:</span><span className="mono">{zReportShift.actual_cash != null ? fmtMoney(zReportShift.actual_cash, sym) : '—'}</span></div>
                  <div
                    id="zreport-variance-row"
                    className="row-between"
                    style={{
                      fontWeight: 800,
                      marginTop: 6,
                      padding: '6px 8px',
                      borderRadius: 6,
                      background: zInfo.bg,
                    }}
                  >
                    <span className={zInfo.textClass}>{zInfo.label}:</span>
                    <span className={`mono ${zInfo.textClass}`}>
                      {zInfo.kind === 'overage'
                        ? `+${fmtMoney(Math.abs(Number(zReportShift.variance || 0)), sym)}`
                        : zInfo.kind === 'shortage'
                          ? `-${fmtMoney(Math.abs(Number(zReportShift.variance || 0)), sym)}`
                          : fmtMoney(0, sym)}
                    </span>
                  </div>
                </div>
              </div>
              <div className="modal-footer no-print" style={{ flexWrap: 'wrap' }}>
                <button className="btn" onClick={() => setZReportShift(null)}>{t.close}</button>
                <a
                  id="shift-whatsapp-btn"
                  className="btn"
                  style={{ color: '#15803d', borderColor: '#86efac' }}
                  target="_blank"
                  rel="noreferrer"
                  href={`https://wa.me/?text=${encodeURIComponent(
                    [
                      `*ملخص وردية ${zReportShift.shift_no} — ${settings?.restaurant_name_ar || 'Mahmoud restaurant'}*`,
                      `إجمالي المبيعات: ${fmtMoney(zReportShift.total_sales, sym)}`,
                      `مبيعات نقدي: ${fmtMoney(zReportShift.cash_sales, sym)} | بطاقة: ${fmtMoney(zReportShift.card_sales, sym)}`,
                      `المتوقع بالصندوق: ${fmtMoney(zReportShift.expected_cash, sym)} | الفعلي: ${fmtMoney(zReportShift.actual_cash ?? 0, sym)}`,
                      `${zInfo.label}: ${fmtMoney(Math.abs(Number(zReportShift.variance || 0)), sym)}`,
                    ].join('\n'),
                  )}`}
                >
                  {isAr ? 'إرسال ملخص الوردية واتساب' : 'Share Z-Report via WhatsApp'}
                </a>
                <button className="btn btn-primary" onClick={() => window.print()}>
                  <Printer size={15} />
                  {t.print}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ADD / EDIT EMPLOYEE MODAL */}
      {showAddUser && (
        <div className="modal-backdrop">
          <div className="modal">
            <div className="modal-header">
              <h3 className="modal-title">
                {editingUserId
                  ? lang === 'ar'
                    ? 'تعديل صلاحية وبيانات الموظف'
                    : 'Edit Employee & Role'
                  : t.addEmployee}
              </h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setShowAddUser(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body form-grid">
              <div className="form-group">
                <label className="form-label">{lang === 'ar' ? 'الاسم بالعربية' : 'Arabic Name'}</label>
                <input className="input" value={newUser.name_ar} onChange={(e) => setNewUser({ ...newUser, name_ar: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">{lang === 'ar' ? 'الاسم بالإنجليزية' : 'English Name'}</label>
                <input className="input" value={newUser.name_en} onChange={(e) => setNewUser({ ...newUser, name_en: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">{lang === 'ar' ? 'الوظيفة والصلاحيات' : 'Role & Permissions'}</label>
                <select
                  className="select"
                  disabled={editingUserId === 1}
                  value={newUser.role}
                  onChange={(e) => setNewUser({ ...newUser, role: e.target.value })}
                >
                  <option value="admin">{t.role_admin}</option>
                  <option value="accountant">{t.role_accountant}</option>
                  <option value="cashier">{t.role_cashier}</option>
                  <option value="chef">{t.role_chef}</option>
                  <option value="waiter">{t.role_waiter}</option>
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">PIN</label>
                <input className="input mono" value={newUser.pin} onChange={(e) => setNewUser({ ...newUser, pin: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">{lang === 'ar' ? 'رقم الجوال' : 'Phone'}</label>
                <input className="input mono" value={newUser.phone} onChange={(e) => setNewUser({ ...newUser, phone: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">{lang === 'ar' ? 'الراتب الشهري' : 'Monthly Salary'}</label>
                <input type="number" className="input mono" value={newUser.monthly_salary} onChange={(e) => setNewUser({ ...newUser, monthly_salary: e.target.value })} />
              </div>
              {editingUserId && editingUserId > 1 && (
                <div className="form-group full">
                  <label className="row-gap" style={{ cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={Boolean(newUser.is_active)}
                      onChange={(e) => setNewUser({ ...newUser, is_active: e.target.checked ? 1 : 0 })}
                    />
                    <strong>{lang === 'ar' ? 'الحساب نشط (يسمح بتسجيل الدخول)' : 'Account Active (Allow PIN Login)'}</strong>
                  </label>
                </div>
              )}
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setShowAddUser(false)}>{t.cancel}</button>
              <button className="btn btn-primary" onClick={handleSaveUser}>{t.save}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
