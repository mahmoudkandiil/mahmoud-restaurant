import { useEffect, useRef, useState } from 'react';
import { Bell, BellOff, CheckCircle2, Clock } from 'lucide-react';
import { api, playChime } from '../api';

export function PickupQueueView() {
  const [data, setData] = useState<{
    restaurant_name_ar: string;
    restaurant_name_en: string;
    preparing: any[];
    ready: any[];
  }>({
    restaurant_name_ar: 'Mahmoud restaurant',
    restaurant_name_en: 'Mahmoud restaurant',
    preparing: [],
    ready: [],
  });
  const [soundOn, setSoundOn] = useState(true);
  const [clock, setClock] = useState(() => new Date().toLocaleTimeString('ar-SA', { hour: '2-digit', minute: '2-digit' }));
  const knownReadyRef = useRef<Set<number>>(new Set());
  const firstRef = useRef(true);

  useEffect(() => {
    document.documentElement.dir = 'rtl';
    document.documentElement.lang = 'ar';
    const fetchQueue = async () => {
      try {
        const res = await api('/api/public/queue');
        if (res) {
          const readyList: any[] = res.ready || [];
          if (!firstRef.current && soundOn) {
            const newlyReady = readyList.find((o) => !knownReadyRef.current.has(Number(o.id)));
            if (newlyReady) {
              playChime('ready');
              try {
                if ('speechSynthesis' in window) {
                  const shortNo = String(newlyReady.order_no || '').replace(/[^\d]/g, '') || newlyReady.order_no;
                  const utter = new SpeechSynthesisUtterance(`الطلب رقم ${shortNo} جاهز للاستلام`);
                  utter.lang = 'ar-SA';
                  window.speechSynthesis.speak(utter);
                }
              } catch {
                // ignore speech errors
              }
            }
          }
          knownReadyRef.current = new Set(readyList.map((o) => Number(o.id)));
          firstRef.current = false;
          setData(res);
        }
      } catch {
        // retry on next tick
      }
    };
    fetchQueue();
    const poll = setInterval(fetchQueue, 3000);
    const clk = setInterval(
      () => setClock(new Date().toLocaleTimeString('ar-SA', { hour: '2-digit', minute: '2-digit' })),
      15000,
    );
    return () => {
      clearInterval(poll);
      clearInterval(clk);
    };
  }, [soundOn]);

  return (
    <div
      id="pickup-queue-screen"
      style={{
        minHeight: '100vh',
        background: '#11100f',
        color: '#fafaf9',
        padding: '20px 28px',
        display: 'flex',
        flexDirection: 'column',
        gap: 20,
      }}
    >
      {/* Header */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          borderBottom: '2px solid #292524',
          paddingBottom: 14,
          flexWrap: 'wrap',
          gap: 12,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <img src="./logo.png" alt="Logo" style={{ width: 52, height: 52, borderRadius: 12 }} />
          <div>
            <div style={{ fontSize: 24, fontWeight: 900 }}>{data.restaurant_name_ar}</div>
            <div style={{ fontSize: 13, color: '#a8a29e' }}>
              شاشة متابعة ونداء الطلبات — Order Pickup Queue
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <button
            className={`btn btn-sm ${soundOn ? 'btn-emerald' : ''}`}
            onClick={() => {
              const next = !soundOn;
              setSoundOn(next);
              if (next) playChime('ready');
            }}
          >
            {soundOn ? <Bell size={15} /> : <BellOff size={15} />}
            {soundOn ? 'النداء الصوتي مفعّل' : 'صامت'}
          </button>
          <div
            className="mono"
            style={{
              fontSize: 26,
              fontWeight: 900,
              color: '#fbbf24',
              background: '#1c1917',
              padding: '6px 16px',
              borderRadius: 10,
              border: '1px solid #292524',
            }}
          >
            {clock}
          </div>
        </div>
      </div>

      {/* Two Large Columns: Preparing vs Ready */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 22, flex: 1 }}>
        {/* PREPARING COLUMN */}
        <div
          style={{
            background: '#1c1917',
            border: '2px solid #92400e',
            borderRadius: 18,
            padding: 20,
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              background: '#78350f',
              color: '#fef3c7',
              padding: '12px 18px',
              borderRadius: 12,
              fontSize: 22,
              fontWeight: 900,
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
              <Clock size={26} />
              جاري التحضير / PREPARING
            </span>
            <span className="mono">{data.preparing.length}</span>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(215px, 1fr))',
              gap: 14,
            }}
          >
            {data.preparing.length === 0 ? (
              <div style={{ gridColumn: '1/-1', textAlign: 'center', padding: 40, color: '#78716c', fontSize: 18 }}>
                لا توجد طلبات قيد التحضير حالياً
              </div>
            ) : (
              data.preparing.map((o) => (
                <div
                  key={o.id}
                  style={{
                    background: '#292524',
                    border: '1px solid #b45309',
                    borderRadius: 14,
                    padding: '18px 16px',
                    textAlign: 'center',
                  }}
                >
                  <div className="mono" style={{ fontSize: 25, fontWeight: 900, color: '#fbbf24' }}>
                    {o.order_no}
                  </div>
                  {(o.table_code || o.customer_name) && (
                    <div style={{ fontSize: 13, color: '#d6d3d1', marginTop: 4 }}>
                      {o.table_code ? `طاولة ${o.table_code}` : o.customer_name}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>

        {/* READY FOR PICKUP COLUMN */}
        <div
          style={{
            background: '#052e16',
            border: '2px solid #16a34a',
            borderRadius: 18,
            padding: 20,
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              background: '#15803d',
              color: '#ffffff',
              padding: '12px 18px',
              borderRadius: 12,
              fontSize: 22,
              fontWeight: 900,
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
              <CheckCircle2 size={26} />
              جاهز للاستلام الآن / READY
            </span>
            <span className="mono">{data.ready.length}</span>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
              gap: 14,
            }}
          >
            {data.ready.length === 0 ? (
              <div style={{ gridColumn: '1/-1', textAlign: 'center', padding: 40, color: '#86efac', fontSize: 18 }}>
                في انتظار تجهيز الطلبات...
              </div>
            ) : (
              data.ready.map((o) => (
                <div
                  key={o.id}
                  style={{
                    background: '#166534',
                    border: '2px solid #4ade80',
                    borderRadius: 14,
                    padding: '20px 16px',
                    textAlign: 'center',
                    boxShadow: '0 8px 24px rgba(34,197,94,0.25)',
                  }}
                >
                  <div className="mono" style={{ fontSize: 28, fontWeight: 900, color: '#ffffff' }}>
                    {o.order_no}
                  </div>
                  {(o.table_code || o.customer_name) && (
                    <div style={{ fontSize: 14, color: '#dcfce7', marginTop: 4, fontWeight: 700 }}>
                      {o.table_code ? `طاولة ${o.table_code}` : o.customer_name}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
