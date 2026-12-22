import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, ChefHat, ClipboardCheck, History, Image as ImageIcon, Package, Pencil, Plus, Sparkles, Trash2, Upload, X } from 'lucide-react';
import { api, compressImageFile, fmtMoney } from '../api';
import { SmartPoModal } from '../components/SmartPoModal';
import { IngredientCostAlertsPanel } from '../components/CostAlertsAndFeedbackPanel';
import { DICT, pickName, type Lang } from '../i18n';

interface InventoryProps {
  lang: Lang;
  settings: any;
  onToast: (msg: string, isError?: boolean) => void;
  onDataChanged: () => void;
}

export function InventoryView({ lang, settings, onToast, onDataChanged }: InventoryProps) {
  const t = DICT[lang];
  const isAr = lang === 'ar';
  const sym = isAr ? settings?.currency_symbol_ar : settings?.currency_symbol_en;

  const [tab, setTab] = useState<'stock' | 'recipes' | 'movements'>('stock');
  const [inventory, setInventory] = useState<any[]>([]);
  const [alerts, setAlerts] = useState<{ low_stock: any[]; expired: any[]; expiring_soon: any[] }>({
    low_stock: [],
    expired: [],
    expiring_soon: [],
  });
  const [menu, setMenu] = useState<{ categories: any[]; items: any[] }>({ categories: [], items: [] });
  const [movements, setMovements] = useState<any[]>([]);

  // Modals
  const [showAddIng, setShowAddIng] = useState(false);
  const [ingForm, setIngForm] = useState({
    name_ar: '',
    name_en: '',
    unit: 'kg',
    quantity: '10',
    avg_cost: '20',
    reorder_level: '5',
    expiry_date: '',
  });

  // Physical Stocktake & Smart PO Modals
  const [showStocktake, setShowStocktake] = useState(false);
  const [showSmartPo, setShowSmartPo] = useState(false);
  const [stocktakeMap, setStocktakeMap] = useState<Record<number, string>>({});
  const [submittingStocktake, setSubmittingStocktake] = useState(false);

  const [showWaste, setShowWaste] = useState(false);
  const [wasteForm, setWasteForm] = useState({ inventory_item_id: '', quantity: '1', notes: '' });

  const [showAddDish, setShowAddDish] = useState(false);
  const [editingDishId, setEditingDishId] = useState<number | null>(null);
  const [dishForm, setDishForm] = useState({
    category_id: '1',
    name_ar: '',
    name_en: '',
    price: '35',
    image_url: '',
  });

  const [editingRecipeItem, setEditingRecipeItem] = useState<any>(null);
  const [recipeLines, setRecipeLines] = useState<Array<{ inventory_item_id: number; quantity_required: string }>>([]);

  const load = async () => {
    const [inv, mn, mv, al] = await Promise.all([
      api('/api/inventory'),
      api('/api/menu'),
      api('/api/inventory/movements'),
      api('/api/inventory/alerts').catch(() => ({ low_stock: [], expired: [], expiring_soon: [] })),
    ]);
    setInventory(inv || []);
    setMenu(mn || { categories: [], items: [] });
    setMovements(mv || []);
    setAlerts(al || { low_stock: [], expired: [], expiring_soon: [] });
  };

  useEffect(() => {
    load();
  }, []);

  const totalInventoryValue = inventory.reduce((s, i) => s + Number(i.total_value || 0), 0);

  const openStocktakeModal = () => {
    const map: Record<number, string> = {};
    for (const it of inventory) map[it.id] = String(it.quantity);
    setStocktakeMap(map);
    setShowStocktake(true);
  };

  const handleSubmitStocktake = async () => {
    setSubmittingStocktake(true);
    try {
      const itemsPayload = inventory.map((it) => ({
        inventory_item_id: it.id,
        actual_quantity: Number(stocktakeMap[it.id] ?? it.quantity),
      }));
      const res = await api('/api/inventory/stocktake', {
        method: 'POST',
        body: JSON.stringify({ items: itemsPayload }),
      });
      setShowStocktake(false);
      await load();
      onDataChanged();
      onToast(
        isAr
          ? `تم اعتماد الجرد الفعلي (${res.adjustedCount} أصناف معدلة • صافي الفارق: ${fmtMoney(res.netVariance, sym)})`
          : `Stocktake posted (${res.adjustedCount} items adjusted • Net variance: ${fmtMoney(res.netVariance, sym)})`,
      );
    } catch (e: any) {
      onToast(e.message, true);
    } finally {
      setSubmittingStocktake(false);
    }
  };

  const handleAddIng = async () => {
    try {
      await api('/api/inventory', {
        method: 'POST',
        body: JSON.stringify({
          ...ingForm,
          quantity: Number(ingForm.quantity || 0),
          avg_cost: Number(ingForm.avg_cost || 0),
          reorder_level: Number(ingForm.reorder_level || 5),
        }),
      });
      setShowAddIng(false);
      setIngForm({ name_ar: '', name_en: '', unit: 'kg', quantity: '10', avg_cost: '20', reorder_level: '5', expiry_date: '' });
      await load();
      onDataChanged();
      onToast(isAr ? 'تمت إضافة المادة الخام بنجاح' : 'Ingredient added');
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleRecordWaste = async () => {
    try {
      const r = await api('/api/inventory/waste', {
        method: 'POST',
        body: JSON.stringify({
          inventory_item_id: Number(wasteForm.inventory_item_id),
          quantity: Number(wasteForm.quantity),
          notes: wasteForm.notes,
        }),
      });
      setShowWaste(false);
      setWasteForm({ inventory_item_id: '', quantity: '1', notes: '' });
      await load();
      onDataChanged();
      onToast(
        lang === 'ar'
          ? `تم خصم الهالك وترحيل قيد تكلفة التالف (${fmtMoney(r.wasteCost, sym)})`
          : `Waste deducted & posted to GL (${fmtMoney(r.wasteCost, sym)})`,
      );
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleDishImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressImageFile(file);
      setDishForm((prev) => ({ ...prev, image_url: dataUrl }));
    } catch (err: any) {
      onToast(err.message, true);
    }
  };

  const handleSaveDish = async () => {
    try {
      const payload = {
        ...dishForm,
        name_en: dishForm.name_en.trim() || dishForm.name_ar.trim(),
        category_id: Number(dishForm.category_id),
        price: Number(dishForm.price),
      };
      if (editingDishId) {
        await api(`/api/menu/items/${editingDishId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
      } else {
        await api('/api/menu/items', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      setShowAddDish(false);
      setEditingDishId(null);
      setDishForm({ category_id: '1', name_ar: '', name_en: '', price: '35', image_url: './images/dishes/mixed_grill.jpg' });
      await load();
      onToast(
        editingDishId
          ? lang === 'ar' ? 'تم تحديث بيانات وصورة المنتج' : 'Product & photo updated'
          : lang === 'ar' ? 'تمت إضافة المنتج بالصورة للمنيو' : 'Product with photo added',
      );
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const openRecipeModal = (dish: any) => {
    setEditingRecipeItem(dish);
    setRecipeLines(
      (dish.recipe || []).map((r: any) => ({
        inventory_item_id: r.inventory_item_id,
        quantity_required: String(r.quantity_required),
      })),
    );
  };

  const handleSaveRecipe = async () => {
    if (!editingRecipeItem) return;
    try {
      await api(`/api/recipes/${editingRecipeItem.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          lines: recipeLines
            .filter((l) => Number(l.quantity_required) > 0)
            .map((l) => ({
              inventory_item_id: Number(l.inventory_item_id),
              quantity_required: Number(l.quantity_required),
            })),
        }),
      });
      setEditingRecipeItem(null);
      await load();
      onToast(lang === 'ar' ? 'تم تحديث وصفة الصنف وإعادة حساب التكلفة COGS' : 'Recipe BOM updated & COGS recalculated');
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  return (
    <div className="stack-md">
      <IngredientCostAlertsPanel lang={lang} settings={settings} onToast={onToast} />
      <div className="row-between">
        <div className="tabs" style={{ marginBottom: 0, borderBottom: 'none' }}>
          <button className={`tab-btn ${tab === 'stock' ? 'active' : ''}`} onClick={() => setTab('stock')}>
            <Package size={15} />
            {t.rawInventory}
          </button>
          <button className={`tab-btn ${tab === 'recipes' ? 'active' : ''}`} onClick={() => setTab('recipes')}>
            <ChefHat size={15} />
            {t.menuAndRecipes}
          </button>
          <button className={`tab-btn ${tab === 'movements' ? 'active' : ''}`} onClick={() => setTab('movements')}>
            <History size={15} />
            {t.stockMovements}
          </button>
        </div>

        <div className="row-gap" style={{ flexWrap: 'wrap' }}>
          <button id="inv-smart-po-btn" className="btn btn-sm" style={{ borderColor: 'var(--amber)', color: 'var(--amber)' }} onClick={() => setShowSmartPo(true)}>
            <Sparkles size={14} />
            {isAr ? 'أمر شراء تلقائي للنواقص (Smart PO)' : 'Smart Reorder PO'}
          </button>
          <button id="inv-stocktake-btn" className="btn btn-emerald btn-sm" onClick={openStocktakeModal}>
            <ClipboardCheck size={14} />
            {isAr ? 'جرد المخزون الفعلي' : 'Physical Stocktake'}
          </button>
          <button className="btn btn-danger btn-sm" onClick={() => {
            setWasteForm({ inventory_item_id: String(inventory[0]?.id || ''), quantity: '1', notes: '' });
            setShowWaste(true);
          }}>
            <AlertTriangle size={14} />
            {t.recordWaste}
          </button>
          <button className="btn btn-primary btn-sm" onClick={() => setShowAddIng(true)}>
            <Plus size={14} />
            {t.addIngredient}
          </button>
        </div>
      </div>

      {/* SMART ALERTS: LOW STOCK & EXPIRY */}
      {(alerts.low_stock.length > 0 || alerts.expired.length > 0 || alerts.expiring_soon.length > 0) && (
        <div
          id="inv-alerts-banner"
          className="card"
          style={{
            padding: '10px 14px',
            borderColor: 'var(--amber)',
            background: 'rgba(217, 119, 6, 0.08)',
            display: 'flex',
            gap: 14,
            flexWrap: 'wrap',
            fontSize: 13,
          }}
        >
          {alerts.low_stock.length > 0 && (
            <span className="text-crimson">
              <strong>⚠ {isAr ? 'نقص مخزون:' : 'Low Stock:'}</strong> {alerts.low_stock.length} {isAr ? 'أصناف' : 'items'}
            </span>
          )}
          {alerts.expired.length > 0 && (
            <span className="text-crimson">
              <strong>⛔ {isAr ? 'منتهي الصلاحية:' : 'Expired:'}</strong> {alerts.expired.length} {isAr ? 'أصناف' : 'items'}
            </span>
          )}
          {alerts.expiring_soon.length > 0 && (
            <span className="text-amber">
              <strong>⏳ {isAr ? 'تنتهي صلاحيته قريباً:' : 'Expiring Soon:'}</strong> {alerts.expiring_soon.length} {isAr ? 'أصناف' : 'items'}
            </span>
          )}
        </div>
      )}

      {/* RAW STOCK */}
      {tab === 'stock' && (
        <div className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">{t.rawInventory}</h2>
              <p className="card-subtitle">
                {t.stockValue}: <strong className="num">{fmtMoney(totalInventoryValue, sym)}</strong>
              </p>
            </div>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>SKU</th>
                  <th>{isAr ? 'المادة الخام' : 'Ingredient'}</th>
                  <th>{t.unit}</th>
                  <th>{t.quantity}</th>
                  <th>{t.avgCost}</th>
                  <th>{t.stockValue}</th>
                  <th>{isAr ? 'الصلاحية' : 'Expiry'}</th>
                  <th>{t.status}</th>
                </tr>
              </thead>
              <tbody>
                {inventory.map((it) => {
                  const isLow = Number(it.quantity) <= Number(it.reorder_level);
                  const todayStr = new Date().toISOString().slice(0, 10);
                  const isExpired = Boolean(it.expiry_date && it.expiry_date < todayStr);
                  return (
                    <tr key={it.id}>
                      <td className="mono">{it.sku}</td>
                      <td>
                        <strong>{pickName(it, lang)}</strong>
                        <div className="text-muted" style={{ fontSize: 11.5 }}>
                          {isAr ? it.name_en : it.name_ar}
                        </div>
                      </td>
                      <td>{it.unit}</td>
                      <td className="num" style={{ fontWeight: 800 }}>{it.quantity}</td>
                      <td className="num">{fmtMoney(it.avg_cost, sym)}</td>
                      <td className="num" style={{ fontWeight: 700 }}>{fmtMoney(it.total_value, sym)}</td>
                      <td className="mono" style={{ fontSize: 12 }}>
                        {it.expiry_date ? (
                          <span className={`badge ${isExpired ? 'badge-crimson' : 'badge-neutral'}`}>{it.expiry_date}</span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td>
                        <span className={`badge ${isLow ? 'badge-crimson' : 'badge-emerald'}`}>
                          {isLow ? (isAr ? 'نقص مخزون' : 'Low Stock') : (isAr ? 'متوفر' : 'Healthy')}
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

      {/* MENU & RECIPES (BOM) */}
      {tab === 'recipes' && (
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">{t.menuAndRecipes}</h2>
            <button
              className="btn btn-primary btn-sm"
              onClick={() => {
                setEditingDishId(null);
                setDishForm({
                  category_id: String(menu.categories[0]?.id || 1),
                  name_ar: '',
                  name_en: '',
                  price: '35',
                  image_url: './images/dishes/mixed_grill.jpg',
                });
                setShowAddDish(true);
              }}
            >
              <Plus size={14} />
              {t.addMenuItem}
            </button>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{lang === 'ar' ? 'الصورة' : 'Photo'}</th>
                  <th>{lang === 'ar' ? 'الوجبة' : 'Dish'}</th>
                  <th>{t.price}</th>
                  <th>{t.recipeCost}</th>
                  <th>{t.foodCostRatio}</th>
                  <th>{t.margin}</th>
                  <th>{lang === 'ar' ? 'المكونات' : 'Ingredients'}</th>
                  <th>{t.actions}</th>
                </tr>
              </thead>
              <tbody>
                {menu.items.map((dish) => (
                  <tr key={dish.id}>
                    <td>
                      {dish.image_url ? (
                        <img src={dish.image_url} alt={pickName(dish, lang)} className="dish-thumb" />
                      ) : (
                        <div className="dish-thumb" style={{ display: 'grid', placeItems: 'center' }}>
                          <ImageIcon size={16} />
                        </div>
                      )}
                    </td>
                    <td>
                      <strong>{pickName(dish, lang)}</strong>
                      <div className="mono text-muted" style={{ fontSize: 11 }}>{dish.sku}</div>
                    </td>
                    <td className="num" style={{ fontWeight: 700 }}>{fmtMoney(dish.price, sym)}</td>
                    <td className="num">{fmtMoney(dish.recipeCost, sym)}</td>
                    <td>
                      <span className={`badge ${dish.foodCostPct <= 35 ? 'badge-emerald' : dish.foodCostPct <= 48 ? 'badge-amber' : 'badge-crimson'}`}>
                        {dish.foodCostPct}%
                      </span>
                    </td>
                    <td className="num text-emerald" style={{ fontWeight: 700 }}>{fmtMoney(dish.margin, sym)}</td>
                    <td style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      {(dish.recipe || [])
                        .map((r: any) => `${pickName(r, lang)} (${r.quantity_required} ${r.unit})`)
                        .join(' • ') || '—'}
                    </td>
                    <td>
                      <div className="row-gap">
                        <button
                          className="btn btn-sm"
                          onClick={() => {
                            setEditingDishId(dish.id);
                            setDishForm({
                              category_id: String(dish.category_id),
                              name_ar: dish.name_ar,
                              name_en: dish.name_en,
                              price: String(dish.price),
                              image_url: dish.image_url || '',
                            });
                            setShowAddDish(true);
                          }}
                        >
                          <Pencil size={13} />
                          {lang === 'ar' ? 'تعديل / صورة' : 'Edit / Photo'}
                        </button>
                        <button className="btn btn-sm" onClick={() => openRecipeModal(dish)}>
                          <ChefHat size={13} />
                          {t.editRecipe}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* MOVEMENTS LOG */}
      {tab === 'movements' && (
        <div className="card">
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t.date}</th>
                  <th>{lang === 'ar' ? 'الصنف' : 'Ingredient'}</th>
                  <th>{lang === 'ar' ? 'نوع الحركة' : 'Type'}</th>
                  <th>{t.quantity}</th>
                  <th>{t.cost}</th>
                  <th>{t.notes}</th>
                </tr>
              </thead>
              <tbody>
                {movements.map((m) => (
                  <tr key={m.id}>
                    <td className="mono" style={{ fontSize: 12 }}>{String(m.created_at).slice(0, 16).replace('T', ' ')}</td>
                    <td><strong>{pickName(m, lang)}</strong></td>
                    <td>
                      <span
                        className={`badge ${
                          m.movement_type === 'purchase' || m.movement_type === 'opening'
                            ? 'badge-emerald'
                            : m.movement_type === 'waste'
                              ? 'badge-crimson'
                              : 'badge-blue'
                        }`}
                      >
                        {m.movement_type}
                      </span>
                    </td>
                    <td className={`num ${m.quantity_delta >= 0 ? 'text-emerald' : 'text-crimson'}`} style={{ fontWeight: 700 }}>
                      {m.quantity_delta > 0 ? `+${m.quantity_delta}` : m.quantity_delta} {m.unit}
                    </td>
                    <td className="num">{fmtMoney(m.total_cost, sym)}</td>
                    <td className="text-muted" style={{ fontSize: 12.5 }}>{m.notes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ADD INGREDIENT MODAL */}
      {showAddIng && (
        <div className="modal-backdrop">
          <div className="modal">
            <div className="modal-header">
              <h3 className="modal-title">{t.addIngredient}</h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setShowAddIng(false)}><X size={16} /></button>
            </div>
            <div className="modal-body form-grid">
              <div className="form-group">
                <label className="form-label">{lang === 'ar' ? 'الاسم بالعربية' : 'Arabic Name'}</label>
                <input className="input" value={ingForm.name_ar} onChange={(e) => setIngForm({ ...ingForm, name_ar: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">{lang === 'ar' ? 'الاسم بالإنجليزية' : 'English Name'}</label>
                <input className="input" value={ingForm.name_en} onChange={(e) => setIngForm({ ...ingForm, name_en: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">{t.unit}</label>
                <select className="select" value={ingForm.unit} onChange={(e) => setIngForm({ ...ingForm, unit: e.target.value })}>
                  <option value="kg">kg</option>
                  <option value="L">L</option>
                  <option value="pcs">pcs</option>
                  <option value="g">g</option>
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">{t.quantity}</label>
                <input type="number" className="input mono" value={ingForm.quantity} onChange={(e) => setIngForm({ ...ingForm, quantity: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">{t.avgCost}</label>
                <input type="number" className="input mono" value={ingForm.avg_cost} onChange={(e) => setIngForm({ ...ingForm, avg_cost: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">{t.reorderLevel}</label>
                <input type="number" className="input mono" value={ingForm.reorder_level} onChange={(e) => setIngForm({ ...ingForm, reorder_level: e.target.value })} />
              </div>
              <div className="form-group full">
                <label className="form-label">{isAr ? 'تاريخ انتهاء الصلاحية (اختياري)' : 'Expiry Date (Optional)'}</label>
                <input type="date" className="input mono" value={ingForm.expiry_date} onChange={(e) => setIngForm({ ...ingForm, expiry_date: e.target.value })} />
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setShowAddIng(false)}>{t.cancel}</button>
              <button className="btn btn-primary" onClick={handleAddIng}>{t.save}</button>
            </div>
          </div>
        </div>
      )}

      {/* PHYSICAL STOCKTAKE MODAL */}
      {showStocktake && (
        <div className="modal-backdrop">
          <div className="modal modal-lg" id="inv-stocktake-modal">
            <div className="modal-header">
              <h3 className="modal-title">
                <ClipboardCheck size={16} style={{ marginInlineEnd: 6 }} />
                {isAr ? 'جرد المخزون الفعلي وتسوية الفروقات محاسبياً' : 'Physical Stocktake & GL Variance Adjustment'}
              </h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setShowStocktake(false)}><X size={16} /></button>
            </div>
            <div className="modal-body">
              <div className="table-wrap" style={{ maxHeight: 380, overflowY: 'auto' }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>{isAr ? 'المادة الخام' : 'Ingredient'}</th>
                      <th>{isAr ? 'الرصيد الدفتري' : 'Book Qty'}</th>
                      <th style={{ width: 140 }}>{isAr ? 'الجرد الفعلي' : 'Actual Qty'}</th>
                      <th>{isAr ? 'الفرق' : 'Variance'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {inventory.map((it) => {
                      const actual = Number(stocktakeMap[it.id] ?? it.quantity);
                      const diff = Number((actual - Number(it.quantity)).toFixed(3));
                      return (
                        <tr key={it.id}>
                          <td><strong>{pickName(it, lang)}</strong> ({it.unit})</td>
                          <td className="num">{it.quantity}</td>
                          <td>
                            <input
                              type="number"
                              step="0.1"
                              min={0}
                              className="input mono"
                              value={stocktakeMap[it.id] ?? String(it.quantity)}
                              onChange={(e) => setStocktakeMap((prev) => ({ ...prev, [it.id]: e.target.value }))}
                            />
                          </td>
                          <td className={`num ${diff < 0 ? 'text-crimson' : diff > 0 ? 'text-emerald' : 'text-muted'}`} style={{ fontWeight: 700 }}>
                            {diff > 0 ? `+${diff}` : diff}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setShowStocktake(false)}>{t.cancel}</button>
              <button
                id="inv-stocktake-submit-btn"
                className="btn btn-emerald"
                disabled={submittingStocktake}
                onClick={handleSubmitStocktake}
              >
                <CheckCircle2 size={15} />
                {isAr ? 'اعتماد الجرد وترحيل قيد الفروقات' : 'Post Stocktake & GL Entry'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* RECORD WASTE MODAL */}
      {showWaste && (
        <div className="modal-backdrop">
          <div className="modal modal-sm">
            <div className="modal-header">
              <h3 className="modal-title">{t.recordWaste}</h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setShowWaste(false)}><X size={16} /></button>
            </div>
            <div className="modal-body stack-md">
              <div className="form-group">
                <label className="form-label">{lang === 'ar' ? 'المادة الخام' : 'Ingredient'}</label>
                <select className="select" value={wasteForm.inventory_item_id} onChange={(e) => setWasteForm({ ...wasteForm, inventory_item_id: e.target.value })}>
                  {inventory.map((it) => (
                    <option key={it.id} value={it.id}>
                      {pickName(it, lang)} ({it.quantity} {it.unit})
                    </option>
                  ))}
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">{t.quantity}</label>
                <input type="number" step="0.1" className="input mono" value={wasteForm.quantity} onChange={(e) => setWasteForm({ ...wasteForm, quantity: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">{lang === 'ar' ? 'سبب الهالك' : 'Spoilage Reason'}</label>
                <input className="input" placeholder={lang === 'ar' ? 'انتهاء صلاحية / تلف تحضير' : 'Expired / kitchen spoilage'} value={wasteForm.notes} onChange={(e) => setWasteForm({ ...wasteForm, notes: e.target.value })} />
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setShowWaste(false)}>{t.cancel}</button>
              <button className="btn btn-danger" onClick={handleRecordWaste}>{t.recordWaste}</button>
            </div>
          </div>
        </div>
      )}

      {/* ADD / EDIT MENU ITEM MODAL WITH PHOTO */}
      {showAddDish && (
        <div className="modal-backdrop">
          <div className="modal">
            <div className="modal-header">
              <h3 className="modal-title">
                {editingDishId
                  ? lang === 'ar' ? 'تعديل المنتج والصورة' : 'Edit Product & Photo'
                  : t.addMenuItem}
              </h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setShowAddDish(false)}><X size={16} /></button>
            </div>
            <div className="modal-body stack-md">
              <div className="form-grid">
                <div className="form-group">
                  <label className="form-label">{lang === 'ar' ? 'التصنيف' : 'Category'}</label>
                  <select className="select" value={dishForm.category_id} onChange={(e) => setDishForm({ ...dishForm, category_id: e.target.value })}>
                    {menu.categories.map((c) => (
                      <option key={c.id} value={c.id}>{pickName(c, lang)}</option>
                    ))}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">{t.price} ({sym})</label>
                  <input type="number" step="0.5" className="input mono" value={dishForm.price} onChange={(e) => setDishForm({ ...dishForm, price: e.target.value })} />
                </div>
                <div className="form-group">
                  <label className="form-label">{lang === 'ar' ? 'اسم المنتج بالعربية' : 'Arabic Name'}</label>
                  <input className="input" value={dishForm.name_ar} onChange={(e) => setDishForm({ ...dishForm, name_ar: e.target.value })} />
                </div>
                <div className="form-group">
                  <label className="form-label">{lang === 'ar' ? 'اسم المنتج بالإنجليزية' : 'English Name'}</label>
                  <input className="input" value={dishForm.name_en} onChange={(e) => setDishForm({ ...dishForm, name_en: e.target.value })} />
                </div>
              </div>

              <div className="form-group">
                <label className="form-label">{lang === 'ar' ? 'صورة المنتج' : 'Product Photo'}</label>
                <div className="image-upload-box">
                  {dishForm.image_url ? (
                    <img src={dishForm.image_url} alt="dish preview" className="image-upload-preview" />
                  ) : (
                    <div className="image-upload-preview" style={{ display: 'grid', placeItems: 'center' }}>
                      <ImageIcon size={20} />
                    </div>
                  )}
                  <div className="row-gap">
                    <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
                      <Upload size={14} />
                      {lang === 'ar' ? 'اختيار صورة من جهازك' : 'Upload Photo'}
                      <input type="file" accept="image/*" style={{ display: 'none' }} onChange={handleDishImageUpload} />
                    </label>
                    {dishForm.image_url && (
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => setDishForm({ ...dishForm, image_url: '' })}
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setShowAddDish(false)}>{t.cancel}</button>
              <button className="btn btn-primary" onClick={handleSaveDish}>{t.save}</button>
            </div>
          </div>
        </div>
      )}

      {/* EDIT RECIPE BOM MODAL */}
      {editingRecipeItem && (
        <div className="modal-backdrop">
          <div className="modal">
            <div className="modal-header">
              <h3 className="modal-title">{t.editRecipe}: {pickName(editingRecipeItem, lang)}</h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setEditingRecipeItem(null)}><X size={16} /></button>
            </div>
            <div className="modal-body stack-sm">
              {recipeLines.map((rl, idx) => (
                <div className="row-gap" key={idx}>
                  <select
                    className="select"
                    style={{ flex: 2 }}
                    value={rl.inventory_item_id}
                    onChange={(e) => {
                      const next = [...recipeLines];
                      next[idx] = { ...next[idx], inventory_item_id: Number(e.target.value) };
                      setRecipeLines(next);
                    }}
                  >
                    {inventory.map((it) => (
                      <option key={it.id} value={it.id}>
                        {pickName(it, lang)} ({it.unit} — {fmtMoney(it.avg_cost, sym)})
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    step="0.01"
                    className="input mono"
                    style={{ flex: 1 }}
                    value={rl.quantity_required}
                    onChange={(e) => {
                      const next = [...recipeLines];
                      next[idx] = { ...next[idx], quantity_required: e.target.value };
                      setRecipeLines(next);
                    }}
                  />
                  <button
                    className="btn btn-danger btn-sm"
                    onClick={() => setRecipeLines(recipeLines.filter((_, i) => i !== idx))}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
              <button
                className="btn btn-sm"
                onClick={() =>
                  setRecipeLines([
                    ...recipeLines,
                    { inventory_item_id: inventory[0]?.id || 1, quantity_required: '0.1' },
                  ])
                }
              >
                <Plus size={14} />
                {lang === 'ar' ? 'إضافة مكون للوصفة' : 'Add Ingredient'}
              </button>
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setEditingRecipeItem(null)}>{t.cancel}</button>
              <button className="btn btn-primary" onClick={handleSaveRecipe}>{t.save}</button>
            </div>
          </div>
        </div>
      )}

      {showSmartPo && (
        <SmartPoModal
          lang={lang}
          settings={settings}
          onClose={() => setShowSmartPo(false)}
          onCreated={() => {
            load();
            onDataChanged();
          }}
          onToast={onToast}
        />
      )}
    </div>
  );
}
