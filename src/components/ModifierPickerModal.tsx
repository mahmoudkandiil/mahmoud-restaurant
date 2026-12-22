import { useState } from 'react';
import { CheckCircle2, Plus, X } from 'lucide-react';
import { fmtMoney } from '../api';
import { pickName, type Lang } from '../i18n';

interface Props {
  item: any;
  lang: Lang;
  currencySymbol: string;
  onCancel: () => void;
  onConfirm: (finalPrice: number, modifierNotes: string) => void;
}

export function ModifierPickerModal({ item, lang, currencySymbol, onCancel, onConfirm }: Props) {
  const isAr = lang === 'ar';
  const modifiers: any[] = item?.modifiers || [];
  const sizes = modifiers.filter((m) => Number(m.is_size) === 1);
  const extras = modifiers.filter((m) => Number(m.is_size) !== 1);

  const [selectedSizeId, setSelectedSizeId] = useState<number | null>(sizes[0]?.id ?? null);
  const [selectedExtraIds, setSelectedExtraIds] = useState<number[]>([]);

  const selectedSize = sizes.find((s) => s.id === selectedSizeId);
  const selectedExtras = extras.filter((e) => selectedExtraIds.includes(e.id));

  const delta =
    Number(selectedSize?.price_delta || 0) +
    selectedExtras.reduce((sum, e) => sum + Number(e.price_delta || 0), 0);
  const finalPrice = Math.max(0, Number((Number(item.price || 0) + delta).toFixed(2)));

  const toggleExtra = (id: number) => {
    setSelectedExtraIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleConfirm = () => {
    const parts: string[] = [];
    if (selectedSize) parts.push(isAr ? selectedSize.option_name_ar : selectedSize.option_name_en);
    for (const ex of selectedExtras) {
      parts.push(`+ ${isAr ? ex.option_name_ar : ex.option_name_en}`);
    }
    onConfirm(finalPrice, parts.join(' | '));
  };

  return (
    <div className="modal-backdrop">
      <div className="modal modal-sm" id="pos-modifier-modal">
        <div className="modal-header">
          <h3 className="modal-title">{pickName(item, lang)}</h3>
          <button className="btn btn-ghost btn-sm" onClick={onCancel}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body stack-md">
          {sizes.length > 0 && (
            <div className="stack-sm">
              <label className="form-label" style={{ fontWeight: 800 }}>
                {isAr ? 'اختر الحجم:' : 'Select Size:'}
              </label>
              <div className="row-gap" style={{ flexWrap: 'wrap', gap: 8 }}>
                {sizes.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className={`btn btn-sm ${selectedSizeId === s.id ? 'btn-primary' : ''}`}
                    onClick={() => setSelectedSizeId(s.id)}
                  >
                    {isAr ? s.option_name_ar : s.option_name_en}
                    {Number(s.price_delta) !== 0 && (
                      <span className="mono" style={{ marginInlineStart: 4 }}>
                        ({Number(s.price_delta) > 0 ? '+' : ''}
                        {fmtMoney(s.price_delta, currencySymbol)})
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}

          {extras.length > 0 && (
            <div className="stack-sm">
              <label className="form-label" style={{ fontWeight: 800 }}>
                {isAr ? 'إضافات اختيارية:' : 'Optional Extras:'}
              </label>
              <div className="stack-sm" style={{ gap: 6 }}>
                {extras.map((ex) => {
                  const checked = selectedExtraIds.includes(ex.id);
                  return (
                    <label
                      key={ex.id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        padding: '8px 10px',
                        borderRadius: 8,
                        border: `1px solid ${checked ? 'var(--accent)' : 'var(--border-color)'}`,
                        background: checked ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                        cursor: 'pointer',
                      }}
                    >
                      <span className="row-gap" style={{ gap: 8 }}>
                        <input type="checkbox" checked={checked} onChange={() => toggleExtra(ex.id)} />
                        <strong>{isAr ? ex.option_name_ar : ex.option_name_en}</strong>
                      </span>
                      <span className="num mono" style={{ fontWeight: 700 }}>
                        {Number(ex.price_delta) > 0 ? `+${fmtMoney(ex.price_delta, currencySymbol)}` : isAr ? 'مجاني' : 'Free'}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <div
            className="row-between"
            style={{
              padding: '10px 12px',
              borderRadius: 10,
              background: 'var(--accent-soft)',
              fontWeight: 800,
              fontSize: 15,
            }}
          >
            <span>{isAr ? 'السعر النهائي للصنف:' : 'Final Item Price:'}</span>
            <span className="num" style={{ color: 'var(--accent-text)' }}>
              {fmtMoney(finalPrice, currencySymbol)}
            </span>
          </div>
        </div>

        <div className="modal-footer">
          <button className="btn" onClick={onCancel}>
            {isAr ? 'إلغاء' : 'Cancel'}
          </button>
          <button id="pos-modifier-confirm-btn" className="btn btn-primary" onClick={handleConfirm}>
            <Plus size={15} />
            <CheckCircle2 size={14} />
            {isAr ? 'إضافة للسلة' : 'Add to Cart'}
          </button>
        </div>
      </div>
    </div>
  );
}
