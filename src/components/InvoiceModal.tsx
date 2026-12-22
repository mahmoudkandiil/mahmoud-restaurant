import { useEffect, useState } from 'react';
import { Building2, ChefHat, Download, FileText, MessageCircle, Printer, Receipt, X } from 'lucide-react';
import { fmtMoney } from '../api';
import {
  buildWhatsAppOrderLink,
  dispatchKitchenTicketsToPrinters,
  groupItemsByKitchenStation,
} from '../autoPrint';
import { DICT, type Lang } from '../i18n';

declare global {
  interface Window {
    laserDesktop?: {
      isElectron: boolean;
      platform: string;
      getPrinters: () => Promise<Array<{ name: string; displayName: string; isDefault: boolean }>>;
      printInvoice: (opts: { printerName?: string; silent?: boolean }) => Promise<{ ok: boolean; error?: string }>;
      exportPdf: (opts: { filename: string; format: '80mm' | 'a4' }) => Promise<{ ok: boolean; filePath?: string; canceled?: boolean; error?: string }>;
      chooseFolder?: (opts?: { title?: string }) => Promise<{ canceled: boolean; dirPath?: string }>;
      chooseDbFolder?: () => Promise<{ ok: boolean; canceled?: boolean; dbPath?: string; dbDir?: string; error?: string }>;
      openFolder?: (dirPath: string) => Promise<{ ok: boolean; error?: string }>;
      exportDbCopy?: () => Promise<{ ok: boolean; canceled?: boolean; filePath?: string; error?: string }>;
      printHtml?: (opts: { html: string; printerName?: string; silent?: boolean }) => Promise<{ ok: boolean; error?: string }>;
      openCashDrawer?: (opts?: { printerName?: string }) => Promise<{ ok: boolean; error?: string }>;
      openCustomerDisplay?: () => Promise<{ ok: boolean; error?: string }>;
    };
  }
}

export type InvoicePrintFormat = '80mm' | 'a4' | 'kitchen';

interface InvoiceModalProps {
  order: any;
  settings: any;
  lang: Lang;
  initialFormat?: InvoicePrintFormat;
  onClose: () => void;
  onToast?: (msg: string, isError?: boolean) => void;
}

