import { useEffect, useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  CheckCircle2,
  ChefHat,
  Clock,
  Flame,
  Printer,
  RefreshCw,
  ShoppingBag,
  Truck,
  UtensilsCrossed,
} from 'lucide-react';
import { api, playChime } from '../api';
import { InvoiceModal } from '../components/InvoiceModal';
import { DICT, type Lang } from '../i18n';

interface KitchenProps {
  lang: Lang;
  settings: any;
  onToast: (msg: string, isError?: boolean) => void;
  onDataChanged?: () => void;
}

type KdsFilter = 'active' | 'pending' | 'preparing' | 'ready' | 'all';

export function KitchenView({ lang, settings, onToast, onDataChanged }: KitchenProps) {
  const t = DICT[lang];
  const isAr = lang === 'ar';

  const [orders, setOrders] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [filter, setFilter] = useState<KdsFilter>('active');
  const [selectedStation, setSelectedStation] = useState<'all' | number>('all');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [loading, setLoading] = useState(true);
  const [ticketOrder, setTicketOrder] = useState<any>(null);
  const knownIdsRef = useRef<Set<number>>(new Set());
  const firstLoadRef = useRef(true);

  useEffect(() => {
    api('/api/menu')
      .then((res) => setCategories(res?.categories || []))
      .catch(() => {});
  }, []);

  const loadOrders = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const includeServed = filter === 'all' ? '1' : '0';
      const list: any[] = await api(`/api/kds/orders?include_served=${includeServed}`);
      if (!firstLoadRef.current && soundEnabled) {
        const hasBrandNew = list.some(
          (o) => o.kitchen_status === 'pending' && !knownIdsRef.current.has(Number(o.id)),
        );
        if (hasBrandNew) {
          playChime('new_order');
        }
      }
      knownIdsRef.current = new Set(list.map((o) => Number(o.id)));
      firstLoadRef.current = false;
      setOrders(list || []);
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    loadOrders();
    const timer = setInterval(() => {
      loadOrders(true).catch(() => {});
    }, 5000);
    return () => clearInterval(timer);
  }, [filter]);

  const advanceStatus = async (order: any, nextStatus: 'preparing' | 'ready' | 'served') => {
    try {
      await api(`/api/orders/${order.id}/kitchen-status`, {
        method: 'PATCH',
        body: JSON.stringify({ kitchen_status: nextStatus }),
      });
      if (soundEnabled && nextStatus === 'ready') {
        playChime('ready');
      }
      await loadOrders(true);
      onDataChanged?.();
      const msg =
        nextStatus === 'preparing'
          ? isAr ? `بدأ تحضير الطلب ${order.order_no}` : `Started preparing ${order.order_no}`
          : nextStatus === 'ready'
            ? isAr ? `الطلب ${order.order_no} جاهز للتسليم!` : `Order ${order.order_no} is READY!`
            : isAr ? `تم تسليم الطلب ${order.order_no}` : `Order ${order.order_no} marked served`;
      onToast(msg);
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const getElapsedMinutes = (createdAt: string) => {
    const iso = createdAt.includes('T') ? createdAt : `${createdAt.replace(' ', 'T')}Z`;
    const diffMs = Date.now() - new Date(iso).getTime();
    return Math.max(0, Math.floor(diffMs / 60000));
  };

  const statusFilteredOrders = orders.filter((o) => {
    if (filter === 'active') return o.kitchen_status !== 'served';
    if (filter === 'all') return true;
    return o.kitchen_status === filter;
  });

  const visibleOrders =
    selectedStation === 'all'
      ? statusFilteredOrders
      : statusFilteredOrders.filter((o) =>
          (o.items || []).some((it: any) => Number(it.category_id) === selectedStation),
        );

  const selectedStationMeta =
    selectedStation === 'all'
      ? null
      : categories.find((c) => Number(c.id) === selectedStation) || null;

  const counts = {
    pending: orders.filter((o) => o.kitchen_status === 'pending').length,
    preparing: orders.filter((o) => o.kitchen_status === 'preparing').length,
    ready: orders.filter((o) => o.kitchen_status === 'ready').length,
  };

  const channelMeta = (o: any) => {
    if (o.order_type === 'dine_in') {
      return {
        icon: UtensilsCrossed,
        label: o.table_code ? `${t.dine_in} (${o.table_code})` : t.dine_in,
        badge: 'badge-amber',
      };
    }
    if (o.order_type === 'delivery') {
      return {
        icon: Truck,
        label: t.delivery,
        badge: 'badge-blue',
      };
    }
    return {
      icon: ShoppingBag,
      label: t.takeaway,
      badge: 'badge-neutral',
    };
  };

  return (
    <div className="stack-md" id="kds-screen">
      {/* KDS Top Control Bar */}
      <div className="card">
        <div className="row-between" style={{ gap: 12, flexWrap: 'wrap' }}>
          <div className="tabs" style={{ marginBottom: 0, borderBottom: 'none' }}>
            <button
              id="kds-filter-active"
              className={`tab-btn ${filter === 'active' ? 'active' : ''}`}
              onClick={() => setFilter('active')}
            >
              <ChefHat size={15} />
              {isAr ? 'طلبات قيد العمل' : 'Active Tickets'} ({counts.pending + counts.preparing + counts.ready})
            </button>
            <button
              id="kds-filter-pending"
              className={`tab-btn ${filter === 'pending' ? 'active' : ''}`}
              onClick={() => setFilter('pending')}
            >
              <Clock size={15} />
              {isAr ? 'جديد / انتظار' : 'New'} ({counts.pending})
            </button>
            <button
              id="kds-filter-preparing"
              className={`tab-btn ${filter === 'preparing' ? 'active' : ''}`}
              onClick={() => setFilter('preparing')}
            >
              <Flame size={15} />
              {isAr ? 'جاري التحضير' : 'Preparing'} ({counts.preparing})
            </button>
            <button
              id="kds-filter-ready"
              className={`tab-btn ${filter === 'ready' ? 'active' : ''}`}
              onClick={() => setFilter('ready')}
            >
              <CheckCircle2 size={15} />
              {isAr ? 'جاهز للتسليم' : 'Ready'} ({counts.ready})
            </button>
            <button
              id="kds-filter-all"
              className={`tab-btn ${filter === 'all' ? 'active' : ''}`}
              onClick={() => setFilter('all')}
            >
              {isAr ? 'شامل المسلّم اليوم' : 'All Today'}
            </button>
          </div>

          <div className="row-gap">
            <button
              id="kds-sound-toggle"
              className={`btn btn-sm ${soundEnabled ? 'btn-emerald' : ''}`}
              onClick={() => {
                const next = !soundEnabled;
                setSoundEnabled(next);
                if (next) playChime('new_order');
              }}
            >
              {soundEnabled ? <Bell size={14} /> : <BellOff size={14} />}
              {soundEnabled
                ? isAr ? 'التنبيه الصوتي مفعّل' : 'Sound On'
                : isAr ? 'صامت' : 'Muted'}
            </button>
            <button className="btn btn-sm" onClick={() => loadOrders()}>
              <RefreshCw size={14} />
              {t.refresh}
            </button>
          </div>
        </div>

        {/* Station / Kitchen Section Filter Bar */}
        {categories.length > 0 && (
          <div
            id="kds-station-filter-bar"
            className="row-gap"
            style={{
              marginTop: 10,
              paddingTop: 10,
              borderTop: '1px solid var(--border-subtle)',
              flexWrap: 'wrap',
              gap: 6,
            }}
          >
            <span className="text-muted" style={{ fontSize: 12, fontWeight: 700, marginInlineEnd: 4 }}>
              {isAr ? 'تصفية حسب قسم المطبخ:' : 'Kitchen Station:'}
            </span>
            <button
              id="kds-station-all"
              type="button"
              className={`btn btn-sm ${selectedStation === 'all' ? 'btn-primary' : ''}`}
              onClick={() => setSelectedStation('all')}
            >
              {isAr ? 'كل الأقسام' : 'All Stations'} ({statusFilteredOrders.length})
            </button>
            {categories.map((cat) => {
              const cnt = statusFilteredOrders.filter((o) =>
                (o.items || []).some((it: any) => Number(it.category_id) === Number(cat.id)),
              ).length;
              const active = selectedStation === Number(cat.id);
              return (
                <button
                  key={cat.id}
                  id={`kds-station-${cat.id}`}
                  type="button"
                  className={`btn btn-sm ${active ? 'btn-primary' : ''}`}
                  style={{ gap: 6 }}
                  onClick={() => setSelectedStation(Number(cat.id))}
                >
                  <span
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: '50%',
                      background: cat.color || '#d97706',
                      display: 'inline-block',
                    }}
                  />
                  <span>{isAr ? cat.name_ar : cat.name_en}</span>
                  {cat.printer_name && (
                    <span
                      style={{
                        fontSize: 10,
                        opacity: active ? 0.9 : 0.7,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 2,
                      }}
                    >
                      <Printer size={10} />
                      {cat.printer_name}
                    </span>
                  )}
                  <span className="mono" style={{ fontSize: 11, fontWeight: 800 }}>
                    ({cnt})
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* KDS Live Board */}
      {loading ? (
        <div className="card" style={{ textAlign: 'center', padding: 48 }}>
          {isAr ? 'جاري تحديث شاشة المطبخ الحية...' : 'Loading Live Kitchen Display...'}
        </div>
      ) : !visibleOrders.length ? (
        <div className="card" style={{ textAlign: 'center', padding: '56px 24px' }}>
          <ChefHat size={44} style={{ opacity: 0.35, margin: '0 auto 10px', color: 'var(--emerald)' }} />
          <h3 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>
            {selectedStationMeta
              ? isAr
                ? `لا توجد طلبات معلّقة لقسم "${selectedStationMeta.name_ar}" حالياً`
                : `No active tickets for "${selectedStationMeta.name_en}"`
              : isAr
                ? 'لا توجد طلبات معلّقة في المطبخ حالياً'
                : 'All Kitchen Tickets Cleared!'}
          </h3>
          <p className="text-muted" style={{ marginTop: 6, fontSize: 13 }}>
            {isAr
              ? 'ستظهر الطلبات الجديدة تلقائياً هنا كل 5 ثوانٍ مع تنبيه صوتي فور إصدارها من الكاشير.'
              : 'New POS orders appear here automatically every 5 seconds with an audio chime.'}
          </p>
        </div>
      ) : (
        <div className="kds-grid">
          {visibleOrders.map((o) => {
            const ch = channelMeta(o);
            const ChIcon = ch.icon;
            const mins = getElapsedMinutes(String(o.created_at || ''));
            const isLate = mins >= 20 && o.kitchen_status !== 'ready' && o.kitchen_status !== 'served';
            const statusColor =
              o.kitchen_status === 'pending'
                ? 'kds-pending'
                : o.kitchen_status === 'preparing'
                  ? 'kds-preparing'
                  : o.kitchen_status === 'ready'
                    ? 'kds-ready'
                    : 'kds-served';

            const displayItems =
              selectedStation === 'all'
                ? o.items || []
                : (o.items || []).filter((it: any) => Number(it.category_id) === selectedStation);

            return (
              <div className={`kds-card ${statusColor}`} key={o.id} id={`kds-card-${o.id}`}>
                <div className="kds-card-header">
                  <div>
                    <div className="row-gap" style={{ gap: 6 }}>
                      <strong className="mono" style={{ fontSize: 16 }}>{o.order_no}</strong>
                      <span className={`badge ${ch.badge}`}>
                        <ChIcon size={12} />
                        {ch.label}
                      </span>
                    </div>
                    {(o.customer_name || o.driver_ref_name_ar || o.driver_name) && (
                      <div className="text-muted" style={{ fontSize: 11.5, marginTop: 3 }}>
                        {o.customer_name ? `👤 ${o.customer_name}` : ''}{' '}
                        {(o.driver_ref_name_ar || o.driver_name) ? `• 🛵 ${o.driver_ref_name_ar || o.driver_name}` : ''}
                      </div>
                    )}
                  </div>

                  <div style={{ textAlign: 'end' }}>
                    <span className={`badge ${isLate ? 'badge-crimson' : 'badge-neutral'} mono`}>
                      <Clock size={11} />
                      {mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h`}
                    </span>
                    <div style={{ fontSize: 11, marginTop: 3, fontWeight: 700 }}>
                      {o.kitchen_status === 'pending'
                        ? isAr ? 'طلب جديد' : 'NEW'
                        : o.kitchen_status === 'preparing'
                          ? isAr ? 'قيد التحضير' : 'PREPARING'
                          : o.kitchen_status === 'ready'
                            ? isAr ? 'جاهز للتسليم' : 'READY'
                            : isAr ? 'تم التسليم' : 'SERVED'}
                    </div>
                  </div>
                </div>

                <div className="kds-card-items">
                  {displayItems.map((it: any) => (
                    <div className="kds-item-row" key={it.id}>
                      <div className="row-between" style={{ alignItems: 'baseline', gap: 8 }}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                          <strong style={{ fontSize: 14 }}>
                            {isAr ? it.item_name_ar : it.item_name_en}
                          </strong>
                          {selectedStation === 'all' && (it.category_name_ar || it.category_printer_name) && (
                            <span
                              className="text-muted"
                              style={{
                                fontSize: 10.5,
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 4,
                              }}
                            >
                              {it.category_color && (
                                <span
                                  style={{
                                    width: 6,
                                    height: 6,
                                    borderRadius: '50%',
                                    background: it.category_color,
                                    display: 'inline-block',
                                  }}
                                />
                              )}
                              <span>{isAr ? it.category_name_ar : it.category_name_en}</span>
                              {it.category_printer_name && (
                                <span className="mono" style={{ color: 'var(--amber)', fontWeight: 700 }}>
                                  • 🖨️ {it.category_printer_name}
                                </span>
                              )}
                            </span>
                          )}
                        </div>
                        <span className="kds-qty-pill mono">×{it.quantity}</span>
                      </div>
                      {it.notes && (
                        <div className="kds-item-note">
                          ★ {it.notes}
                        </div>
                      )}
                    </div>
                  ))}
                  {o.notes && (
                    <div className="kds-item-note" style={{ borderColor: 'var(--crimson)', color: 'var(--crimson)' }}>
                      {isAr ? 'ملاحظة الطلب:' : 'Order Note:'} {o.notes}
                    </div>
                  )}
                </div>

                <div className="kds-card-footer">
                  <button
                    id={`kds-print-${o.id}`}
                    className="btn btn-sm"
                    title={isAr ? 'طباعة بون المطبخ' : 'Print Kitchen Ticket'}
                    onClick={() => setTicketOrder(o)}
                  >
                    <Printer size={14} />
                    {isAr ? 'بون' : 'Ticket'}
                  </button>

                  {o.kitchen_status === 'pending' && (
                    <button
                      id={`kds-start-${o.id}`}
                      className="btn btn-primary btn-sm"
                      style={{ flex: 1 }}
                      onClick={() => advanceStatus(o, 'preparing')}
                    >
                      <Flame size={14} />
                      {isAr ? 'بدء التحضير' : 'Start Preparing'}
                    </button>
                  )}

                  {o.kitchen_status === 'preparing' && (
                    <button
                      id={`kds-ready-${o.id}`}
                      className="btn btn-emerald btn-sm"
                      style={{ flex: 1 }}
                      onClick={() => advanceStatus(o, 'ready')}
                    >
                      <CheckCircle2 size={14} />
                      {isAr ? 'جاهز للتسليم' : 'Mark Ready'}
                    </button>
                  )}

                  {o.kitchen_status === 'ready' && (
                    <button
                      id={`kds-serve-${o.id}`}
                      className="btn btn-emerald btn-sm"
                      style={{ flex: 1 }}
                      onClick={() => advanceStatus(o, 'served')}
                    >
                      <CheckCircle2 size={14} />
                      {isAr ? 'تم التسليم ✓' : 'Complete / Served'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {ticketOrder && (
        <InvoiceModal
          order={ticketOrder}
          settings={settings}
          lang={lang}
          initialFormat="kitchen"
          onClose={() => setTicketOrder(null)}
          onToast={onToast}
        />
      )}
    </div>
  );
}
