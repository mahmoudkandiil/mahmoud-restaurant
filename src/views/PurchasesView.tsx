import { useEffect, useState } from 'react';
import { Banknote, Briefcase, Plus, Receipt, Truck, Wallet, X } from 'lucide-react';
import { api, fmtMoney } from '../api';
import { DICT, pickName, type Lang } from '../i18n';

interface PurchasesProps {
  lang: Lang;
  settings: any;
  onToast: (msg: string, isError?: boolean) => void;
  onDataChanged: () => void;
}

export function PurchasesView({ lang, settings, onToast, onDataChanged }: PurchasesProps) {
  const t = DICT[lang];
  const sym = lang === 'ar' ? settings?.currency_symbol_ar : settings?.currency_symbol_en;

  const [tab, setTab] = useState<'purchases' | 'suppliers' | 'expenses' | 'custodies'>('purchases');
  const [purchases, setPurchases] = useState<any[]>([]);
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [expenses, setExpenses] = useState<any[]>([]);
  const [custodies, setCustodies] = useState<any[]>([]);
  const [inventory, setInventory] = useState<any[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [expenseAccounts, setExpenseAccounts] = useState<any[]>([]);

  // Modals
  const [showNewPurchase, setShowNewPurchase] = useState(false);
  const [purForm, setPurForm] = useState({
    supplier_id: '',
    payment_status: 'credit',
    apply_vat: true,
    notes: '',
    items: [{ inventory_item_id: '', quantity: '10', unit_cost: '20' }],
  });

  const [showAddSupplier, setShowAddSupplier] = useState(false);
  const [supForm, setSupForm] = useState({ name_ar: '', name_en: '', vat_number: '', phone: '', email: '' });

  const [paySupModal, setPaySupModal] = useState<any>(null);
  const [paySupAmount, setPaySupAmount] = useState('');
  const [paySupSource, setPaySupSource] = useState<'cash' | 'bank'>('bank');

  const [showNewExpense, setShowNewExpense] = useState(false);
  const [expForm, setExpForm] = useState({
    category_account_code: '5204',
    description_ar: '',
    amount: '',
    apply_vat: true,
    payment_source: 'cash',
  });

  const [showNewCustody, setShowNewCustody] = useState(false);
  const [cusForm, setCusForm] = useState({ employee_id: '', amount: '500', issued_from: 'cash', purpose: '' });

  const [settleCusModal, setSettleCusModal] = useState<any>(null);
  const [settleSpent, setSettleSpent] = useState('0');
  const [settleExpAcct, setSettleExpAcct] = useState('5204');

  const load = async () => {
    const [p, s, e, c, inv, us, accts] = await Promise.all([
      api('/api/purchases'),
      api('/api/suppliers'),
      api('/api/expenses'),
      api('/api/custodies'),
      api('/api/inventory'),
      api('/api/users'),
      api('/api/accounting/accounts'),
    ]);
    setPurchases(p || []);
    setSuppliers(s || []);
    setExpenses(e || []);
    setCustodies(c || []);
    setInventory(inv || []);
    setUsers(us || []);
    setExpenseAccounts((accts || []).filter((a: any) => a.type === 'expense' && a.code.startsWith('52')));
  };

  useEffect(() => {
    load();
  }, []);

  const handleCreatePurchase = async () => {
    try {
      await api('/api/purchases', {
        method: 'POST',
        body: JSON.stringify({
          supplier_id: Number(purForm.supplier_id),
          payment_status: purForm.payment_status,
          apply_vat: purForm.apply_vat,
          notes: purForm.notes,
          items: purForm.items.map((i) => ({
            inventory_item_id: Number(i.inventory_item_id),
            quantity: Number(i.quantity),
            unit_cost: Number(i.unit_cost),
          })),
        }),
      });
      setShowNewPurchase(false);
      await load();
      onDataChanged();
      onToast(lang === 'ar' ? 'تم تسجيل فاتورة المشتريات وتحديث المخزون والقيود' : 'Purchase invoice recorded & posted to Inventory/GL');
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleAddSupplier = async () => {
    try {
      await api('/api/suppliers', { method: 'POST', body: JSON.stringify(supForm) });
      setShowAddSupplier(false);
      setSupForm({ name_ar: '', name_en: '', vat_number: '', phone: '', email: '' });
      await load();
      onToast(lang === 'ar' ? 'تمت إضافة المورد بنجاح' : 'Supplier added');
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handlePaySupplier = async () => {
    if (!paySupModal) return;
    try {
      await api(`/api/suppliers/${paySupModal.id}/pay`, {
        method: 'POST',
        body: JSON.stringify({ amount: Number(paySupAmount), payment_source: paySupSource }),
      });
      setPaySupModal(null);
      await load();
      onDataChanged();
      onToast(lang === 'ar' ? 'تم سداد المورد وترحيل سند الصرف' : 'Supplier payment posted');
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleCreateExpense = async () => {
    try {
      await api('/api/expenses', {
        method: 'POST',
        body: JSON.stringify({
          ...expForm,
          description_en: expForm.description_ar,
          amount: Number(expForm.amount),
        }),
      });
      setShowNewExpense(false);
      setExpForm({ category_account_code: '5204', description_ar: '', amount: '', apply_vat: true, payment_source: 'cash' });
      await load();
      onDataChanged();
      onToast(lang === 'ar' ? 'تم تسجيل المصروف وترحيله محاسبياً' : 'Expense recorded and posted to GL');
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleIssueCustody = async () => {
    try {
      await api('/api/custodies', {
        method: 'POST',
        body: JSON.stringify({
          ...cusForm,
          employee_id: Number(cusForm.employee_id),
          amount: Number(cusForm.amount),
        }),
      });
      setShowNewCustody(false);
      await load();
      onDataChanged();
      onToast(lang === 'ar' ? 'تم صرف العهدة النقدية للموظف' : 'Petty cash custody issued');
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleSettleCustody = async () => {
    if (!settleCusModal) return;
    try {
      await api(`/api/custodies/${settleCusModal.id}/settle`, {
        method: 'POST',
        body: JSON.stringify({ spent_amount: Number(settleSpent), expense_account_code: settleExpAcct }),
      });
      setSettleCusModal(null);
      await load();
      onDataChanged();
      onToast(lang === 'ar' ? 'تمت تسوية وإقفال العهدة بنجاح' : 'Custody settled and closed');
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  return (
    <div className="stack-md">
      <div className="row-between">
        <div className="tabs" style={{ marginBottom: 0, borderBottom: 'none' }}>
          <button className={`tab-btn ${tab === 'purchases' ? 'active' : ''}`} onClick={() => setTab('purchases')}>
            <Receipt size={15} />
            {t.purchaseInvoices}
          </button>
          <button className={`tab-btn ${tab === 'suppliers' ? 'active' : ''}`} onClick={() => setTab('suppliers')}>
            <Truck size={15} />
            {t.suppliers}
          </button>
          <button className={`tab-btn ${tab === 'expenses' ? 'active' : ''}`} onClick={() => setTab('expenses')}>
            <Banknote size={15} />
            {t.operatingExpenses}
          </button>
          <button className={`tab-btn ${tab === 'custodies' ? 'active' : ''}`} onClick={() => setTab('custodies')}>
            <Briefcase size={15} />
            {t.staffCustodies}
          </button>
        </div>

        <div className="row-gap">
          <button
            className="btn btn-sm"
            onClick={() => setShowNewExpense(true)}
          >
            <Plus size={14} />
            {t.newExpense}
          </button>
          <button
            className="btn btn-primary btn-sm"
            onClick={() => {
              setPurForm({
                supplier_id: String(suppliers[0]?.id || ''),
                payment_status: 'credit',
                apply_vat: true,
                notes: '',
                items: [{ inventory_item_id: String(inventory[0]?.id || ''), quantity: '10', unit_cost: String(inventory[0]?.avg_cost || 20) }],
              });
              setShowNewPurchase(true);
            }}
          >
            <Plus size={14} />
            {t.newPurchase}
          </button>
        </div>
      </div>

      {/* PURCHASES */}
      {tab === 'purchases' && (
        <div className="card">
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t.invoiceNo}</th>
                  <th>{t.date}</th>
                  <th>{lang === 'ar' ? 'المورد' : 'Supplier'}</th>
                  <th>{t.subtotal}</th>
                  <th>{t.tax}</th>
                  <th>{t.total}</th>
                  <th>{lang === 'ar' ? 'المدفوع' : 'Paid'}</th>
                  <th>{t.status}</th>
                </tr>
              </thead>
              <tbody>
                {purchases.map((p) => {
                  const due = Number(p.total_amount) - Number(p.paid_amount);
                  return (
                    <tr key={p.id}>
                      <td className="mono" style={{ fontWeight: 700 }}>{p.invoice_no}</td>
                      <td className="mono">{p.invoice_date}</td>
                      <td><strong>{lang === 'ar' ? p.supplier_name_ar : p.supplier_name_en}</strong></td>
                      <td className="num">{fmtMoney(p.subtotal)}</td>
                      <td className="num">{fmtMoney(p.tax_amount)}</td>
                      <td className="num" style={{ fontWeight: 800 }}>{fmtMoney(p.total_amount, sym)}</td>
                      <td className="num text-emerald">{fmtMoney(p.paid_amount)}</td>
                      <td>
                        <span className={`badge ${due <= 0.01 ? 'badge-emerald' : 'badge-amber'}`}>
                          {due <= 0.01
                            ? lang === 'ar' ? 'مسددة' : 'Settled'
                            : `${lang === 'ar' ? 'متبقي' : 'Due'} ${fmtMoney(due)}`}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUPPLIERS */}
      {tab === 'suppliers' && (
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">{t.suppliers}</h2>
            <button className="btn btn-primary btn-sm" onClick={() => setShowAddSupplier(true)}>
              <Plus size={14} />
              {t.addSupplier}
            </button>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{lang === 'ar' ? 'المورد' : 'Supplier'}</th>
                  <th>{t.vatNo}</th>
                  <th>{lang === 'ar' ? 'الهاتف' : 'Phone'}</th>
                  <th>{lang === 'ar' ? 'إجمالي المشتريات' : 'Total Purchased'}</th>
                  <th>{lang === 'ar' ? 'الرصيد المستحق' : 'Balance Due'}</th>
                  <th>{t.actions}</th>
                </tr>
              </thead>
              <tbody>
                {suppliers.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <strong>{pickName(s, lang)}</strong>
                      <div className="text-muted" style={{ fontSize: 11.5 }}>{s.notes}</div>
                    </td>
                    <td className="mono">{s.vat_number}</td>
                    <td className="mono">{s.phone}</td>
                    <td className="num">{fmtMoney(s.total_purchased, sym)}</td>
                    <td className={`num ${Number(s.balance_due) > 0 ? 'text-amber' : 'text-emerald'}`} style={{ fontWeight: 800 }}>
                      {fmtMoney(s.balance_due, sym)}
                    </td>
                    <td>
                      {Number(s.balance_due) > 0 && (
                        <button
                          className="btn btn-emerald btn-sm"
                          onClick={() => {
                            setPaySupModal(s);
                            setPaySupAmount(String(s.balance_due));
                          }}
                        >
                          <Wallet size={13} />
                          {t.paySupplier}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* OPERATING EXPENSES */}
      {tab === 'expenses' && (
        <div className="card">
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>{t.date}</th>
                  <th>{lang === 'ar' ? 'حساب المصروف' : 'Expense Account'}</th>
                  <th>{lang === 'ar' ? 'البيان' : 'Description'}</th>
                  <th>{lang === 'ar' ? 'المبلغ' : 'Net'}</th>
                  <th>{t.tax}</th>
                  <th>{t.total}</th>
                  <th>{lang === 'ar' ? 'مصدر السداد' : 'Paid From'}</th>
                </tr>
              </thead>
              <tbody>
                {expenses.map((e) => (
                  <tr key={e.id}>
                    <td className="mono" style={{ fontWeight: 700 }}>{e.expense_no}</td>
                    <td className="mono">{e.expense_date}</td>
                    <td>{lang === 'ar' ? e.category_name_ar : e.category_name_en}</td>
                    <td>{lang === 'ar' ? e.description_ar : e.description_en}</td>
                    <td className="num">{fmtMoney(e.amount)}</td>
                    <td className="num">{fmtMoney(e.tax_amount)}</td>
                    <td className="num" style={{ fontWeight: 800 }}>{fmtMoney(e.total_amount, sym)}</td>
                    <td><span className="badge badge-neutral">{e.payment_source}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* STAFF CUSTODIES */}
      {tab === 'custodies' && (
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">{t.staffCustodies}</h2>
            <button
              className="btn btn-primary btn-sm"
              onClick={() => {
                setCusForm({ employee_id: String(users[0]?.id || ''), amount: '500', issued_from: 'cash', purpose: '' });
                setShowNewCustody(true);
              }}
            >
              <Plus size={14} />
              {t.issueCustody}
            </button>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>{lang === 'ar' ? 'الموظف' : 'Employee'}</th>
                  <th>{lang === 'ar' ? 'الغرض' : 'Purpose'}</th>
                  <th>{lang === 'ar' ? 'قيمة العهدة' : 'Amount'}</th>
                  <th>{t.status}</th>
                  <th>{t.actions}</th>
                </tr>
              </thead>
              <tbody>
                {custodies.map((c) => (
                  <tr key={c.id}>
                    <td className="mono" style={{ fontWeight: 700 }}>{c.custody_no}</td>
                    <td><strong>{lang === 'ar' ? c.employee_name_ar : c.employee_name_en}</strong></td>
                    <td>{c.purpose}</td>
                    <td className="num" style={{ fontWeight: 800 }}>{fmtMoney(c.amount, sym)}</td>
                    <td>
                      <span className={`badge ${c.status === 'open' ? 'badge-amber' : 'badge-emerald'}`}>
                        {c.status === 'open' ? t.open : (lang === 'ar' ? 'مسوّاة' : 'Settled')}
                      </span>
                    </td>
                    <td>
                      {c.status === 'open' && (
                        <button
                          className="btn btn-emerald btn-sm"
                          onClick={() => {
                            setSettleCusModal(c);
                            setSettleSpent(String(c.amount));
                          }}
                        >
                          {t.settleCustody}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* NEW PURCHASE MODAL */}
      {showNewPurchase && (
        <div className="modal-backdrop">
          <div className="modal modal-lg">
            <div className="modal-header">
              <h3 className="modal-title">{t.newPurchase}</h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setShowNewPurchase(false)}><X size={16} /></button>
            </div>
            <div className="modal-body stack-md">
              <div className="form-grid">
                <div className="form-group">
                  <label className="form-label">{lang === 'ar' ? 'المورد' : 'Supplier'}</label>
                  <select className="select" value={purForm.supplier_id} onChange={(e) => setPurForm({ ...purForm, supplier_id: e.target.value })}>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>{pickName(s, lang)}</option>
                    ))}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">{t.paymentMethod}</label>
                  <select className="select" value={purForm.payment_status} onChange={(e) => setPurForm({ ...purForm, payment_status: e.target.value })}>
                    <option value="credit">{t.credit_inv}</option>
                    <option value="paid_cash">{t.paid_cash}</option>
                    <option value="paid_bank">{t.paid_bank}</option>
                  </select>
                </div>
              </div>

              {purForm.items.map((it, idx) => (
                <div className="row-gap" key={idx}>
                  <select
                    className="select"
                    style={{ flex: 2 }}
                    value={it.inventory_item_id}
                    onChange={(e) => {
                      const next = [...purForm.items];
                      next[idx] = { ...next[idx], inventory_item_id: e.target.value };
                      setPurForm({ ...purForm, items: next });
                    }}
                  >
                    {inventory.map((inv) => (
                      <option key={inv.id} value={inv.id}>{pickName(inv, lang)} ({inv.unit})</option>
                    ))}
                  </select>
                  <input
                    type="number"
                    className="input mono"
                    style={{ flex: 1 }}
                    placeholder={t.quantity}
                    value={it.quantity}
                    onChange={(e) => {
                      const next = [...purForm.items];
                      next[idx] = { ...next[idx], quantity: e.target.value };
                      setPurForm({ ...purForm, items: next });
                    }}
                  />
                  <input
                    type="number"
                    className="input mono"
                    style={{ flex: 1 }}
                    placeholder={t.cost}
                    value={it.unit_cost}
                    onChange={(e) => {
                      const next = [...purForm.items];
                      next[idx] = { ...next[idx], unit_cost: e.target.value };
                      setPurForm({ ...purForm, items: next });
                    }}
                  />
                </div>
              ))}
              <button
                className="btn btn-sm"
                onClick={() =>
                  setPurForm({
                    ...purForm,
                    items: [...purForm.items, { inventory_item_id: String(inventory[0]?.id || ''), quantity: '5', unit_cost: '15' }],
                  })
                }
              >
                <Plus size={14} />
                {lang === 'ar' ? 'إضافة صنف' : 'Add Line'}
              </button>

              <label className="row-gap" style={{ cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={purForm.apply_vat}
                  onChange={(e) => setPurForm({ ...purForm, apply_vat: e.target.checked })}
                />
                <span>{lang === 'ar' ? `تطبيق ضريبة المدخلات (${settings?.tax_rate}%)` : `Apply Input VAT (${settings?.tax_rate}%)`}</span>
              </label>
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setShowNewPurchase(false)}>{t.cancel}</button>
              <button className="btn btn-primary" onClick={handleCreatePurchase}>{t.save}</button>
            </div>
          </div>
        </div>
      )}

      {/* ADD SUPPLIER MODAL */}
      {showAddSupplier && (
        <div className="modal-backdrop">
          <div className="modal">
            <div className="modal-header">
              <h3 className="modal-title">{t.addSupplier}</h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setShowAddSupplier(false)}><X size={16} /></button>
            </div>
            <div className="modal-body form-grid">
              <div className="form-group">
                <label className="form-label">{lang === 'ar' ? 'اسم المورد بالعربية' : 'Arabic Name'}</label>
                <input className="input" value={supForm.name_ar} onChange={(e) => setSupForm({ ...supForm, name_ar: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">{lang === 'ar' ? 'اسم المورد بالإنجليزية' : 'English Name'}</label>
                <input className="input" value={supForm.name_en} onChange={(e) => setSupForm({ ...supForm, name_en: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">{t.vatNo}</label>
                <input className="input mono" value={supForm.vat_number} onChange={(e) => setSupForm({ ...supForm, vat_number: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">{lang === 'ar' ? 'الهاتف' : 'Phone'}</label>
                <input className="input mono" value={supForm.phone} onChange={(e) => setSupForm({ ...supForm, phone: e.target.value })} />
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setShowAddSupplier(false)}>{t.cancel}</button>
              <button className="btn btn-primary" onClick={handleAddSupplier}>{t.save}</button>
            </div>
          </div>
        </div>
      )}

      {/* PAY SUPPLIER MODAL */}
      {paySupModal && (
        <div className="modal-backdrop">
          <div className="modal modal-sm">
            <div className="modal-header">
              <h3 className="modal-title">{t.paySupplier}: {pickName(paySupModal, lang)}</h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setPaySupModal(null)}><X size={16} /></button>
            </div>
            <div className="modal-body stack-md">
              <div className="form-group">
                <label className="form-label">{lang === 'ar' ? 'المبلغ المدفوع' : 'Payment Amount'}</label>
                <input type="number" className="input mono" value={paySupAmount} onChange={(e) => setPaySupAmount(e.target.value)} />
              </div>
              <div className="form-group">
                <label className="form-label">{lang === 'ar' ? 'مصدر الدفع' : 'Pay From'}</label>
                <select className="select" value={paySupSource} onChange={(e) => setPaySupSource(e.target.value as 'cash' | 'bank')}>
                  <option value="bank">{t.paid_bank}</option>
                  <option value="cash">{t.paid_cash}</option>
                </select>
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setPaySupModal(null)}>{t.cancel}</button>
              <button className="btn btn-emerald" onClick={handlePaySupplier}>{t.paySupplier}</button>
            </div>
          </div>
        </div>
      )}

      {/* NEW EXPENSE MODAL */}
      {showNewExpense && (
        <div className="modal-backdrop">
          <div className="modal">
            <div className="modal-header">
              <h3 className="modal-title">{t.newExpense}</h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setShowNewExpense(false)}><X size={16} /></button>
            </div>
            <div className="modal-body form-grid">
              <div className="form-group">
                <label className="form-label">{lang === 'ar' ? 'بند المصروف' : 'Expense Account'}</label>
                <select className="select" value={expForm.category_account_code} onChange={(e) => setExpForm({ ...expForm, category_account_code: e.target.value })}>
                  {expenseAccounts.map((a) => (
                    <option key={a.code} value={a.code}>{a.code} — {pickName(a, lang)}</option>
                  ))}
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">{lang === 'ar' ? 'المبلغ (قبل الضريبة)' : 'Net Amount'}</label>
                <input type="number" className="input mono" value={expForm.amount} onChange={(e) => setExpForm({ ...expForm, amount: e.target.value })} />
              </div>
              <div className="form-group full">
                <label className="form-label">{lang === 'ar' ? 'البيان' : 'Description'}</label>
                <input className="input" value={expForm.description_ar} onChange={(e) => setExpForm({ ...expForm, description_ar: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">{lang === 'ar' ? 'طريقة الدفع' : 'Payment Source'}</label>
                <select className="select" value={expForm.payment_source} onChange={(e) => setExpForm({ ...expForm, payment_source: e.target.value })}>
                  <option value="cash">{t.cash}</option>
                  <option value="bank">{t.paid_bank}</option>
                  <option value="petty_cash">{t.petty_cash}</option>
                </select>
              </div>
              <div className="form-group" style={{ justifyContent: 'flex-end' }}>
                <label className="row-gap" style={{ cursor: 'pointer' }}>
                  <input type="checkbox" checked={expForm.apply_vat} onChange={(e) => setExpForm({ ...expForm, apply_vat: e.target.checked })} />
                  <span>{lang === 'ar' ? `شامل ضريبة مدخلات (${settings?.tax_rate}%)` : `Add Input VAT (${settings?.tax_rate}%)`}</span>
                </label>
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setShowNewExpense(false)}>{t.cancel}</button>
              <button className="btn btn-primary" onClick={handleCreateExpense}>{t.save}</button>
            </div>
          </div>
        </div>
      )}

      {/* ISSUE CUSTODY MODAL */}
      {showNewCustody && (
        <div className="modal-backdrop">
          <div className="modal modal-sm">
            <div className="modal-header">
              <h3 className="modal-title">{t.issueCustody}</h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setShowNewCustody(false)}><X size={16} /></button>
            </div>
            <div className="modal-body stack-md">
              <div className="form-group">
                <label className="form-label">{lang === 'ar' ? 'الموظف' : 'Employee'}</label>
                <select className="select" value={cusForm.employee_id} onChange={(e) => setCusForm({ ...cusForm, employee_id: e.target.value })}>
                  {users.map((u) => <option key={u.id} value={u.id}>{pickName(u, lang)}</option>)}
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">{lang === 'ar' ? 'المبلغ' : 'Amount'}</label>
                <input type="number" className="input mono" value={cusForm.amount} onChange={(e) => setCusForm({ ...cusForm, amount: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">{lang === 'ar' ? 'الغرض' : 'Purpose'}</label>
                <input className="input" value={cusForm.purpose} onChange={(e) => setCusForm({ ...cusForm, purpose: e.target.value })} />
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setShowNewCustody(false)}>{t.cancel}</button>
              <button className="btn btn-primary" onClick={handleIssueCustody}>{t.save}</button>
            </div>
          </div>
        </div>
      )}

      {/* SETTLE CUSTODY MODAL */}
      {settleCusModal && (
        <div className="modal-backdrop">
          <div className="modal modal-sm">
            <div className="modal-header">
              <h3 className="modal-title">{t.settleCustody} — {settleCusModal.custody_no}</h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setSettleCusModal(null)}><X size={16} /></button>
            </div>
            <div className="modal-body stack-md">
              <div className="row-between">
                <span>{lang === 'ar' ? 'قيمة العهدة:' : 'Custody Amount:'}</span>
                <strong className="num">{fmtMoney(settleCusModal.amount, sym)}</strong>
              </div>
              <div className="form-group">
                <label className="form-label">{lang === 'ar' ? 'المنصرف الفعلي بفواتير' : 'Actual Spent Amount'}</label>
                <input type="number" className="input mono" value={settleSpent} onChange={(e) => setSettleSpent(e.target.value)} />
              </div>
              <div className="form-group">
                <label className="form-label">{lang === 'ar' ? 'حساب المصروف' : 'Expense Account'}</label>
                <select className="select" value={settleExpAcct} onChange={(e) => setSettleExpAcct(e.target.value)}>
                  {expenseAccounts.map((a) => <option key={a.code} value={a.code}>{a.code} — {pickName(a, lang)}</option>)}
                </select>
              </div>
              <div className="row-between" style={{ padding: '8px 12px', background: 'var(--bg-subtle)', borderRadius: 8 }}>
                <span>{lang === 'ar' ? 'المرتجع للصندوق:' : 'Returned to Cash:'}</span>
                <strong className="num">{fmtMoney(Math.max(0, Number(settleCusModal.amount) - Number(settleSpent || 0)), sym)}</strong>
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setSettleCusModal(null)}>{t.cancel}</button>
              <button className="btn btn-emerald" onClick={handleSettleCustody}>{t.settleCustody}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
