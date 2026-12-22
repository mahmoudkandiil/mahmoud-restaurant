import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FolderPlus,
  Image as ImageIcon,
  Layers,
  Package,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api, compressImageFile, fmtMoney, resolveAuthDownloadUrl } from '../api';
import { CombosAndHappyHourPanel } from '../components/CombosAndHappyHourPanel';
import { DICT, pickName, type Lang } from '../i18n';

interface CatalogProps {
  lang: Lang;
  settings: any;
  onToast: (msg: string, isError?: boolean) => void;
  onDataChanged: () => void;
}

const PRESET_DISH_IMAGES = [
  { label_ar: 'مشويات', label_en: 'Grills', url: './images/dishes/mixed_grill.jpg' },
  { label_ar: 'شاورما', label_en: 'Shawarma', url: './images/dishes/shawarma.jpg' },
  { label_ar: 'برجر', label_en: 'Burger', url: './images/dishes/burger.jpg' },
  { label_ar: 'مقبلات', label_en: 'Appetizers', url: './images/dishes/appetizers.jpg' },
  { label_ar: 'عصائر', label_en: 'Drinks', url: './images/dishes/juice.jpg' },
  { label_ar: 'حلويات', label_en: 'Desserts', url: './images/dishes/kunafa.jpg' },
];

const CATEGORY_COLORS = [
  '#b45309',
  '#dc2626',
  '#15803d',
  '#1d4ed8',
  '#7c3aed',
  '#0f766e',
  '#c2410c',
  '#44403c',
];

