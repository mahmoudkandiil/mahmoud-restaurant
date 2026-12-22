import { useEffect, useMemo, useState } from 'react';
import {
  Award,
  Building2,
  CheckCircle2,
  CreditCard,
  Edit3,
  FileText,
  MapPin,
  Phone,
  Plus,
  Search,
  Ticket,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { api, exportRowsToCsv, fmtMoney } from '../api';
import { DICT, type Lang } from '../i18n';

interface CustomersProps {
  lang: Lang;
  settings: any;
  currentUser: any;
  onToast: (msg: string, isError?: boolean) => void;
}

export function CustomersView({ lang, settings, currentUser, onToast }: CustomersProps) {
  const t = DICT[lang];
  const isAr = lang === 'ar';
  const sym = isAr ? settings?.currency_symbol_ar : settings?.currency_symbol_en;
  const canDelete = !currentUser?.role || currentUser.role === 'admin' || currentUser.role === 'accountant';

  const [subTab, setSubTab] = useState<'customers' | 'coupons'>('customers');
  const [customers, setCustomers] = useState<any[]>([]);
  const [coupons, setCoupons] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  // Add/Edit Customer Modal
  const [showModal, setShowModal] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<any>(null);
  const [form, setForm] = useState({
    name: '',
    phone: '',
    address: '',
    notes: '',
    company_name: '',
    vat_number: '',
    cr_number: '',
  });
  const [saving, setSaving] = useState(false);

  // Credit Statement & Receipt Voucher Modal
  const [statementData, setStatementData] = useState<any>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<'cash' | 'bank'>('cash');
  const [payNotes, setPayNotes] = useState('');
  const [recordingPay, setRecordingPay] = useState(false);

  // Promo Coupon Form
  const [couponForm, setCouponForm] = useState({
    code: '',
    discount_type: 'percent' as 'percent' | 'fixed',
    discount_value: '10',
    min_order: '0',
    expires_at: '',
  });

  const loadCustomers = async (q = search) => {
    setLoading(true);
    try {
      const params = q.trim() ? `?search=${encodeURIComponent(q.trim())}` : '';
      const [custRes, coupRes] = await Promise.all([
        api(`/api/customers${params}`),
        api('/api/coupons').catch(() => []),
      ]);
      setCustomers(custRes || []);
      setCoupons(coupRes || []);
    } catch (e: any) {
      onToast(e.message, true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      loadCustomers(search);
    }, 180);
    return () => clearTimeout(timer);
  }, [search]);

  const stats = useMemo(() => {
    const totalCount = customers.length;
    const totalCredit = customers.reduce((s, c) => s + Number(c.credit_balance || 0), 0);
    const totalPoints = customers.reduce((s, c) => s + Number(c.loyalty_points || 0), 0);
    const totalSpent = customers.reduce((s, c) => s + Number(c.total_spent || 0), 0);
    return { totalCount, totalCredit, totalPoints, totalSpent };
  }, [customers]);

  const openAddModal = () => {
    setEditingCustomer(null);
    setForm({ name: '', phone: '', address: '', notes: '', company_name: '', vat_number: '', cr_number: '' });
    setShowModal(true);
  };

  const openEditModal = (c: any) => {
    setEditingCustomer(c);
    setForm({
      name: c.name || '',
      phone: c.phone || '',
      address: c.address || '',
      notes: c.notes || '',
      company_name: c.company_name || '',
      vat_number: c.vat_number || '',
      cr_number: c.cr_number || '',
    });
    setShowModal(true);
  };

  const openStatement = async (c: any) => {
    try {
      const data = await api(`/api/customers/${c.id}/statement`);
      setStatementData(data);
      setPayAmount(Number(data?.customer?.credit_balance || 0) > 0 ? String(data.customer.credit_balance) : '');
      setPayMethod('cash');
      setPayNotes('');
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleRecordReceiptVoucher = async () => {
    if (!statementData?.customer) return;
    const amt = Number(payAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      onToast(isAr ? 'أدخل مبلغ السداد أولاً' : 'Enter payment amount', true);
      return;
    }
    setRecordingPay(true);
    try {
      const res = await api(`/api/customers/${statementData.customer.id}/pay-balance`, {
        method: 'POST',
        body: JSON.stringify({
          amount: amt,
          payment_method: payMethod,
          notes: payNotes.trim(),
          user_id: currentUser?.id,
        }),
      });
      onToast(
        isAr
          ? `تم إصدار سند قبض ${res.voucher?.voucher_no} وترحيل القيد المحاسبي بنجاح`
          : `Receipt voucher ${res.voucher?.voucher_no} posted to GL`,
      );
      await openStatement(statementData.customer);
      await loadCustomers(search);
    } catch (e: any) {
      onToast(e.message, true);
    } finally {
      setRecordingPay(false);
    }
  };

  const handleSave = async () => {
    if (!form.name.trim() || !form.phone.trim()) {
      onToast(isAr ? 'يرجى إدخال اسم العميل ورقم الهاتف' : 'Customer name and phone are required', true);
      return;
    }
    setSaving(true);
    try {
      if (editingCustomer) {
        await api(`/api/customers/${editingCustomer.id}`, {
          method: 'PATCH',
          body: JSON.stringify(form),
        });
        onToast(isAr ? 'تم تحديث بيانات العميل بنجاح' : 'Customer updated');
      } else {
        await api('/api/customers', {
          method: 'POST',
          body: JSON.stringify(form),
        });
        onToast(isAr ? 'تم تسجيل العميل في قاعدة البيانات بنجاح' : 'Customer saved to CRM');
      }
      setShowModal(false);
      await loadCustomers(search);
    } catch (e: any) {
      onToast(e.message, true);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (c: any) => {
    try {
      await api(`/api/customers/${c.id}`, { method: 'DELETE' });
      onToast(isAr ? `تم حذف سجل العميل "${c.name}"` : `Customer "${c.name}" removed`);
      await loadCustomers(search);
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleAddCoupon = async () => {
    if (!couponForm.code.trim() || Number(couponForm.discount_value) <= 0) {
      onToast(isAr ? 'أدخل كود الكوبون وقيمة الخصم' : 'Enter coupon code and discount value', true);
      return;
    }
    try {
      await api('/api/coupons', {
        method: 'POST',
        body: JSON.stringify({
          code: couponForm.code.trim().toUpperCase(),
          discount_type: couponForm.discount_type,
          discount_value: Number(couponForm.discount_value),
          min_order: Number(couponForm.min_order || 0),
          expires_at: couponForm.expires_at,
        }),
      });
      setCouponForm({ code: '', discount_type: 'percent', discount_value: '10', min_order: '0', expires_at: '' });
      await loadCustomers(search);
      onToast(isAr ? 'تم إنشاء كوبون الخصم بنجاح' : 'Promo coupon created');
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleToggleCoupon = async (cp: any) => {
    await api(`/api/coupons/${cp.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ is_active: cp.is_active === 0 }),
    });
    await loadCustomers(search);
  };

  const handleDeleteCoupon = async (cp: any) => {
    await api(`/api/coupons/${cp.id}`, { method: 'DELETE' });
    await loadCustomers(search);
  };

  const handleExportCsv = () => {
    exportRowsToCsv(
      'mahmoud-restaurant-customers.csv',
      [
        isAr ? 'الاسم' : 'Name',
        isAr ? 'الهاتف' : 'Phone',
        isAr ? 'الشركة' : 'Company',
        isAr ? 'الرقم الضريبي' : 'VAT',
        isAr ? 'الرصيد الآجل' : 'Credit Balance',
        isAr ? 'نقاط الولاء' : 'Loyalty Points',
        isAr ? 'إجمالي المشتريات' : 'Total Spent',
      ],
      customers.map((c) => [
        c.name,
        c.phone,
        c.company_name || '',
        c.vat_number || '',
        Number(c.credit_balance || 0),
        Number(c.loyalty_points || 0),
        Number(c.total_spent || 0),
      ]),
    );
  };

  return (
    <div className="stack-md" id="customers-crm-screen">
      {/* KPI Strip */}
      <div className="grid-4">
        <div className="kpi-card">
          <div className="kpi-top">
            <span className="kpi-label">{isAr ? 'إجمالي العملاء والشركات' : 'Customers & Companies'}</span>
            <span className="kpi-icon blue">
              <Users size={18} />
            </span>
          </div>
          <div className="kpi-value num">{stats.totalCount}</div>
          <div className="kpi-meta">
            <span>{isAr ? 'تعبئة تلقائية بالكاشير والفواتير B2B' : 'Auto-fills POS & B2B invoices'}</span>
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-top">
            <span className="kpi-label">{isAr ? 'إجمالي الذمم الآجلة (1105)' : 'Total Credit Balance (AR)'}</span>
            <span className="kpi-icon crimson">
              <CreditCard size={18} />
            </span>
          </div>
          <div className="kpi-value num text-crimson">{fmtMoney(stats.totalCredit, sym)}</div>
          <div className="kpi-meta">
            <span>{isAr ? 'مبالغ مستحقة التحصيل بسند قبض' : 'Receivables pending collection'}</span>
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-top">
            <span className="kpi-label">{isAr ? 'إجمالي نقاط الولاء' : 'Active Loyalty Points'}</span>
            <span className="kpi-icon amber">
              <Award size={18} />
            </span>
          </div>
          <div className="kpi-value num">{stats.totalPoints}</div>
          <div className="kpi-meta">
            <span>{isAr ? 'نقاط مكتسبة تلقائياً مع الفواتير' : 'Earned automatically on orders'}</span>
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-top">
            <span className="kpi-label">{isAr ? 'إجمالي إنفاق العملاء' : 'Total Customer Spend'}</span>
            <span className="kpi-icon emerald">
              <UserCheck size={18} />
            </span>
          </div>
          <div className="kpi-value num text-emerald">{fmtMoney(stats.totalSpent, sym)}</div>
          <div className="kpi-meta">
            <span>{isAr ? 'قيمة المبيعات المرتبطة بالعملاء' : 'Cumulative CRM revenue'}</span>
          </div>
        </div>
      </div>

      {/* Sub-tabs: Customers CRM & Credit vs Promo Coupons */}
      <div className="tabs" style={{ marginBottom: 0 }}>
        <button
          id="customers-tab-directory"
          className={`tab-btn ${subTab === 'customers' ? 'active' : ''}`}
          onClick={() => setSubTab('customers')}
        >
          <Users size={15} />
          {isAr ? 'العملاء والآجل ونقاط الولاء' : 'Customers, Credit & Loyalty'} ({customers.length})
        </button>
        <button
          id="customers-tab-coupons"
          className={`tab-btn ${subTab === 'coupons' ? 'active' : ''}`}
          onClick={() => setSubTab('coupons')}
        >
          <Ticket size={15} />
          {isAr ? 'كوبونات وعروض الخصم' : 'Promo Coupons'} ({coupons.length})
        </button>
      </div>

      {subTab === 'customers' && (
        <div className="card stack-md">
          <div className="row-between">
            <div style={{ position: 'relative', flex: '1 1 280px', maxWidth: 420 }}>
              <Search
                size={15}
                style={{
                  position: 'absolute',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  insetInlineStart: 11,
                  color: 'var(--text-muted)',
                }}
              />
              <input
                id="customers-search-input"
                className="input"
                style={{ paddingInlineStart: 34 }}
                placeholder={isAr ? 'بحث باسم العميل، الشركة، أو رقم الجوال...' : 'Search by name, company, or phone...'}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            <div className="row-gap">
              <button className="btn" onClick={handleExportCsv}>
                {t.exportCsv}
              </button>
              <button id="add-customer-btn" className="btn btn-primary" onClick={openAddModal}>
                <Plus size={15} />
                {isAr ? 'إضافة عميل / شركة' : 'Add Customer'}
              </button>
            </div>
          </div>

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{isAr ? 'العميل / الشركة' : 'Customer / Company'}</th>
                  <th>{isAr ? 'الهاتف' : 'Phone'}</th>
                  <th>{isAr ? 'العنوان' : 'Address'}</th>
                  <th>{isAr ? 'الرصيد الآجل' : 'Credit Due'}</th>
                  <th>{isAr ? 'نقاط الولاء' : 'Points'}</th>
                  <th>{isAr ? 'المشتريات' : 'Spent'}</th>
                  <th>{t.actions}</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={7} style={{ textAlign: 'center', padding: 28 }} className="text-muted">
                      {isAr ? 'جاري تحميل سجل العملاء...' : 'Loading customers...'}
                    </td>
                  </tr>
                ) : !customers.length ? (
                  <tr>
                    <td colSpan={7} style={{ textAlign: 'center', padding: 32 }} className="text-muted">
                      {isAr ? 'لا يوجد عملاء مطابقون.' : 'No customers found.'}
                    </td>
                  </tr>
                ) : (
                  customers.map((c) => {
                    const creditDue = Number(c.credit_balance || 0);
                    return (
                      <tr key={c.id}>
                        <td>
                          <strong>{c.name}</strong>
                          {c.company_name && (
                            <div className="text-muted" style={{ fontSize: 11.5 }}>
                              <Building2 size={11} style={{ marginInlineEnd: 3 }} />
                              {c.company_name} {c.vat_number ? `• VAT: ${c.vat_number}` : ''}
                            </div>
                          )}
                        </td>
                        <td className="mono" style={{ fontWeight: 700 }}>
                          <Phone size={12} style={{ marginInlineEnd: 4, opacity: 0.6 }} />
                          {c.phone}
                        </td>
                        <td>
                          {c.address ? (
                            <span>
                              <MapPin size={12} style={{ marginInlineEnd: 4, color: 'var(--accent)' }} />
                              {c.address}
                            </span>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                        <td className="num">
                          <span className={`badge ${creditDue > 0 ? 'badge-crimson' : 'badge-emerald'} num`}>
                            {fmtMoney(creditDue, sym)}
                          </span>
                        </td>
                        <td className="num">
                          <span className="badge badge-amber num">★ {c.loyalty_points || 0}</span>
                        </td>
                        <td className="num" style={{ fontWeight: 800 }}>
                          {fmtMoney(c.total_spent, sym)}
                        </td>
                        <td>
                          <div className="row-gap" style={{ gap: 5 }}>
                            <button
                              id={`cust-statement-${c.id}`}
                              className="btn btn-emerald btn-sm"
                              onClick={() => openStatement(c)}
                            >
                              <FileText size={13} />
                              {isAr ? 'كشف حساب / سداد' : 'Statement / Pay'}
                            </button>
                            <button id={`edit-customer-${c.id}`} className="btn btn-sm" onClick={() => openEditModal(c)}>
                              <Edit3 size={13} />
                            </button>
                            {canDelete && (
                              <button id={`delete-customer-${c.id}`} className="btn btn-danger btn-sm" onClick={() => handleDelete(c)}>
                                <Trash2 size={13} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* PROMO COUPONS TAB */}
      {subTab === 'coupons' && (
        <div className="card stack-md" id="coupons-panel">
          <div className="card-header">
            <div>
              <h2 className="card-title">{isAr ? 'إدارة كوبونات وعروض الخصم' : 'Promo Coupons & Discount Codes'}</h2>
              <p className="card-subtitle">
                {isAr ? 'أنشئ أكواد خصم (نسبة أو مبلغ ثابت) يستخدمها الكاشير مباشرة في نقطة البيع.' : 'Create promo codes applied directly at POS checkout.'}
              </p>
            </div>
          </div>

          <div className="row-gap" style={{ flexWrap: 'wrap', alignItems: 'flex-end', gap: 10 }}>
            <div className="form-group" style={{ flex: '1 1 140px' }}>
              <label className="form-label">{isAr ? 'كود الكوبون *' : 'Coupon Code *'}</label>
              <input
                id="coupon-code-input"
                className="input mono"
                placeholder="RAMADAN15"
                value={couponForm.code}
                onChange={(e) => setCouponForm({ ...couponForm, code: e.target.value.toUpperCase() })}
              />
            </div>
            <div className="form-group" style={{ width: 130 }}>
              <label className="form-label">{isAr ? 'نوع الخصم' : 'Type'}</label>
              <select
                className="select"
                value={couponForm.discount_type}
                onChange={(e) => setCouponForm({ ...couponForm, discount_type: e.target.value as 'percent' | 'fixed' })}
              >
                <option value="percent">{isAr ? 'نسبة %' : 'Percent %'}</option>
                <option value="fixed">{isAr ? `مبلغ ثابت (${sym})` : `Fixed (${sym})`}</option>
              </select>
            </div>
            <div className="form-group" style={{ width: 110 }}>
              <label className="form-label">{isAr ? 'القيمة *' : 'Value *'}</label>
              <input
                id="coupon-value-input"
                type="number"
                className="input mono"
                value={couponForm.discount_value}
                onChange={(e) => setCouponForm({ ...couponForm, discount_value: e.target.value })}
              />
            </div>
            <div className="form-group" style={{ width: 120 }}>
              <label className="form-label">{isAr ? 'الحد الأدنى للطلب' : 'Min Order'}</label>
              <input
                type="number"
                className="input mono"
                value={couponForm.min_order}
                onChange={(e) => setCouponForm({ ...couponForm, min_order: e.target.value })}
              />
            </div>
            <div className="form-group" style={{ width: 150 }}>
              <label className="form-label">{isAr ? 'تاريخ الانتهاء' : 'Expires'}</label>
              <input
                type="date"
                className="input mono"
                value={couponForm.expires_at}
                onChange={(e) => setCouponForm({ ...couponForm, expires_at: e.target.value })}
              />
            </div>
            <button id="coupon-add-btn" className="btn btn-primary" onClick={handleAddCoupon}>
              <Plus size={15} />
              {isAr ? 'إضافة كوبون' : 'Create Coupon'}
            </button>
          </div>

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{isAr ? 'الكود' : 'Code'}</th>
                  <th>{isAr ? 'الخصم' : 'Discount'}</th>
                  <th>{isAr ? 'الحد الأدنى' : 'Min Order'}</th>
                  <th>{isAr ? 'الانتهاء' : 'Expires'}</th>
                  <th>{isAr ? 'مرات الاستخدام' : 'Used'}</th>
                  <th>{t.status}</th>
                  <th>{t.actions}</th>
                </tr>
              </thead>
              <tbody>
                {!coupons.length ? (
                  <tr>
                    <td colSpan={7} style={{ textAlign: 'center', padding: 24 }} className="text-muted">
                      {isAr ? 'لا توجد كوبونات بعد — أنشئ أول كوبون من الأعلى.' : 'No promo coupons yet.'}
                    </td>
                  </tr>
                ) : (
                  coupons.map((cp) => (
                    <tr key={cp.id}>
                      <td className="mono" style={{ fontWeight: 800 }}>{cp.code}</td>
                      <td className="num" style={{ fontWeight: 700 }}>
                        {cp.discount_type === 'percent' ? `${cp.discount_value}%` : fmtMoney(cp.discount_value, sym)}
                      </td>
                      <td className="num">{fmtMoney(cp.min_order, sym)}</td>
                      <td className="mono">{cp.expires_at || (isAr ? 'مفتوح' : 'Never')}</td>
                      <td className="mono">{cp.usage_count || 0}</td>
                      <td>
                        <span className={`badge ${cp.is_active ? 'badge-emerald' : 'badge-neutral'}`}>
                          {cp.is_active ? (isAr ? 'فعّال' : 'Active') : (isAr ? 'متوقف' : 'Inactive')}
                        </span>
                      </td>
                      <td>
                        <div className="row-gap" style={{ gap: 6 }}>
                          <button className="btn btn-sm" onClick={() => handleToggleCoupon(cp)}>
                            {cp.is_active ? (isAr ? 'إيقاف' : 'Disable') : (isAr ? 'تفعيل' : 'Enable')}
                          </button>
                          <button className="btn btn-danger btn-sm" onClick={() => handleDeleteCoupon(cp)}>
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* CUSTOMER STATEMENT & RECEIPT VOUCHER MODAL */}
      {statementData && (
        <div className="modal-backdrop">
          <div className="modal modal-lg" id="customer-statement-modal">
            <div className="modal-header">
              <h3 className="modal-title">
                {isAr ? 'كشف حساب العميل وسندات القبض' : 'Customer Statement & Receipt Vouchers'} —{' '}
                {statementData.customer?.name}
              </h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setStatementData(null)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body stack-md">
              <div className="grid-3">
                <div className="kpi-card">
                  <span className="kpi-label">{isAr ? 'الرصيد الآجل المستحق' : 'Credit Balance Due'}</span>
                  <div className="kpi-value num text-crimson">
                    {fmtMoney(statementData.customer?.credit_balance || 0, sym)}
                  </div>
                </div>
                <div className="kpi-card">
                  <span className="kpi-label">{isAr ? 'نقاط الولاء' : 'Loyalty Points'}</span>
                  <div className="kpi-value num text-amber">★ {statementData.customer?.loyalty_points || 0}</div>
                </div>
                <div className="kpi-card">
                  <span className="kpi-label">{isAr ? 'إجمالي المشتريات' : 'Total Spent'}</span>
                  <div className="kpi-value num text-emerald">
                    {fmtMoney(statementData.customer?.total_spent || 0, sym)}
                  </div>
                </div>
              </div>

              {/* Record Receipt Voucher (سند قبض) */}
              <div
                style={{
                  padding: 12,
                  borderRadius: 10,
                  background: 'var(--bg-subtle)',
                  border: '1px solid var(--emerald)',
                }}
                className="stack-sm"
              >
                <strong className="text-emerald" style={{ fontSize: 13.5 }}>
                  {isAr ? 'تسجيل سند قبض (سداد من العميل الآجل)' : 'Record Receipt Voucher (Collect Credit Balance)'}
                </strong>
                <div className="row-gap" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <input
                    id="cust-pay-amount-input"
                    type="number"
                    step="0.5"
                    className="input mono"
                    style={{ width: 140 }}
                    placeholder={isAr ? `المبلغ (${sym})` : 'Amount'}
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                  />
                  <select
                    className="select"
                    style={{ width: 140 }}
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value as 'cash' | 'bank')}
                  >
                    <option value="cash">{isAr ? 'نقدي (1101)' : 'Cash (1101)'}</option>
                    <option value="bank">{isAr ? 'تحويل بنكي (1102)' : 'Bank Transfer (1102)'}</option>
                  </select>
                  <input
                    className="input"
                    style={{ flex: 1, minWidth: 160 }}
                    placeholder={isAr ? 'ملاحظات السند...' : 'Voucher notes...'}
                    value={payNotes}
                    onChange={(e) => setPayNotes(e.target.value)}
                  />
                  <button
                    id="cust-pay-confirm-btn"
                    className="btn btn-emerald"
                    disabled={recordingPay}
                    onClick={handleRecordReceiptVoucher}
                  >
                    <CheckCircle2 size={15} />
                    {isAr ? 'تسجيل سند القبض' : 'Post Receipt'}
                  </button>
                </div>
              </div>

              <div className="grid-2" style={{ gap: 12 }}>
                <div>
                  <h4 style={{ margin: '0 0 8px' }}>{isAr ? 'فواتير العميل' : 'Customer Invoices'}</h4>
                  <div className="table-wrap" style={{ maxHeight: 220, overflowY: 'auto' }}>
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>{isAr ? 'الفاتورة' : 'Invoice'}</th>
                          <th>{isAr ? 'النوع' : 'Type'}</th>
                          <th style={{ textAlign: 'end' }}>{isAr ? 'المبلغ' : 'Amount'}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(statementData.orders || []).map((o: any) => (
                          <tr key={o.id}>
                            <td className="mono">{o.order_no}</td>
                            <td>
                              {o.is_credit_sale ? (
                                <span className="badge badge-crimson">{isAr ? 'آجل' : 'Credit'}</span>
                              ) : (
                                <span className="badge badge-emerald">{isAr ? 'مدفوع' : 'Paid'}</span>
                              )}
                            </td>
                            <td className="num" style={{ textAlign: 'end' }}>{fmtMoney(o.total_amount, sym)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
                <div>
                  <h4 style={{ margin: '0 0 8px' }}>{isAr ? 'سندات القبض المسجلة' : 'Receipt Vouchers'}</h4>
                  <div className="table-wrap" style={{ maxHeight: 220, overflowY: 'auto' }}>
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>{isAr ? 'السند' : 'Voucher'}</th>
                          <th>{isAr ? 'الطريقة' : 'Method'}</th>
                          <th style={{ textAlign: 'end' }}>{isAr ? 'المبلغ' : 'Amount'}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(statementData.payments || []).map((p: any) => (
                          <tr key={p.id}>
                            <td className="mono">{p.voucher_no}</td>
                            <td>{p.payment_method === 'bank' ? (isAr ? 'بنك' : 'Bank') : (isAr ? 'نقدي' : 'Cash')}</td>
                            <td className="num text-emerald" style={{ textAlign: 'end', fontWeight: 700 }}>
                              {fmtMoney(p.amount, sym)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ADD / EDIT CUSTOMER / COMPANY MODAL */}
      {showModal && (
        <div className="modal-backdrop">
          <div className="modal" id="customer-modal">
            <div className="modal-header">
              <h3 className="modal-title">
                {editingCustomer
                  ? isAr ? 'تعديل بيانات العميل / الشركة' : 'Edit Customer / Company'
                  : isAr ? 'إضافة عميل أو شركة جديدة' : 'Add New Customer / Company'}
              </h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setShowModal(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body form-grid">
              <div className="form-group">
                <label className="form-label">{isAr ? 'اسم العميل *' : 'Customer Name *'}</label>
                <input
                  id="customer-form-name"
                  className="input"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label">{isAr ? 'رقم الجوال *' : 'Phone Number *'}</label>
                <input
                  id="customer-form-phone"
                  className="input mono"
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label">{isAr ? 'اسم الشركة (للفواتير الضريبية B2B)' : 'Company Name (B2B)'}</label>
                <input
                  className="input"
                  value={form.company_name}
                  onChange={(e) => setForm({ ...form, company_name: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label">{isAr ? 'الرقم الضريبي للشركة' : 'Company VAT Number'}</label>
                <input
                  className="input mono"
                  value={form.vat_number}
                  onChange={(e) => setForm({ ...form, vat_number: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label">{isAr ? 'السجل التجاري' : 'CR Number'}</label>
                <input
                  className="input mono"
                  value={form.cr_number}
                  onChange={(e) => setForm({ ...form, cr_number: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label">{isAr ? 'العنوان' : 'Address'}</label>
                <input
                  id="customer-form-address"
                  className="input"
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                />
              </div>
              <div className="form-group full">
                <label className="form-label">{isAr ? 'ملاحظات' : 'Notes'}</label>
                <input
                  id="customer-form-notes"
                  className="input"
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                />
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setShowModal(false)}>
                {t.cancel}
              </button>
              <button id="customer-form-save" className="btn btn-primary" disabled={saving} onClick={handleSave}>
                <CheckCircle2 size={15} />
                {t.save}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
