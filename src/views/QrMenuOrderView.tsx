import { useEffect, useState } from 'react';
import { CheckCircle2, Minus, Plus, Send, ShoppingBag, Star, UtensilsCrossed } from 'lucide-react';
import { api, fmtMoney } from '../api';

interface Props {
  initialTableCode?: string;
  initialQrPin?: string;
  isWaiterMode?: boolean;
}

export function QrMenuOrderView({ initialTableCode = '', initialQrPin = '', isWaiterMode = false }: Props) {
  const [menuData, setMenuData] = useState<any>(null);
  const [selectedCat, setSelectedCat] = useState<number | 'all'>('all');
  const [tableCode, setTableCode] = useState(initialTableCode);
  const [customerName, setCustomerName] = useState('');
  const [notes, setNotes] = useState('');
  const [cart, setCart] = useState<Array<{ item: any; qty: number }>>([]);
  const [submitting, setSubmitting] = useState(false);
  const [submittedOrder, setSubmittedOrder] = useState<any>(null);
  const [err, setErr] = useState('');

  // Guest Instant Feedback state
  const [showFeedback, setShowFeedback] = useState(false);
  const [fbRating, setFbRating] = useState(5);
  const [fbFood, setFbFood] = useState(5);
  const [fbService, setFbService] = useState(5);
  const [fbSpeed, setFbSpeed] = useState(5);
  const [fbComment, setFbComment] = useState('');
  const [fbPhone, setFbPhone] = useState('');
  const [fbSent, setFbSent] = useState(false);

  useEffect(() => {
    document.documentElement.dir = 'rtl';
    document.documentElement.lang = 'ar';
    api('/api/public/menu')
      .then((res) => {
        setMenuData(res);
        if (!tableCode && res?.tables?.length) {
          setTableCode(String(res.tables[0].code));
        }
      })
      .catch((e) => setErr(e.message));
  }, []);

  const addItem = (item: any) => {
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.item.id === item.id);
      if (idx >= 0) {
        return prev.map((c, i) => (i === idx ? { ...c, qty: c.qty + 1 } : c));
      }
      return [...prev, { item, qty: 1 }];
    });
  };

  const changeQty = (id: number, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) => (c.item.id === id ? { ...c, qty: c.qty + delta } : c))
        .filter((c) => c.qty > 0),
    );
  };

  const total = cart.reduce((s, c) => s + Number(c.item.price) * c.qty, 0);
  const sym = menuData?.restaurant?.currency_symbol_ar || 'ر.س';

  const handleSubmit = async () => {
    if (!tableCode) {
      setErr('يرجى اختيار الطاولة أولاً');
      return;
    }
    if (!cart.length) return;
    setSubmitting(true);
    setErr('');
    try {
      const res = await api('/api/public/qr-order', {
        method: 'POST',
        body: JSON.stringify({
          table_code: tableCode,
          qr_pin: initialQrPin || undefined,
          customer_name: customerName.trim(),
          notes: notes.trim(),
          items: cart.map((c) => ({ menu_item_id: c.item.id, quantity: c.qty })),
        }),
      });
      setSubmittedOrder(res);
      setCart([]);
      setNotes('');
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendFeedback = async () => {
    try {
      const tbl = (menuData?.tables || []).find((tb: any) => tb.code === tableCode);
      await api('/api/public/feedback', {
        method: 'POST',
        body: JSON.stringify({
          order_id: submittedOrder?.id || null,
          table_id: tbl?.id || null,
          table_name: tbl ? `${tbl.code} — ${tbl.name_ar}` : tableCode,
          rating: fbRating,
          food_rating: fbFood,
          service_rating: fbService,
          speed_rating: fbSpeed,
          comment: fbComment.trim(),
          customer_name: customerName.trim(),
          customer_phone: fbPhone.trim(),
        }),
      });
      setFbSent(true);
      setFbComment('');
    } catch (e: any) {
      setErr(e.message);
    }
  };

  if (!menuData) {
    return (
      <div style={{ padding: 40, textAlign: 'center', fontFamily: 'inherit' }}>
        {err ? <div className="text-crimson">{err}</div> : 'جاري تحميل المنيو الإلكتروني...'}
      </div>
    );
  }

  const visibleItems = (menuData.items || []).filter(
    (it: any) => selectedCat === 'all' || Number(it.category_id) === selectedCat,
  );

  return (
    <div
      id="qr-menu-screen"
      style={{
        minHeight: '100vh',
        background: 'var(--bg-canvas)',
        paddingBottom: 120,
      }}
    >
      {/* Top Bar */}
      <div
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 20,
          background: '#1c1917',
          color: '#fff',
          padding: '14px 16px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <img src="./logo.png" alt="Logo" style={{ width: 38, height: 38, borderRadius: 10 }} />
          <div>
            <div style={{ fontWeight: 900, fontSize: 16 }}>{menuData.restaurant?.name_ar}</div>
            <div style={{ fontSize: 11.5, color: '#fbbf24' }}>
              {isWaiterMode ? 'واجهة الكابتن السريعة (Waiter Mobile Pad)' : 'المنيو الإلكتروني والطلب المباشر بالـ QR'}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          {!isWaiterMode && (
            <button
              id="qr-rate-us-btn"
              className="btn btn-sm"
              style={{ background: '#f59e0b', color: '#1c1917', border: 'none', fontWeight: 800, whiteSpace: 'nowrap' }}
              onClick={() => {
                setFbSent(false);
                setShowFeedback((v) => !v);
              }}
            >
              <Star size={14} fill="#1c1917" /> قيّم تجربتك
            </button>
          )}
          <UtensilsCrossed size={15} color="#fbbf24" style={{ flexShrink: 0 }} />
          <select
            id="qr-table-select"
            className="select"
            style={{ width: 'auto', minWidth: 150, padding: '5px 10px', fontWeight: 800 }}
            value={tableCode}
            onChange={(e) => setTableCode(e.target.value)}
          >
            {(menuData.tables || []).map((tb: any) => (
              <option key={tb.id} value={tb.code}>
                {tb.code} — {tb.name_ar}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div style={{ maxWidth: 820, margin: '0 auto', padding: 14 }} className="stack-md">
        {submittedOrder && (
          <div
            id="qr-order-success-banner"
            style={{
              padding: 16,
              borderRadius: 12,
              background: '#dcfce7',
              border: '2px solid #16a34a',
              color: '#14532d',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 900, fontSize: 16 }}>
                <CheckCircle2 size={20} />
                تم إرسال طلبك للمطبخ بنجاح! رقم الفاتورة: <span className="mono">{submittedOrder.order_no}</span>
              </div>
              {!isWaiterMode && (
                <button
                  className="btn btn-sm"
                  style={{ background: '#15803d', color: '#fff', border: 'none' }}
                  onClick={() => {
                    setFbSent(false);
                    setShowFeedback(true);
                  }}
                >
                  <Star size={14} /> قيّم الطلب الآن
                </button>
              )}
            </div>
            <div style={{ fontSize: 13, marginTop: 4 }}>
              طاولة <strong>{submittedOrder.table_code}</strong> — الإجمالي الحالي:{' '}
              <strong className="num">{fmtMoney(submittedOrder.total_amount, sym)}</strong>
            </div>
          </div>
        )}

        {showFeedback && (
          <div className="card" id="qr-feedback-card" style={{ padding: 16, border: '2px solid #f59e0b' }}>
            {fbSent ? (
              <div style={{ textAlign: 'center', padding: 10 }}>
                <CheckCircle2 size={32} color="#16a34a" style={{ margin: '0 auto 6px' }} />
                <div style={{ fontWeight: 800, fontSize: 16 }}>شكراً لك على تقييمك! رأيك يهمنا لتحسين خدمتنا.</div>
                <button className="btn btn-sm" style={{ marginTop: 10 }} onClick={() => setShowFeedback(false)}>
                  إغلاق
                </button>
              </div>
            ) : (
              <div className="stack-sm">
                <div className="row-between">
                  <strong style={{ fontSize: 15 }}>⭐ قيّم تجربتك معنا</strong>
                  <button className="btn btn-ghost btn-sm" onClick={() => setShowFeedback(false)}>✕</button>
                </div>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center', justifyContent: 'center', padding: '6px 0' }}>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setFbRating(n)}
                      style={{
                        background: 'none',
                        border: 'none',
                        cursor: 'pointer',
                        padding: 4,
                      }}
                    >
                      <Star size={28} fill={n <= fbRating ? '#f59e0b' : 'none'} color="#f59e0b" />
                    </button>
                  ))}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, fontSize: 12 }}>
                  <label className="field">
                    <span>جودة الطعام ({fbFood}/5)</span>
                    <input type="range" min={1} max={5} value={fbFood} onChange={(e) => setFbFood(Number(e.target.value))} />
                  </label>
                  <label className="field">
                    <span>الخدمة ({fbService}/5)</span>
                    <input type="range" min={1} max={5} value={fbService} onChange={(e) => setFbService(Number(e.target.value))} />
                  </label>
                  <label className="field">
                    <span>السرعة ({fbSpeed}/5)</span>
                    <input type="range" min={1} max={5} value={fbSpeed} onChange={(e) => setFbSpeed(Number(e.target.value))} />
                  </label>
                </div>
                <input
                  className="input"
                  placeholder="ملاحظتك أو اقتراحك (اختياري)"
                  value={fbComment}
                  onChange={(e) => setFbComment(e.target.value)}
                />
                <input
                  className="input"
                  placeholder="رقم جوالك للتواصل في حال وجود ملاحظة (اختياري)"
                  value={fbPhone}
                  onChange={(e) => setFbPhone(e.target.value)}
                />
                <button id="qr-submit-feedback-btn" className="btn btn-primary" onClick={handleSendFeedback}>
                  إرسال التقييم
                </button>
              </div>
            )}
          </div>
        )}

        {err && <div className="alert alert-danger">{err}</div>}

        {/* Category Pills */}
        <div className="row-gap" style={{ flexWrap: 'wrap', gap: 6 }}>
          <button
            className={`btn btn-sm ${selectedCat === 'all' ? 'btn-primary' : ''}`}
            onClick={() => setSelectedCat('all')}
          >
            الكل ({menuData.items?.length || 0})
          </button>
          {(menuData.categories || []).map((c: any) => (
            <button
              key={c.id}
              className={`btn btn-sm ${selectedCat === Number(c.id) ? 'btn-primary' : ''}`}
              onClick={() => setSelectedCat(Number(c.id))}
            >
              {c.name_ar}
            </button>
          ))}
        </div>

        {/* Dish Cards */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12 }}>
          {visibleItems.map((it: any) => {
            const inCart = cart.find((c) => c.item.id === it.id);
            return (
              <div key={it.id} className="card" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                {it.image_url && (
                  <img
                    src={it.image_url}
                    alt={it.name_ar}
                    style={{ width: '100%', height: 115, objectFit: 'cover', borderRadius: 8 }}
                  />
                )}
                <div style={{ fontWeight: 800, fontSize: 14.5 }}>{it.name_ar}</div>
                <div className="row-between" style={{ marginTop: 'auto' }}>
                  <strong className="num text-amber" style={{ fontSize: 15 }}>
                    {fmtMoney(it.price, sym)}
                  </strong>
                  {inCart ? (
                    <div className="row-gap" style={{ gap: 6 }}>
                      <button className="btn btn-sm" onClick={() => changeQty(it.id, -1)}>
                        <Minus size={13} />
                      </button>
                      <strong className="mono">{inCart.qty}</strong>
                      <button className="btn btn-primary btn-sm" onClick={() => changeQty(it.id, 1)}>
                        <Plus size={13} />
                      </button>
                    </div>
                  ) : (
                    <button
                      id={`qr-add-item-${it.id}`}
                      className="btn btn-primary btn-sm"
                      onClick={() => addItem(it)}
                    >
                      <Plus size={13} /> إضافة
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Sticky Bottom Checkout Bar */}
      {cart.length > 0 && (
        <div
          style={{
            position: 'fixed',
            bottom: 0,
            left: 0,
            right: 0,
            background: 'var(--bg-surface)',
            borderTop: '2px solid var(--accent)',
            padding: '12px 16px',
            boxShadow: '0 -6px 24px rgba(0,0,0,0.14)',
            zIndex: 30,
          }}
        >
          <div style={{ maxWidth: 820, margin: '0 auto', display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <input
              className="input"
              style={{ flex: '1 1 140px' }}
              placeholder="اسمك (اختياري)"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
            />
            <input
              className="input"
              style={{ flex: '1 1 160px' }}
              placeholder="ملاحظة للمطبخ (مثال: بدون بصل)"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
            <button
              id="qr-submit-order-btn"
              className="btn btn-emerald"
              style={{ fontWeight: 800, padding: '10px 18px' }}
              disabled={submitting}
              onClick={handleSubmit}
            >
              <ShoppingBag size={16} />
              <Send size={15} />
              إرسال للمطبخ ({cart.reduce((s, c) => s + c.qty, 0)}) — {fmtMoney(total, sym)}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