export function InvoiceModal({
  order,
  settings,
  lang,
  initialFormat,
  onClose,
  onToast,
}: InvoiceModalProps) {
  const t = DICT[lang];
  const isAr = lang === 'ar';
  const sym = isAr ? settings?.currency_symbol_ar : settings?.currency_symbol_en;

  const isB2b = Number(order?.is_b2b_invoice || 0) === 1;
  const isCredit = Number(order?.is_credit_sale || 0) === 1;
  const defaultFormat: InvoicePrintFormat =
    initialFormat || (isB2b ? 'a4' : settings?.invoice_format === 'a4' ? 'a4' : '80mm');
  const [format, setFormat] = useState<InvoicePrintFormat>(defaultFormat);
  const [exportingPdf, setExportingPdf] = useState(false);

  useEffect(() => {
    setFormat(initialFormat || (Number(order?.is_b2b_invoice || 0) === 1 ? 'a4' : settings?.invoice_format === 'a4' ? 'a4' : '80mm'));
  }, [initialFormat, settings?.invoice_format, order?.id, order?.is_b2b_invoice]);

  if (!order) return null;

  const hasTax = Number(order.tax_amount || 0) > 0 || (settings?.tax_enabled !== 0 && Number(order.tax_rate || 0) > 0);
  const deliveryFee = Number(order.delivery_fee || 0);
  const kitchenGroups = groupItemsByKitchenStation(order.items || [], settings);
  const invoiceTitle =
    format === 'kitchen'
      ? isAr
        ? 'بون تحضير المطبخ'
        : 'Kitchen Prep Ticket'
      : isB2b
        ? isAr
          ? 'فاتورة ضريبية للشركات (B2B)'
          : 'Standard Tax Invoice (B2B)'
        : hasTax
          ? t.taxInvoice
          : isAr
            ? 'فاتورة مبيعات'
            : 'Sales Invoice';

  const driverDisplay = order.driver_ref_name_ar || order.driver_name || '';
  const providerDisplay =
    order.delivery_provider === 'In-House Delivery' && isAr
      ? 'توصيل المطعم المباشر'
      : order.delivery_provider || '';
  const rawFooter = isAr ? settings?.receipt_footer_ar : settings?.receipt_footer_en;
  const receiptFooter =
    !hasTax && rawFooter && /ضريبية|Tax Invoice/i.test(rawFooter)
      ? isAr
        ? 'شكراً لزيارتكم — نتمنى لكم يوماً سعيداً'
        : 'Thank you for your visit!'
      : rawFooter;

  const targetPrinter =
    format === 'kitchen'
      ? kitchenGroups.length === 1
        ? kitchenGroups[0].printerName || settings?.kitchen_printer_name || settings?.printer_name || ''
        : ''
      : settings?.printer_name || '';

  const handlePrint = async () => {
    if (format === 'kitchen' && window.laserDesktop?.printHtml && kitchenGroups.length > 0) {
      const res = await dispatchKitchenTicketsToPrinters(order, settings);
      onToast?.(
        isAr
          ? `تم إرسال ${res.groups.length} تذاكر مطبخ إلى الطابعات المخصصة لكل قسم`
          : `Dispatched ${res.groups.length} kitchen ticket(s) to station printers`,
      );
      return;
    }
    if (window.laserDesktop?.printInvoice) {
      const res = await window.laserDesktop.printInvoice({
        printerName: targetPrinter,
        silent: false,
      });
      if (!res.ok && res.error) {
        onToast?.(res.error, true);
      }
    } else {
      window.print();
    }
  };

  const handleDownloadPdf = async () => {
    const pdfLayout: '80mm' | 'a4' = format === 'a4' ? 'a4' : '80mm';
    const filename = `${order.order_no || 'invoice'}-${format}.pdf`;
    setExportingPdf(true);
    try {
      if (window.laserDesktop?.exportPdf) {
        const res = await window.laserDesktop.exportPdf({ filename, format: pdfLayout });
        if (res.ok) {
          onToast?.(isAr ? `تم حفظ الملف بصيغة PDF بنجاح` : `PDF saved successfully`);
        } else if (!res.canceled && res.error) {
          onToast?.(res.error, true);
        }
      } else {
        const prevTitle = document.title;
        document.title = filename.replace(/\.pdf$/i, '');
        window.print();
        setTimeout(() => {
          document.title = prevTitle;
        }, 500);
        onToast?.(
          isAr
            ? 'اختر "حفظ بصيغة PDF / Save as PDF" من نافذة الطباعة'
            : 'Choose "Save as PDF" in the print dialog',
        );
      }
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <div className="modal-backdrop">
      <div className={`modal ${format === 'a4' || (format === 'kitchen' && kitchenGroups.length > 1) ? 'modal-lg' : 'modal-sm'}`}>
        <div className="modal-header no-print" style={{ flexWrap: 'wrap', gap: 8 }}>
          <div className="row-gap">
            <h3 className="modal-title" style={{ fontSize: 15 }}>
              {invoiceTitle} — <span className="mono">{order.order_no}</span>
            </h3>
          </div>
          <div className="row-gap">
            <div className="discount-mode-toggle">
              <button
                id="invoice-format-80mm"
                type="button"
                className={`discount-mode-btn ${format === '80mm' ? 'active' : ''}`}
                onClick={() => setFormat('80mm')}
              >
                <Receipt size={12} style={{ marginInlineEnd: 3 }} />
                80mm
              </button>
              <button
                id="invoice-format-a4"
                type="button"
                className={`discount-mode-btn ${format === 'a4' ? 'active' : ''}`}
                onClick={() => setFormat('a4')}
              >
                <FileText size={12} style={{ marginInlineEnd: 3 }} />
                A4
              </button>
              <button
                id="invoice-format-kitchen"
                type="button"
                className={`discount-mode-btn ${format === 'kitchen' ? 'active' : ''}`}
                onClick={() => setFormat('kitchen')}
              >
                <ChefHat size={12} style={{ marginInlineEnd: 3 }} />
                {isAr ? 'بون مطبخ' : 'Kitchen'}
                {kitchenGroups.length > 1 ? ` (${kitchenGroups.length})` : ''}
              </button>
            </div>
            <button className="btn btn-ghost btn-sm" onClick={onClose}>
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="modal-body" style={{ background: 'var(--bg-subtle)' }}>
          {format === 'kitchen' ? (
            /* 80MM MULTI-STATION CHEF KITCHEN TICKETS (AUTO-SPLIT PER ASSIGNED PRINTER) */
            <div className="printable-area" id="kitchen-ticket-paper">
              {kitchenGroups.length > 1 && (
                <div
                  id="kitchen-routing-summary"
                  className="no-print"
                  style={{
                    marginBottom: 14,
                    padding: '10px 12px',
                    borderRadius: 10,
                    background: 'var(--amber-soft)',
                    border: '1px solid rgba(217,119,6,0.35)',
                    fontSize: 12.5,
                  }}
                >
                  <div style={{ fontWeight: 800, color: 'var(--amber)', marginBottom: 6 }}>
                    {isAr
                      ? `🖨️ تم تقسيم الفاتورة تلقائياً إلى ${kitchenGroups.length} بونات مطبخ (كل قسم على طابعته المخصصة):`
                      : `🖨️ Automatically split into ${kitchenGroups.length} station tickets (each routed to its printer):`}
                  </div>
                  <div className="row-gap" style={{ flexWrap: 'wrap', gap: 6 }}>
                    {kitchenGroups.map((g, idx) => (
                      <span key={g.key} className="badge badge-amber" style={{ fontSize: 11.5 }}>
                        #{idx + 1} {isAr ? g.stationLabelAr : g.stationLabelEn} →{' '}
                        <strong className="mono">
                          {g.printerName || (isAr ? 'طابعة المطبخ العامة' : 'Default Kitchen')}
                        </strong>{' '}
                        ({g.items.length})
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'center',
                  gap: 16,
                  alignItems: 'flex-start',
                }}
              >
                {kitchenGroups.map((grp, grpIdx) => {
                  const stationLabel = isAr ? grp.stationLabelAr : grp.stationLabelEn;
                  const stationQty = grp.items.reduce((s: number, i: any) => s + Number(i.quantity || 0), 0);
                  return (
                    <div
                      key={grp.key}
                      id={`kitchen-station-ticket-${grpIdx}`}
                      data-station={stationLabel}
                      data-printer={grp.printerName || 'default'}
                      className="receipt-paper"
                      style={{
                        margin: 0,
                        pageBreakAfter: grpIdx < kitchenGroups.length - 1 ? 'always' : 'auto',
                      }}
                    >
                      <div
                        className="receipt-center"
                        style={{
                          background: '#1c1917',
                          color: '#fff',
                          padding: '8px 10px',
                          borderRadius: 6,
                          marginBottom: 8,
                        }}
                      >
                        <div style={{ fontSize: 14, fontWeight: 800, letterSpacing: '0.02em' }}>
                          {isAr ? 'بون تحضير المطبخ (KDS)' : 'KITCHEN PREP TICKET'}
                        </div>
                        <div
                          style={{
                            display: 'inline-block',
                            marginTop: 4,
                            padding: '2px 10px',
                            borderRadius: 999,
                            background: '#d97706',
                            color: '#fff',
                            fontSize: 13,
                            fontWeight: 800,
                          }}
                        >
                          {isAr ? `قسم: ${stationLabel}` : `Station: ${stationLabel}`}
                        </div>
                        <div className="mono" style={{ fontSize: 15, fontWeight: 800, color: '#fbbf24', marginTop: 4 }}>
                          #{order.order_no}
                        </div>
                        <div className="mono" style={{ fontSize: 10.5, color: '#d6d3d1', marginTop: 2 }}>
                          🖨️ {grp.printerName || (isAr ? 'طابعة المطبخ العامة' : 'Default Kitchen Printer')}
                        </div>
                      </div>

                      <div className="row-between" style={{ fontSize: 13, fontWeight: 800 }}>
                        <span>{isAr ? 'القناة:' : 'Type:'}</span>
                        <span>
                          {t[order.order_type as 'dine_in' | 'takeaway' | 'delivery']}
                          {order.table_code ? ` — ${isAr ? 'طاولة' : 'Table'} ${order.table_code}` : ''}
                        </span>
                      </div>
                      <div className="row-between" style={{ fontSize: 11.5, marginTop: 2 }}>
                        <span>{isAr ? 'الوقت:' : 'Time:'}</span>
                        <span className="mono">{String(order.created_at).slice(0, 19).replace('T', ' ')}</span>
                      </div>
                      {order.customer_name && (
                        <div className="row-between" style={{ fontSize: 12, marginTop: 2 }}>
                          <span>{isAr ? 'العميل:' : 'Customer:'}</span>
                          <strong>{order.customer_name}</strong>
                        </div>
                      )}
                      {driverDisplay && (
                        <div className="row-between" style={{ fontSize: 12, marginTop: 2 }}>
                          <span>{isAr ? 'السائق:' : 'Driver:'}</span>
                          <strong>{driverDisplay}</strong>
                        </div>
                      )}

                      <hr className="receipt-divider" style={{ borderTopWidth: 2, borderColor: '#1c1917' }} />

                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {grp.items.map((it: any) => (
                          <div
                            key={it.id}
                            style={{
                              paddingBottom: 7,
                              borderBottom: '1px dashed #bbb',
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
                              <strong style={{ fontSize: 14.5, color: '#111' }}>
                                {isAr ? it.item_name_ar : it.item_name_en}
                              </strong>
                              <span
                                className="mono"
                                style={{
                                  fontSize: 16,
                                  fontWeight: 900,
                                  padding: '1px 8px',
                                  borderRadius: 6,
                                  background: '#1c1917',
                                  color: '#fff',
                                }}
                              >
                                ×{it.quantity}
                              </span>
                            </div>
                            {it.notes && (
                              <div
                                style={{
                                  marginTop: 4,
                                  padding: '3px 7px',
                                  borderRadius: 4,
                                  background: '#fef3c7',
                                  border: '1px solid #f59e0b',
                                  color: '#92400e',
                                  fontSize: 12,
                                  fontWeight: 800,
                                }}
                              >
                                ★ {isAr ? 'ملاحظة:' : 'Note:'} {it.notes}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>

                      {order.notes && (
                        <>
                          <hr className="receipt-divider" />
                          <div
                            style={{
                              padding: '6px 8px',
                              borderRadius: 5,
                              background: '#fee2e2',
                              color: '#991b1b',
                              fontSize: 12,
                              fontWeight: 800,
                            }}
                          >
                            {isAr ? 'ملاحظة الطلب:' : 'Order Note:'} {order.notes}
                          </div>
                        </>
                      )}

                      <div className="receipt-center" style={{ fontSize: 11, color: '#555', marginTop: 10, fontWeight: 700 }}>
                        {isAr ? `قطع هذا القسم: ${stationQty}` : `Station Qty: ${stationQty}`}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : format === '80mm' ? (
            <div className="receipt-paper printable-area" id="thermal-receipt-paper">
              <div className="receipt-center">
                <img
                  src="./logo.png"
                  alt={t.brandName}
                  style={{ width: 46, height: 46, borderRadius: 10, margin: '0 auto 6px', display: 'block' }}
                />
                <div style={{ fontSize: 16, fontWeight: 800 }}>{settings?.restaurant_name_ar}</div>
                <div style={{ fontSize: 12, fontWeight: 600 }}>{settings?.restaurant_name_en}</div>
                {settings?.address_ar && (
                  <div style={{ fontSize: 11, color: '#555', marginTop: 3 }}>
                    {isAr ? settings.address_ar : settings.address_en}
                  </div>
                )}
                {settings?.phone && <div style={{ fontSize: 11, color: '#555' }}>Tel: {settings.phone}</div>}
                {hasTax && settings?.vat_number && (
                  <div style={{ fontSize: 11, fontWeight: 700, marginTop: 3 }}>
                    {t.vatNo}: <span className="mono">{settings.vat_number}</span>
                  </div>
                )}
                <div style={{ fontSize: 12.5, fontWeight: 800, marginTop: 5 }}>{invoiceTitle}</div>
              </div>

              <hr className="receipt-divider" />

              <div className="row-between" style={{ fontSize: 11.5 }}>
                <span>{t.invoiceNo}:</span>
                <strong className="mono">{order.order_no}</strong>
              </div>
              <div className="row-between" style={{ fontSize: 11.5 }}>
                <span>{t.date}:</span>
                <span className="mono">{String(order.created_at).slice(0, 19).replace('T', ' ')}</span>
              </div>
              <div className="row-between" style={{ fontSize: 11.5 }}>
                <span>{t.paymentMethod}:</span>
                <strong>{t[order.payment_method as 'cash' | 'card' | 'delivery' | 'split'] || order.payment_method}</strong>
              </div>

              {(order.customer_phone || order.customer_address || order.customer_name || driverDisplay) && (
                <>
                  <hr className="receipt-divider" />
                  <div style={{ fontSize: 11.5 }} id="receipt-delivery-block">
                    <div style={{ fontWeight: 800, marginBottom: 2 }}>
                      {isAr ? 'بيانات العميل / التوصيل:' : 'Customer / Delivery Details:'}
                    </div>
                    {order.customer_name && <div>{isAr ? 'الاسم:' : 'Name:'} <strong>{order.customer_name}</strong></div>}
                    {order.customer_phone && <div>{isAr ? 'الهاتف:' : 'Phone:'} <strong className="mono">{order.customer_phone}</strong></div>}
                    {order.customer_address && <div>{isAr ? 'العنوان:' : 'Address:'} <strong>{order.customer_address}</strong></div>}
                    {providerDisplay && <div>{isAr ? 'التوصيل:' : 'Provider:'} {providerDisplay}</div>}
                    {driverDisplay && (
                      <div id="receipt-driver-line">
                        {isAr ? 'السائق:' : 'Driver:'} <strong>{driverDisplay}</strong>
                        {order.driver_phone ? ` (${order.driver_phone})` : ''}
                      </div>
                    )}
                  </div>
                </>
              )}

              <hr className="receipt-divider" />

              <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid #ccc' }}>
                    <th style={{ textAlign: 'start', paddingBottom: 4 }}>{isAr ? 'الصنف' : 'Item'}</th>
                    <th style={{ textAlign: 'center', paddingBottom: 4 }}>{t.quantity}</th>
                    <th style={{ textAlign: 'end', paddingBottom: 4 }}>{t.total}</th>
                  </tr>
                </thead>
                <tbody>
                  {(order.items || []).map((it: any) => (
                    <tr key={it.id}>
                      <td style={{ padding: '4px 0' }}>
                        <div>{isAr ? it.item_name_ar : it.item_name_en}</div>
                        {it.notes && (
                          <div style={{ fontSize: 10.5, color: '#92400e', fontWeight: 700 }}>
                            ★ {it.notes}
                          </div>
                        )}
                      </td>
                      <td style={{ textAlign: 'center' }} className="mono">{it.quantity}</td>
                      <td style={{ textAlign: 'end' }} className="mono">{fmtMoney(it.line_total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <hr className="receipt-divider" />

              <div className="row-between" style={{ fontSize: 12 }}>
                <span>{t.subtotal}:</span>
                <span className="mono">{fmtMoney(order.subtotal, sym)}</span>
              </div>
              {Number(order.discount_amount) > 0 && (
                <div className="row-between" style={{ fontSize: 12 }}>
                  <span>{t.discount}:</span>
                  <span className="mono">-{fmtMoney(order.discount_amount, sym)}</span>
                </div>
              )}
              {deliveryFee > 0 && (
                <div className="row-between" style={{ fontSize: 12 }}>
                  <span>{isAr ? 'رسوم التوصيل' : 'Delivery Fee'}:</span>
                  <span className="mono">{fmtMoney(deliveryFee, sym)}</span>
                </div>
              )}
              {hasTax && (
                <div className="row-between" style={{ fontSize: 12 }}>
                  <span>
                    {isAr ? settings?.tax_name_ar : settings?.tax_name_en} ({order.tax_rate}%):
                  </span>
                  <span className="mono">{fmtMoney(order.tax_amount, sym)}</span>
                </div>
              )}
              <div className="row-between" style={{ fontSize: 15, fontWeight: 800, marginTop: 6 }}>
                <span>{t.grandTotal}:</span>
                <span className="mono">{fmtMoney(order.total_amount, sym)}</span>
              </div>
              {Number(order.change_given) > 0 && (
                <div className="row-between" style={{ fontSize: 11.5, marginTop: 4 }}>
                  <span>{t.changeDue}:</span>
                  <span className="mono">{fmtMoney(order.change_given, sym)}</span>
                </div>
              )}

              {hasTax && order.qr_svg && (
                <>
                  <div className="receipt-qr" dangerouslySetInnerHTML={{ __html: order.qr_svg }} />
                  <div className="receipt-center" style={{ fontSize: 10.5, color: '#555' }}>
                    {t.zatcaVerified}
                  </div>
                </>
              )}

              <hr className="receipt-divider" />
              <div className="receipt-center" style={{ fontSize: 11, color: '#444' }}>
                {receiptFooter}
              </div>
            </div>
          ) : (
            /* A4 FORMAL FULL-PAGE INVOICE LAYOUT */
            <div className="invoice-a4-paper printable-area" id="a4-invoice-paper">
              <div className="invoice-a4-header">
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
                  <img
                    src="./logo.png"
                    alt={t.brandName}
                    style={{ width: 58, height: 58, borderRadius: 12, flexShrink: 0 }}
                  />
                  <div>
                    <div style={{ fontSize: 22, fontWeight: 800, color: '#1c1917' }}>
                      {settings?.restaurant_name_ar}
                    </div>
                    <div style={{ fontSize: 13.5, fontWeight: 600, color: '#57534e' }}>
                      {settings?.restaurant_name_en}
                    </div>
                    {settings?.address_ar && (
                      <div style={{ fontSize: 12, color: '#57534e', marginTop: 4 }}>
                        {isAr ? settings.address_ar : settings.address_en}
                      </div>
                    )}
                    <div style={{ fontSize: 12, color: '#57534e' }}>
                      {settings?.phone ? `Tel: ${settings.phone}` : ''}
                      {hasTax && settings?.vat_number ? `  •  ${t.vatNo}: ${settings.vat_number}` : ''}
                      {settings?.cr_number ? `  •  CR: ${settings.cr_number}` : ''}
                    </div>
                  </div>
                </div>
                <div style={{ textAlign: 'end' }}>
                  <div style={{ fontSize: 18, fontWeight: 800, color: 'var(--accent)' }}>{invoiceTitle}</div>
                  <div className="mono" style={{ fontSize: 14, fontWeight: 700, marginTop: 4 }}>{order.order_no}</div>
                  <div className="mono" style={{ fontSize: 12, color: '#57534e' }}>
                    {String(order.created_at).slice(0, 19).replace('T', ' ')}
                  </div>
                  <div style={{ marginTop: 6 }}>
                    <span className={`badge ${order.status === 'paid' ? 'badge-emerald' : 'badge-crimson'}`}>
                      {t[order.status as 'paid' | 'refunded' | 'open'] || order.status}
                    </span>
                  </div>
                </div>
              </div>

              <div className="invoice-a4-meta-grid">
                <div className="invoice-a4-box">
                  <div style={{ fontSize: 11.5, color: '#78716c', fontWeight: 700, marginBottom: 4 }}>
                    {isAr ? 'بيانات الطلب والدفع' : 'Order & Payment Details'}
                  </div>
                  <div>{isAr ? 'نوع الطلب:' : 'Channel:'} <strong>{t[order.order_type as 'dine_in' | 'takeaway' | 'delivery']}</strong></div>
                  <div>
                    {t.paymentMethod}:{' '}
                    <strong>
                      {isCredit
                        ? isAr ? 'آجل على حساب العميل' : 'Credit Account'
                        : t[order.payment_method as 'cash' | 'card' | 'delivery' | 'split']}
                    </strong>
                  </div>
                  {order.table_code && <div>{isAr ? 'الطاولة:' : 'Table:'} <strong>{order.table_code}</strong></div>}
                  {providerDisplay && <div>{isAr ? 'جهة التوصيل:' : 'Provider:'} <strong>{providerDisplay}</strong></div>}
                  {order.coupon_code && <div>{isAr ? 'كوبون الخصم:' : 'Coupon:'} <strong className="mono">{order.coupon_code}</strong></div>}
                </div>

                <div className="invoice-a4-box" id="invoice-buyer-box">
                  <div style={{ fontSize: 11.5, color: '#78716c', fontWeight: 700, marginBottom: 4, display: 'flex', alignItems: 'center', gap: 5 }}>
                    {isB2b && <Building2 size={13} />}
                    {isB2b
                      ? isAr ? 'بيانات الشركة المشترية (فاتورة ضريبية B2B)' : 'Buyer Company Details (B2B Tax Invoice)'
                      : isAr ? 'بيانات العميل والسائق' : 'Customer & Driver Details'}
                  </div>
                  {isB2b ? (
                    <>
                      <div>{isAr ? 'اسم الشركة / المؤسسة:' : 'Company Name:'} <strong>{order.buyer_company_name || order.customer_name || '—'}</strong></div>
                      {order.buyer_vat_number && (
                        <div>{isAr ? 'الرقم الضريبي للمشتري:' : 'Buyer VAT No.:'} <strong className="mono">{order.buyer_vat_number}</strong></div>
                      )}
                      {order.buyer_cr_number && (
                        <div>{isAr ? 'السجل التجاري للمشتري:' : 'Buyer CR No.:'} <strong className="mono">{order.buyer_cr_number}</strong></div>
                      )}
                      {order.buyer_address && (
                        <div>{isAr ? 'العنوان الوطني:' : 'National Address:'} <strong>{order.buyer_address}</strong></div>
                      )}
                      {order.customer_phone && <div>{isAr ? 'الهاتف:' : 'Phone:'} <strong className="mono">{order.customer_phone}</strong></div>}
                    </>
                  ) : (
                    <>
                      <div>{isAr ? 'العميل:' : 'Customer:'} <strong>{order.customer_name || (isAr ? 'عميل نقدي' : 'Walk-in Customer')}</strong></div>
                      {order.customer_phone && <div>{isAr ? 'الهاتف:' : 'Phone:'} <strong className="mono">{order.customer_phone}</strong></div>}
                      {order.customer_address && <div>{isAr ? 'العنوان:' : 'Address:'} <strong>{order.customer_address}</strong></div>}
                      {driverDisplay && (
                        <div>
                          {isAr ? 'السائق المكلّف:' : 'Assigned Driver:'} <strong>{driverDisplay}</strong>
                          {order.driver_phone ? ` (${order.driver_phone})` : ''}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>

              <table className="data-table" style={{ marginTop: 14, border: '1px solid #e7e5e4' }}>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>{isAr ? 'المنتج / البيان' : 'Product / Description'}</th>
                    <th style={{ textAlign: 'center' }}>{t.quantity}</th>
                    <th style={{ textAlign: 'end' }}>{t.price}</th>
                    <th style={{ textAlign: 'end' }}>{t.total} ({sym})</th>
                  </tr>
                </thead>
                <tbody>
                  {(order.items || []).map((it: any, idx: number) => (
                    <tr key={it.id}>
                      <td className="mono">{idx + 1}</td>
                      <td>
                        <strong>{isAr ? it.item_name_ar : it.item_name_en}</strong>
                        <div style={{ fontSize: 11, color: '#78716c' }}>{isAr ? it.item_name_en : it.item_name_ar}</div>
                        {it.notes && (
                          <div style={{ fontSize: 11.5, color: '#b45309', fontWeight: 700, marginTop: 2 }}>
                            ★ {isAr ? 'ملاحظة:' : 'Note:'} {it.notes}
                          </div>
                        )}
                      </td>
                      <td className="mono" style={{ textAlign: 'center' }}>{it.quantity}</td>
                      <td className="num" style={{ textAlign: 'end' }}>{fmtMoney(it.unit_price)}</td>
                      <td className="num" style={{ textAlign: 'end', fontWeight: 700 }}>{fmtMoney(it.line_total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="invoice-a4-bottom">
                <div>
                  {hasTax && order.qr_svg && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <div className="receipt-qr" style={{ margin: 0 }} dangerouslySetInnerHTML={{ __html: order.qr_svg }} />
                      <div style={{ fontSize: 11.5, color: '#57534e', maxWidth: 180 }}>
                        <strong>{t.zatcaVerified}</strong>
                      </div>
                    </div>
                  )}
                </div>

                <div className="invoice-a4-totals">
                  <div className="row-between"><span>{t.subtotal}:</span><span className="num">{fmtMoney(order.subtotal, sym)}</span></div>
                  {Number(order.discount_amount) > 0 && (
                    <div className="row-between text-crimson"><span>{t.discount}:</span><span className="num">-{fmtMoney(order.discount_amount, sym)}</span></div>
                  )}
                  {deliveryFee > 0 && (
                    <div className="row-between"><span>{isAr ? 'رسوم التوصيل:' : 'Delivery Fee:'}</span><span className="num">{fmtMoney(deliveryFee, sym)}</span></div>
                  )}
                  {hasTax && (
                    <div className="row-between">
                      <span>{isAr ? settings?.tax_name_ar : settings?.tax_name_en} ({order.tax_rate}%):</span>
                      <span className="num">{fmtMoney(order.tax_amount, sym)}</span>
                    </div>
                  )}
                  <div
                    className="row-between"
                    style={{ fontSize: 17, fontWeight: 800, paddingTop: 8, marginTop: 6, borderTop: '2px solid #1c1917' }}
                  >
                    <span>{t.grandTotal}:</span>
                    <span className="num">{fmtMoney(order.total_amount, sym)}</span>
                  </div>
                </div>
              </div>

              <div style={{ marginTop: 22, paddingTop: 10, borderTop: '1px solid #e7e5e4', textAlign: 'center', fontSize: 12, color: '#57534e' }}>
                {receiptFooter}
              </div>
            </div>
          )}
        </div>

        <div className="modal-footer no-print" style={{ flexWrap: 'wrap' }}>
          <button className="btn" onClick={onClose}>{t.close}</button>
          <a
            id="invoice-whatsapp-btn"
            className="btn"
            style={{ color: '#15803d', borderColor: '#86efac' }}
            href={buildWhatsAppOrderLink(order, settings, lang)}
            target="_blank"
            rel="noreferrer"
          >
            <MessageCircle size={15} />
            {isAr ? 'إرسال واتساب' : 'WhatsApp'}
          </a>
          <button
            id="invoice-pdf-btn"
            className="btn btn-emerald"
            disabled={exportingPdf}
            onClick={handleDownloadPdf}
          >
            <Download size={15} />
            {isAr ? 'تحميل PDF' : 'Download PDF'}
          </button>
          <button id="invoice-print-btn" className="btn btn-primary" onClick={handlePrint}>
            <Printer size={15} />
            {format === 'kitchen'
              ? kitchenGroups.length > 1
                ? isAr
                  ? `طباعة وتوزيع (${kitchenGroups.length} طابعات مطبخ)`
                  : `Print & Route (${kitchenGroups.length} Kitchen Printers)`
                : isAr
                  ? 'طباعة بون المطبخ'
                  : 'Print Kitchen Ticket'
              : t.print}{' '}
            {targetPrinter ? `(${targetPrinter})` : ''}
          </button>
        </div>
      </div>
    </div>
  );
}