export function MenuCatalogView({ lang, settings, onToast, onDataChanged }: CatalogProps) {
  const t = DICT[lang];
  const isAr = lang === 'ar';
  const sym = isAr ? settings?.currency_symbol_ar : settings?.currency_symbol_en;

  const [tab, setTab] = useState<'products' | 'categories' | 'combos'>('products');
  const [categories, setCategories] = useState<any[]>([]);
  const [items, setItems] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState<string>('all');
  const [loading, setLoading] = useState(true);

  // Add / Edit Product Modal
  const [showProductModal, setShowProductModal] = useState(false);
  const [editingProductId, setEditingProductId] = useState<number | null>(null);
  const [productForm, setProductForm] = useState({
    category_id: '',
    sku: '',
    name_ar: '',
    name_en: '',
    price: '',
    image_url: '',
    is_available: true,
  });

  // Excel import state
  const excelInputRef = useRef<HTMLInputElement | null>(null);
  const [importingExcel, setImportingExcel] = useState(false);
  const [importSummary, setImportSummary] = useState<any>(null);

  // Add / Edit Category Modal
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [editingCategoryId, setEditingCategoryId] = useState<number | null>(null);
  const [categoryForm, setCategoryForm] = useState({
    name_ar: '',
    name_en: '',
    sort_order: '10',
    color: '#b45309',
    printer_name: '',
  });

  // Product Sizes & Paid Modifiers state
  const [modifiersList, setModifiersList] = useState<
    Array<{ option_name_ar: string; option_name_en: string; price_delta: string; is_size: boolean }>
  >([]);

  // Delete confirmation modal (product or category)
  const [deleteTarget, setDeleteTarget] = useState<{ kind: 'product' | 'category'; item: any } | null>(null);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res = await api('/api/menu');
      setCategories(res.categories || []);
      setItems(res.items || []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const catMap = useMemo(() => {
    const m = new Map<number, any>();
    for (const c of categories) m.set(c.id, c);
    return m;
  }, [categories]);

  const catCounts = useMemo(() => {
    const counts = new Map<number, number>();
    for (const it of items) {
      counts.set(it.category_id, (counts.get(it.category_id) || 0) + 1);
    }
    return counts;
  }, [items]);

  const filteredItems = useMemo(() => {
    return items.filter((it) => {
      if (catFilter !== 'all' && String(it.category_id) !== catFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          String(it.name_ar || '').toLowerCase().includes(q) ||
          String(it.name_en || '').toLowerCase().includes(q) ||
          String(it.sku || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [items, catFilter, search]);

  const handleDownloadExcel = async (endpoint: string, fallbackName: string) => {
    try {
      const res = await fetch(resolveAuthDownloadUrl(endpoint));
      if (!res.ok) throw new Error('Download failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fallbackName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      onToast(isAr ? 'تم تحميل ملف الإكسل بنجاح' : 'Excel file downloaded successfully');
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleImportExcelFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportingExcel(true);
    try {
      const base64: string = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to read Excel file'));
        reader.readAsDataURL(file);
      });
      const result = await api('/api/menu/import-excel', {
        method: 'POST',
        body: JSON.stringify({ file_base64: base64, filename: file.name }),
      });
      setImportSummary(result);
      await load();
      onDataChanged();
      onToast(
        isAr
          ? `تم الاستيراد بنجاح: ${result.imported} منتج جديد، ${result.updated} محدث، ${result.created_categories} قسم جديد`
          : `Import complete: ${result.imported} added, ${result.updated} updated, ${result.created_categories} categories created`,
      );
    } catch (err: any) {
      onToast(err.message, true);
    } finally {
      setImportingExcel(false);
    }
  };

  const openNewProduct = () => {
    if (!categories.length) {
      onToast(isAr ? 'أضف قسماً أولاً قبل إضافة المنتجات' : 'Please add a category first', true);
      setTab('categories');
      openNewCategory();
      return;
    }
    setEditingProductId(null);
    setProductForm({
      category_id: catFilter !== 'all' ? catFilter : String(categories[0]?.id || ''),
      sku: '',
      name_ar: '',
      name_en: '',
      price: '',
      image_url: '',
      is_available: true,
    });
    setModifiersList([]);
    setShowProductModal(true);
  };

  const openEditProduct = (item: any) => {
    setEditingProductId(item.id);
    setProductForm({
      category_id: String(item.category_id),
      sku: item.sku || '',
      name_ar: item.name_ar || '',
      name_en: item.name_en || '',
      price: String(item.price ?? ''),
      image_url: item.image_url || '',
      is_available: item.is_available !== 0,
    });
    setModifiersList(
      (item.modifiers || []).map((m: any) => ({
        option_name_ar: m.option_name_ar || '',
        option_name_en: m.option_name_en || '',
        price_delta: String(m.price_delta ?? 0),
        is_size: Number(m.is_size) === 1,
      })),
    );
    setShowProductModal(true);
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressImageFile(file);
      setProductForm((prev) => ({ ...prev, image_url: dataUrl }));
    } catch (err: any) {
      onToast(err.message, true);
    }
  };

  const handleSaveProduct = async () => {
    if (!productForm.category_id || !productForm.name_ar.trim() || productForm.price === '') {
      onToast(isAr ? 'يرجى تحديد القسم واسم المنتج والسعر' : 'Select category, name, and price', true);
      return;
    }
    setSaving(true);
    try {
      const payload = {
        category_id: Number(productForm.category_id),
        sku: productForm.sku.trim() || undefined,
        name_ar: productForm.name_ar.trim(),
        name_en: productForm.name_en.trim() || productForm.name_ar.trim(),
        price: Number(productForm.price),
        image_url: productForm.image_url,
        is_available: productForm.is_available,
      };
      let savedId = editingProductId;
      if (editingProductId) {
        await api(`/api/menu/items/${editingProductId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        onToast(isAr ? 'تم تحديث بيانات المنتج بنجاح' : 'Product updated successfully');
      } else {
        const created = await api('/api/menu/items', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        savedId = created?.id;
        onToast(isAr ? 'تمت إضافة المنتج الجديد بنجاح' : 'New product added successfully');
      }
      if (savedId) {
        await api(`/api/menu/items/${savedId}/modifiers`, {
          method: 'PUT',
          body: JSON.stringify({
            modifiers: modifiersList
              .filter((m) => m.option_name_ar.trim())
              .map((m) => ({
                option_name_ar: m.option_name_ar.trim(),
                option_name_en: m.option_name_en.trim() || m.option_name_ar.trim(),
                price_delta: Number(m.price_delta || 0),
                is_size: m.is_size,
              })),
          }),
        });
      }
      setShowProductModal(false);
      await load();
      onDataChanged();
    } catch (e: any) {
      onToast(e.message, true);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleAvailable = async (item: any) => {
    try {
      const nextState = item.is_available === 0 ? 1 : 0;
      await api(`/api/menu/items/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_available: Boolean(nextState) }),
      });
      await load();
      onDataChanged();
      onToast(
        nextState
          ? isAr ? `تم إظهار "${item.name_ar}" في نقطة البيع` : `"${item.name_en}" enabled on POS`
          : isAr ? `تم إخفاء "${item.name_ar}" من نقطة البيع` : `"${item.name_en}" hidden from POS`,
      );
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const openNewCategory = () => {
    setEditingCategoryId(null);
    setCategoryForm({
      name_ar: '',
      name_en: '',
      sort_order: String((categories.length + 1) * 10),
      color: CATEGORY_COLORS[categories.length % CATEGORY_COLORS.length],
      printer_name: '',
    });
    setShowCategoryModal(true);
  };

  const openEditCategory = (cat: any) => {
    setEditingCategoryId(cat.id);
    setCategoryForm({
      name_ar: cat.name_ar || '',
      name_en: cat.name_en || '',
      sort_order: String(cat.sort_order ?? 10),
      color: cat.color || '#b45309',
      printer_name: cat.printer_name || '',
    });
    setShowCategoryModal(true);
  };

  const handleSaveCategory = async () => {
    if (!categoryForm.name_ar.trim()) {
      onToast(isAr ? 'يرجى إدخال اسم القسم' : 'Enter category name', true);
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name_ar: categoryForm.name_ar.trim(),
        name_en: categoryForm.name_en.trim() || categoryForm.name_ar.trim(),
        sort_order: Number(categoryForm.sort_order || 10),
        color: categoryForm.color,
        printer_name: categoryForm.printer_name.trim(),
      };
      if (editingCategoryId) {
        await api(`/api/menu/categories/${editingCategoryId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        onToast(isAr ? 'تم تحديث القسم بنجاح' : 'Category updated successfully');
      } else {
        await api('/api/menu/categories', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onToast(isAr ? 'تمت إضافة القسم الجديد بنجاح' : 'New category added successfully');
      }
      setShowCategoryModal(false);
      await load();
      onDataChanged();
    } catch (e: any) {
      onToast(e.message, true);
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      if (deleteTarget.kind === 'product') {
        const res = await api(`/api/menu/items/${deleteTarget.item.id}`, { method: 'DELETE' });
        if (res.archived) {
          onToast(
            isAr
              ? 'هذا المنتج مرتبط بفواتير سابقة — تم إخفاؤه من نقطة البيع للحفاظ على سجل الفواتير'
              : 'Product has past invoices — hidden from POS to preserve invoice history',
          );
        } else {
          onToast(isAr ? 'تم حذف المنتج نهائياً' : 'Product deleted permanently');
        }
      } else {
        await api(`/api/menu/categories/${deleteTarget.item.id}`, { method: 'DELETE' });
        onToast(isAr ? 'تم حذف القسم بنجاح' : 'Category deleted successfully');
      }
      setDeleteTarget(null);
      await load();
      onDataChanged();
    } catch (e: any) {
      onToast(e.message, true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="stack-md">
      {/* Top Tabs & Quick Add Buttons */}
      <div className="row-between" style={{ gap: 12, flexWrap: 'wrap' }}>
        <div className="tabs" style={{ marginBottom: 0, borderBottom: 'none' }}>
          <button
            id="catalog-tab-products"
            className={`tab-btn ${tab === 'products' ? 'active' : ''}`}
            onClick={() => setTab('products')}
          >
            <Package size={16} />
            {isAr ? 'إدارة المنتجات' : 'Products'} ({items.length})
          </button>
          <button
            id="catalog-tab-categories"
            className={`tab-btn ${tab === 'categories' ? 'active' : ''}`}
            onClick={() => setTab('categories')}
          >
            <Layers size={16} />
            {isAr ? 'إدارة الأقسام' : 'Categories'} ({categories.length})
          </button>
          <button
            id="catalog-tab-combos"
            className={`tab-btn ${tab === 'combos' ? 'active' : ''}`}
            onClick={() => setTab('combos')}
          >
            <Sparkles size={16} />
            {isAr ? 'الوجبات المجمّعة والعروض' : 'Combos & Happy Hour'}
          </button>
        </div>

        <div className="row-gap" style={{ flexWrap: 'wrap' }}>
          <input
            ref={excelInputRef}
            id="catalog-import-excel-input"
            type="file"
            accept=".xlsx,.xls,.csv"
            style={{ display: 'none' }}
            onChange={handleImportExcelFile}
          />
          <button
            id="catalog-template-excel-btn"
            className="btn btn-sm"
            onClick={() => handleDownloadExcel('/api/menu/excel-template', 'products-import-template.xlsx')}
            title={isAr ? 'تحميل ملف إكسل فارغ بالنموذج الصحيح' : 'Download Excel import template'}
          >
            <FileSpreadsheet size={14} />
            {isAr ? 'نموذج إكسل' : 'Excel Template'}
          </button>
          <button
            id="catalog-export-excel-btn"
            className="btn btn-emerald btn-sm"
            onClick={() =>
              handleDownloadExcel(
                '/api/menu/export-excel',
                `mahmoud-restaurant-products-${new Date().toISOString().slice(0, 10)}.xlsx`,
              )
            }
          >
            <Download size={14} />
            {isAr ? 'تصدير إكسل' : 'Export Excel'}
          </button>
          <button
            id="catalog-import-excel-btn"
            className="btn btn-sm"
            disabled={importingExcel}
            onClick={() => excelInputRef.current?.click()}
          >
            <Upload size={14} />
            {importingExcel
              ? isAr ? 'جاري الاستيراد...' : 'Importing...'
              : isAr ? 'استيراد من إكسل' : 'Import Excel'}
          </button>
          <button id="catalog-add-category-btn" className="btn btn-sm" onClick={openNewCategory}>
            <FolderPlus size={15} />
            {isAr ? 'إضافة قسم جديد' : 'Add Category'}
          </button>
          <button id="catalog-add-product-btn" className="btn btn-primary btn-sm" onClick={openNewProduct}>
            <Plus size={15} />
            {isAr ? 'إضافة منتج جديد' : 'Add Product'}
          </button>
        </div>
      </div>

      {importSummary && (
        <div
          id="catalog-excel-summary"
          className="card"
          style={{
            padding: '10px 14px',
            borderColor: 'var(--emerald)',
            background: 'rgba(21, 128, 61, 0.08)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 10,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ fontSize: 13 }}>
            <strong className="text-emerald">
              {isAr ? '✓ نتيجة استيراد الإكسل:' : '✓ Excel Import Result:'}
            </strong>{' '}
            {isAr
              ? `تمت إضافة ${importSummary.imported} منتج • تحديث ${importSummary.updated} منتج • إنشاء ${importSummary.created_categories} قسم جديد`
              : `Added ${importSummary.imported} • Updated ${importSummary.updated} • New categories ${importSummary.created_categories}`}
            {importSummary.skipped > 0 && (
              <span className="text-muted">
                {' '}
                ({isAr ? `تخطي ${importSummary.skipped}` : `Skipped ${importSummary.skipped}`})
              </span>
            )}
            {importSummary.errors?.length > 0 && (
              <div className="text-crimson" style={{ fontSize: 12, marginTop: 4 }}>
                {importSummary.errors.slice(0, 3).join(' • ')}
              </div>
            )}
          </div>
          <button className="btn btn-ghost btn-sm" onClick={() => setImportSummary(null)}>
            <X size={14} />
          </button>
        </div>
      )}

      {/* PRODUCTS MANAGEMENT TAB */}
      {tab === 'products' && (
        <div className="stack-md">
          <div className="card">
            <div className="row-between" style={{ gap: 10, flexWrap: 'wrap' }}>
              <div style={{ position: 'relative', flex: '1 1 240px', minWidth: 200 }}>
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
                  id="catalog-search-input"
                  className="input"
                  style={{ paddingInlineStart: 34 }}
                  placeholder={isAr ? 'ابحث باسم المنتج أو الكود (SKU)...' : 'Search by product name or SKU...'}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>

              <div className="row-gap">
                <select
                  id="catalog-cat-filter"
                  className="select"
                  style={{ width: 200 }}
                  value={catFilter}
                  onChange={(e) => setCatFilter(e.target.value)}
                >
                  <option value="all">{isAr ? 'جميع الأقسام' : 'All Categories'}</option>
                  {categories.map((c) => (
                    <option key={c.id} value={String(c.id)}>
                      {pickName(c, lang)} ({catCounts.get(c.id) || 0})
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          <div className="card">
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th style={{ width: 62 }}>{isAr ? 'الصورة' : 'Photo'}</th>
                    <th>{isAr ? 'المنتج' : 'Product'}</th>
                    <th>{isAr ? 'القسم' : 'Category'}</th>
                    <th>SKU</th>
                    <th style={{ textAlign: 'end' }}>{t.price} ({sym})</th>
                    <th style={{ textAlign: 'end' }}>{t.recipeCost}</th>
                    <th>{t.status}</th>
                    <th>{t.actions}</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={8} style={{ textAlign: 'center', padding: 28 }} className="text-muted">
                        {isAr ? 'جاري تحميل المنتجات...' : 'Loading products...'}
                      </td>
                    </tr>
                  ) : !filteredItems.length ? (
                    <tr>
                      <td colSpan={8} style={{ textAlign: 'center', padding: 36 }} className="text-muted">
                        <div style={{ marginBottom: 10 }}>
                          {isAr
                            ? 'لا توجد منتجات بعد — اضغط "إضافة منتج بصورة" لإضافة أول منتج.'
                            : 'No products found — click "Add Product + Photo" to create one.'}
                        </div>
                        <button className="btn btn-primary btn-sm" onClick={openNewProduct}>
                          <Plus size={14} />
                          {isAr ? 'إضافة منتج الآن' : 'Add First Product'}
                        </button>
                      </td>
                    </tr>
                  ) : (
                    filteredItems.map((it) => {
                      const cat = catMap.get(it.category_id);
                      const active = it.is_available !== 0;
                      return (
                        <tr key={it.id} style={{ opacity: active ? 1 : 0.6 }}>
                          <td>
                            {it.image_url ? (
                              <img
                                src={it.image_url}
                                alt={pickName(it, lang)}
                                style={{ width: 46, height: 46, borderRadius: 8, objectFit: 'cover', display: 'block' }}
                              />
                            ) : (
                              <div
                                style={{
                                  width: 46,
                                  height: 46,
                                  borderRadius: 8,
                                  background: 'var(--bg-subtle)',
                                  display: 'grid',
                                  placeItems: 'center',
                                  color: 'var(--text-muted)',
                                }}
                              >
                                <ImageIcon size={18} />
                              </div>
                            )}
                          </td>
                          <td>
                            <strong>{isAr ? it.name_ar : it.name_en}</strong>
                            <div className="text-muted" style={{ fontSize: 11.5 }}>
                              {isAr ? it.name_en : it.name_ar}
                            </div>
                          </td>
                          <td>
                            {cat ? (
                              <span
                                className="badge badge-neutral"
                                style={{ borderInlineStart: `3px solid ${cat.color || '#b45309'}` }}
                              >
                                {pickName(cat, lang)}
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="mono">{it.sku}</td>
                          <td className="num" style={{ textAlign: 'end', fontWeight: 800 }}>
                            {fmtMoney(it.price, sym)}
                          </td>
                          <td className="num text-muted" style={{ textAlign: 'end' }}>
                            {it.recipeCost > 0 ? fmtMoney(it.recipeCost) : '—'}
                          </td>
                          <td>
                            <span className={`badge ${active ? 'badge-emerald' : 'badge-neutral'}`}>
                              {active ? (isAr ? 'ظاهر بالبيع' : 'Active') : (isAr ? 'مخفي' : 'Hidden')}
                            </span>
                          </td>
                          <td>
                            <div className="row-gap" style={{ gap: 6 }}>
                              <button
                                id={`catalog-edit-item-${it.id}`}
                                className="btn btn-sm"
                                onClick={() => openEditProduct(it)}
                              >
                                <Edit3 size={13} />
                                {isAr ? 'تعديل' : 'Edit'}
                              </button>
                              <button
                                id={`catalog-toggle-item-${it.id}`}
                                className="btn btn-sm"
                                title={active ? (isAr ? 'إخفاء من الكاشير' : 'Hide from POS') : (isAr ? 'إظهار في الكاشير' : 'Show on POS')}
                                onClick={() => handleToggleAvailable(it)}
                              >
                                {active ? <EyeOff size={13} /> : <Eye size={13} />}
                              </button>
                              <button
                                id={`catalog-delete-item-${it.id}`}
                                className="btn btn-danger btn-sm"
                                onClick={() => setDeleteTarget({ kind: 'product', item: it })}
                              >
                                <Trash2 size={13} />
                              </button>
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
        </div>
      )}

      {/* COMBO MEALS & HAPPY HOUR PROMOS TAB */}
      {tab === 'combos' && (
        <CombosAndHappyHourPanel
          lang={lang}
          settings={settings}
          categories={categories}
          items={items}
          onToast={onToast}
          onDataChanged={() => {
            load();
            onDataChanged();
          }}
        />
      )}

      {/* CATEGORIES MANAGEMENT TAB */}
      {tab === 'categories' && (
        <div className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">{isAr ? 'الأقسام والتصنيفات الرئيسية للمنيو' : 'Menu Categories / Departments'}</h2>
              <p className="card-subtitle">
                {isAr
                  ? 'تحكم بأقسام مطعمك (إضافة، تعديل الاسم واللون والترتيب، أو الحذف) لتنظيم شاشة الكاشير.'
                  : 'Add, rename, reorder, color-code, or remove menu categories shown on the POS terminal.'}
              </p>
            </div>
            <button className="btn btn-primary btn-sm" onClick={openNewCategory}>
              <FolderPlus size={14} />
              {isAr ? 'إضافة قسم جديد' : 'Add Category'}
            </button>
          </div>

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th style={{ width: 52 }}>{isAr ? 'اللون' : 'Color'}</th>
                  <th>{isAr ? 'اسم القسم (عربي)' : 'Category Name (AR)'}</th>
                  <th>{isAr ? 'اسم القسم (إنجليزي)' : 'Category Name (EN)'}</th>
                  <th>{isAr ? 'طابعة المطبخ المخصصة' : 'Kitchen Printer'}</th>
                  <th>{isAr ? 'ترتيب العرض' : 'Sort Order'}</th>
                  <th>{isAr ? 'عدد المنتجات' : 'Products'}</th>
                  <th>{t.actions}</th>
                </tr>
              </thead>
              <tbody>
                {!categories.length ? (
                  <tr>
                    <td colSpan={7} style={{ textAlign: 'center', padding: 28 }} className="text-muted">
                      {isAr ? 'لا توجد أقسام بعد — أضف أول قسم الآن' : 'No categories yet'}
                    </td>
                  </tr>
                ) : (
                  categories.map((cat) => {
                    const count = catCounts.get(cat.id) || 0;
                    return (
                      <tr key={cat.id}>
                        <td>
                          <span
                            style={{
                              display: 'inline-block',
                              width: 22,
                              height: 22,
                              borderRadius: 6,
                              background: cat.color || '#b45309',
                            }}
                          />
                        </td>
                        <td><strong>{cat.name_ar}</strong></td>
                        <td>{cat.name_en}</td>
                        <td>
                          {cat.printer_name ? (
                            <span className="badge badge-amber mono">{cat.printer_name}</span>
                          ) : (
                            <span className="text-muted" style={{ fontSize: 12 }}>
                              {isAr ? 'طابعة المطبخ العامة' : 'Default Kitchen'}
                            </span>
                          )}
                        </td>
                        <td className="mono">{cat.sort_order}</td>
                        <td>
                          <button
                            className="badge badge-blue"
                            style={{ border: 'none', cursor: 'pointer' }}
                            onClick={() => {
                              setCatFilter(String(cat.id));
                              setTab('products');
                            }}
                          >
                            {count} {isAr ? 'منتج' : 'items'}
                          </button>
                        </td>
                        <td>
                          <div className="row-gap" style={{ gap: 6 }}>
                            <button
                              id={`catalog-edit-cat-${cat.id}`}
                              className="btn btn-sm"
                              onClick={() => openEditCategory(cat)}
                            >
                              <Edit3 size={13} />
                              {isAr ? 'تعديل' : 'Edit'}
                            </button>
                            <button
                              id={`catalog-delete-cat-${cat.id}`}
                              className="btn btn-danger btn-sm"
                              onClick={() => setDeleteTarget({ kind: 'category', item: cat })}
                            >
                              <Trash2 size={13} />
                              {isAr ? 'حذف' : 'Delete'}
                            </button>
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

      {/* ADD / EDIT PRODUCT MODAL */}
      {showProductModal && (
        <div className="modal-backdrop">
          <div className="modal" id="catalog-product-modal">
            <div className="modal-header">
              <h3 className="modal-title">
                {editingProductId
                  ? isAr ? 'تعديل بيانات المنتج' : 'Edit Product'
                  : isAr ? 'إضافة منتج جديد (بصورة أو بدون)' : 'Add New Product (Photo Optional)'}
              </h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setShowProductModal(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body stack-md">
              <div className="form-grid">
                <div className="form-group">
                  <label className="form-label">{isAr ? 'القسم *' : 'Category *'}</label>
                  <select
                    id="cat-prod-category"
                    className="select"
                    value={productForm.category_id}
                    onChange={(e) => setProductForm({ ...productForm, category_id: e.target.value })}
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>{pickName(c, lang)}</option>
                    ))}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">{t.price} ({sym}) *</label>
                  <input
                    id="cat-prod-price"
                    type="number"
                    step="0.5"
                    className="input mono"
                    placeholder="35"
                    value={productForm.price}
                    onChange={(e) => setProductForm({ ...productForm, price: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">{isAr ? 'اسم المنتج (عربي) *' : 'Product Name (AR) *'}</label>
                  <input
                    id="cat-prod-name-ar"
                    className="input"
                    placeholder={isAr ? 'مثال: كبسة دجاج شواية' : 'e.g. Grilled Chicken Kabsa'}
                    value={productForm.name_ar}
                    onChange={(e) => setProductForm({ ...productForm, name_ar: e.target.value })}
                    autoFocus
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">{isAr ? 'اسم المنتج (إنجليزي)' : 'Product Name (EN)'}</label>
                  <input
                    id="cat-prod-name-en"
                    className="input"
                    placeholder="Grilled Chicken Kabsa"
                    value={productForm.name_en}
                    onChange={(e) => setProductForm({ ...productForm, name_en: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">{isAr ? 'كود المنتج / الباركود (اختياري)' : 'SKU / Code (Optional)'}</label>
                  <input
                    id="cat-prod-sku"
                    className="input mono"
                    placeholder="MN-015"
                    value={productForm.sku}
                    onChange={(e) => setProductForm({ ...productForm, sku: e.target.value })}
                  />
                </div>
                <div className="form-group" style={{ justifyContent: 'flex-end' }}>
                  <label className="row-gap" style={{ cursor: 'pointer', paddingBottom: 8 }}>
                    <input
                      type="checkbox"
                      checked={productForm.is_available}
                      onChange={(e) => setProductForm({ ...productForm, is_available: e.target.checked })}
                    />
                    <strong>{isAr ? 'متاح وظاهر في نقطة البيع' : 'Available on POS'}</strong>
                  </label>
                </div>
              </div>

              <div className="form-group">
                <label className="form-label">
                  {isAr ? 'صورة المنتج (اختياري — يمكنك الحفظ بدون صورة)' : 'Product Photo (Optional)'}
                </label>
                <div className="image-upload-box">
                  {productForm.image_url ? (
                    <img src={productForm.image_url} alt="preview" className="image-upload-preview" />
                  ) : (
                    <div className="image-upload-preview" style={{ display: 'grid', placeItems: 'center' }}>
                      <ImageIcon size={20} />
                    </div>
                  )}
                  <div className="stack-sm" style={{ flex: 1, gap: 6 }}>
                    <div className="row-gap" style={{ gap: 6 }}>
                      <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
                        <Upload size={14} />
                        {isAr ? 'رفع صورة من جهازك' : 'Upload Photo'}
                        <input type="file" accept="image/*" style={{ display: 'none' }} onChange={handleImageUpload} />
                      </label>
                      <button
                        id="cat-prod-no-photo-btn"
                        type="button"
                        className={`btn btn-sm ${!productForm.image_url ? 'btn-primary' : ''}`}
                        onClick={() => setProductForm({ ...productForm, image_url: '' })}
                      >
                        {isAr ? 'بدون صورة' : 'No Photo'}
                      </button>
                    </div>
                    <div className="row-gap" style={{ gap: 4 }}>
                      {PRESET_DISH_IMAGES.map((img) => (
                        <button
                          key={img.url}
                          type="button"
                          className={`btn btn-sm ${productForm.image_url === img.url ? 'btn-primary' : ''}`}
                          style={{ padding: '2px 7px', fontSize: 11 }}
                          onClick={() => setProductForm({ ...productForm, image_url: img.url })}
                        >
                          {isAr ? img.label_ar : img.label_en}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* SIZES & MODIFIERS EDITOR */}
              <div
                style={{
                  padding: 12,
                  borderRadius: 10,
                  background: 'var(--bg-subtle)',
                  border: '1px solid var(--border-color)',
                }}
                className="stack-sm"
              >
                <div className="row-between">
                  <strong style={{ fontSize: 13 }}>
                    {isAr ? 'الأحجام والإضافات المدفوعة (اختياري)' : 'Sizes & Paid Modifiers (Optional)'}
                  </strong>
                  <div className="row-gap" style={{ gap: 6 }}>
                    <button
                      id="cat-add-size-btn"
                      type="button"
                      className="btn btn-sm"
                      onClick={() =>
                        setModifiersList((prev) => [
                          ...prev,
                          { option_name_ar: '', option_name_en: '', price_delta: '0', is_size: true },
                        ])
                      }
                    >
                      <Plus size={12} /> {isAr ? 'إضافة حجم' : 'Add Size'}
                    </button>
                    <button
                      id="cat-add-extra-btn"
                      type="button"
                      className="btn btn-sm"
                      onClick={() =>
                        setModifiersList((prev) => [
                          ...prev,
                          { option_name_ar: '', option_name_en: '', price_delta: '5', is_size: false },
                        ])
                      }
                    >
                      <Plus size={12} /> {isAr ? 'إضافة اختيار' : 'Add Extra'}
                    </button>
                  </div>
                </div>
                {modifiersList.map((mod, idx) => (
                  <div key={idx} className="row-gap" style={{ gap: 6 }}>
                    <span className={`badge ${mod.is_size ? 'badge-blue' : 'badge-amber'}`}>
                      {mod.is_size ? (isAr ? 'حجم' : 'Size') : (isAr ? 'إضافة' : 'Extra')}
                    </span>
                    <input
                      className="input"
                      style={{ flex: 1, padding: '5px 8px', fontSize: 12.5 }}
                      placeholder={mod.is_size ? (isAr ? 'مثال: كبير' : 'Large') : (isAr ? 'مثال: جبن إضافي' : 'Extra Cheese')}
                      value={mod.option_name_ar}
                      onChange={(e) =>
                        setModifiersList((prev) =>
                          prev.map((m, i) => (i === idx ? { ...m, option_name_ar: e.target.value } : m)),
                        )
                      }
                    />
                    <input
                      type="number"
                      step="0.5"
                      className="input mono"
                      style={{ width: 88, padding: '5px 8px', fontSize: 12.5 }}
                      placeholder="+5"
                      value={mod.price_delta}
                      onChange={(e) =>
                        setModifiersList((prev) =>
                          prev.map((m, i) => (i === idx ? { ...m, price_delta: e.target.value } : m)),
                        )
                      }
                    />
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={() => setModifiersList((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setShowProductModal(false)}>{t.cancel}</button>
              <button
                id="cat-prod-save-btn"
                className="btn btn-primary"
                disabled={saving}
                onClick={handleSaveProduct}
              >
                <CheckCircle2 size={15} />
                {t.save}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ADD / EDIT CATEGORY MODAL */}
      {showCategoryModal && (
        <div className="modal-backdrop">
          <div className="modal modal-sm" id="catalog-category-modal">
            <div className="modal-header">
              <h3 className="modal-title">
                {editingCategoryId
                  ? isAr ? 'تعديل القسم' : 'Edit Category'
                  : isAr ? 'إضافة قسم جديد' : 'Add New Category'}
              </h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setShowCategoryModal(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body stack-md">
              <div className="form-group">
                <label className="form-label">{isAr ? 'اسم القسم (عربي) *' : 'Category Name (AR) *'}</label>
                <input
                  id="cat-name-ar"
                  className="input"
                  placeholder={isAr ? 'مثال: بيتزا وفطائر' : 'e.g. Pizza & Pastries'}
                  value={categoryForm.name_ar}
                  onChange={(e) => setCategoryForm({ ...categoryForm, name_ar: e.target.value })}
                  autoFocus
                />
              </div>
              <div className="form-group">
                <label className="form-label">{isAr ? 'اسم القسم (إنجليزي — اختياري)' : 'Category Name (EN)'}</label>
                <input
                  id="cat-name-en"
                  className="input"
                  placeholder="Pizza & Pastries"
                  value={categoryForm.name_en}
                  onChange={(e) => setCategoryForm({ ...categoryForm, name_en: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label">
                  {isAr ? 'طابعة المطبخ الخاصة بهذا القسم (اختياري)' : 'Dedicated Station Printer (Optional)'}
                </label>
                <input
                  id="cat-printer-name"
                  className="input"
                  placeholder={isAr ? 'مثال: Grill-Printer أو Bar-Printer (فارغ = طابعة المطبخ العامة)' : 'e.g. Grill-Printer'}
                  value={categoryForm.printer_name}
                  onChange={(e) => setCategoryForm({ ...categoryForm, printer_name: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label">{isAr ? 'ترتيب الظهور في الكاشير' : 'Display Sort Order'}</label>
                <input
                  id="cat-sort-order"
                  type="number"
                  className="input mono"
                  value={categoryForm.sort_order}
                  onChange={(e) => setCategoryForm({ ...categoryForm, sort_order: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label">{isAr ? 'لون تمييز القسم' : 'Category Color'}</label>
                <div className="row-gap" style={{ gap: 8 }}>
                  {CATEGORY_COLORS.map((col) => (
                    <button
                      key={col}
                      type="button"
                      onClick={() => setCategoryForm({ ...categoryForm, color: col })}
                      style={{
                        width: 28,
                        height: 28,
                        borderRadius: 8,
                        background: col,
                        border: categoryForm.color === col ? '3px solid #1c1917' : '2px solid transparent',
                        cursor: 'pointer',
                      }}
                    />
                  ))}
                </div>
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setShowCategoryModal(false)}>{t.cancel}</button>
              <button
                id="cat-save-btn"
                className="btn btn-primary"
                disabled={saving}
                onClick={handleSaveCategory}
              >
                <CheckCircle2 size={15} />
                {t.save}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DELETE CONFIRMATION MODAL */}
      {deleteTarget && (
        <div className="modal-backdrop">
          <div className="modal modal-sm" id="catalog-delete-modal">
            <div className="modal-header">
              <h3 className="modal-title text-crimson">
                <Trash2 size={16} style={{ marginInlineEnd: 6 }} />
                {deleteTarget.kind === 'product'
                  ? isAr ? 'حذف المنتج' : 'Delete Product'
                  : isAr ? 'حذف القسم' : 'Delete Category'}
              </h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setDeleteTarget(null)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body" style={{ fontSize: 13.5, lineHeight: 1.6 }}>
              {deleteTarget.kind === 'product'
                ? isAr
                  ? `هل تريد حذف المنتج "${deleteTarget.item.name_ar}"؟ (في حال وجود فواتير سابقة له سيتم إخفاؤه فقط للحفاظ على الحسابات).`
                  : `Delete "${deleteTarget.item.name_en}"? (If linked to past invoices, it will be hidden to preserve financial history.)`
                : isAr
                  ? `هل تريد حذف القسم "${deleteTarget.item.name_ar}" نهائياً؟`
                  : `Permanently delete category "${deleteTarget.item.name_en}"?`}
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setDeleteTarget(null)}>{t.cancel}</button>
              <button
                id="catalog-confirm-delete-btn"
                className="btn btn-danger"
                disabled={saving}
                onClick={handleConfirmDelete}
              >
                <Trash2 size={14} />
                {isAr ? 'تأكيد الحذف' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
