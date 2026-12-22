import { useEffect, useState } from 'react';
import { CheckCircle2, ShoppingBag } from 'lucide-react';
import { fmtMoney } from '../api';
import { readLastCustomerDisplay, type CustomerDisplayPayload } from '../autoPrint';

export function CustomerDisplayView() {
  const [state, setState] = useState<CustomerDisplayPayload | null>(() => readLastCustomerDisplay());

  useEffect(() => {
    let ch: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      ch = new BroadcastChannel('mahmoud_customer_display');
      ch.onmessage = (ev) => {
        if (ev.data) setState(ev.data as CustomerDisplayPayload);
      };
    }
    const onStorage = () => {
      const next = readLastCustomerDisplay();
      if (next) setState(next);
    };
    window.addEventListener('storage', onStorage);
    return () => {
      ch?.close();
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const sym = state?.currencySymbol || 'ر.س';
  const restaurant = state?.restaurantName || 'Mahmoud restaurant';
  const items = state?.items || [];

  return (
    <div
      id="customer-display-screen"
      dir="rtl"
      style={{
        minHeight: '100vh',
        background: 'linear-gradient(135deg, #1b1613 0%, #2d231d 100%)',
        color: '#faf7f2',
        padding: 28,
        display: 'grid',
        gridTemplateRows: 'auto 1fr auto',
        gap: 20,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <img
            src="./logo.png"
            alt="Mahmoud restaurant"
            style={{ width: 58, height: 58, borderRadius: 14, objectFit: 'cover', border: '2px solid #d97706' }}
          />
          <div>
            <h1 style={{ margin: 0, fontSize: 28, fontWeight: 900 }}>{restaurant}</h1>
            <div style={{ opacity: 0.75, fontSize: 14 }}>أهلاً بكم — شاشة عرض الطلب للعميل</div>
          </div>
        </div>
        <div style={{ fontSize: 16, fontWeight: 700, opacity: 0.85 }} className="mono">
          {new Date().toLocaleDateString('ar-SA')}
        </div>
      </div>

      {state?.status === 'paid' ? (
        <div
          style={{
            display: 'grid',
            placeItems: 'center',
            background: 'rgba(21, 128, 61, 0.16)',
            border: '2px solid #22c55e',
            borderRadius: 20,
            padding: 36,
            textAlign: 'center',
          }}
        >
          <div className="stack-md" style={{ alignItems: 'center' }}>
            <CheckCircle2 size={72} color="#4ade80" />
            <div style={{ fontSize: 34, fontWeight: 900 }}>شكراً لزيارتكم!</div>
            <div style={{ fontSize: 20, opacity: 0.9 }}>
              تم إصدار الفاتورة <span className="mono">{state.lastOrderNo}</span>
            </div>
            <div style={{ fontSize: 38, fontWeight: 900, color: '#fbbf24' }} className="num">
              الإجمالي: {fmtMoney(state.grandTotal, sym)}
            </div>
            {Number(state.changeGiven || 0) > 0 && (
              <div style={{ fontSize: 26, fontWeight: 800, color: '#4ade80' }} className="num">
                الباقي للعميل: {fmtMoney(state.changeGiven, sym)}
              </div>
            )}
          </div>
        </div>
      ) : items.length === 0 ? (
        <div
          style={{
            display: 'grid',
            placeItems: 'center',
            background: 'rgba(255,255,255,0.05)',
            borderRadius: 20,
            border: '1px dashed rgba(255,255,255,0.2)',
            padding: 40,
            textAlign: 'center',
          }}
        >
          <div className="stack-md" style={{ alignItems: 'center', opacity: 0.85 }}>
            <ShoppingBag size={64} color="#f59e0b" />
            <div style={{ fontSize: 28, fontWeight: 800 }}>مرحباً بكم في {restaurant}</div>
            <div style={{ fontSize: 17, opacity: 0.75 }}>ستظهر تفاصيل طلبك هنا فور البدء بتسجيل الأصناف</div>
          </div>
        </div>
      ) : (
        <div
          style={{
            background: 'rgba(255,255,255,0.06)',
            borderRadius: 18,
            padding: 22,
            border: '1px solid rgba(255,255,255,0.12)',
            overflowY: 'auto',
          }}
        >
          <div className="stack-sm" style={{ gap: 12 }}>
            {items.map((it, i) => (
              <div
                key={i}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '12px 14px',
                  borderRadius: 12,
                  background: 'rgba(255,255,255,0.05)',
                }}
              >
                <div>
                  <div style={{ fontSize: 21, fontWeight: 800 }}>
                    {it.name_ar}{' '}
                    <span style={{ color: '#fbbf24', fontSize: 18 }}>×{it.quantity}</span>
                  </div>
                  {it.notes && <div style={{ fontSize: 14, color: '#fcd34d', marginTop: 2 }}>{it.notes}</div>}
                </div>
                <div style={{ fontSize: 22, fontWeight: 900 }} className="num">
                  {fmtMoney(it.price * it.quantity, sym)}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div
        style={{
          background: 'rgba(0,0,0,0.35)',
          borderRadius: 16,
          padding: '18px 24px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 16,
          border: '1px solid rgba(245, 158, 11, 0.35)',
        }}
      >
        <div style={{ display: 'flex', gap: 24, fontSize: 16, opacity: 0.85 }}>
          <span>الصافي: <strong className="num">{fmtMoney(state?.subtotal || 0, sym)}</strong></span>
          {Number(state?.discount || 0) > 0 && (
            <span style={{ color: '#4ade80' }}>الخصم: <strong className="num">-{fmtMoney(state?.discount || 0, sym)}</strong></span>
          )}
          {Number(state?.tax || 0) > 0 && (
            <span>الضريبة: <strong className="num">{fmtMoney(state?.tax || 0, sym)}</strong></span>
          )}
        </div>
        <div style={{ fontSize: 34, fontWeight: 900, color: '#fbbf24' }} className="num">
          الإجمالي: {fmtMoney(state?.grandTotal || 0, sym)}
        </div>
      </div>
    </div>
  );
}
