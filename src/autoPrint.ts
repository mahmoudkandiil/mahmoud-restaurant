import { fmtMoney } from './api';
import type { Lang } from './i18n';

export interface CustomerDisplayPayload {
  restaurantName: string;
  currencySymbol: string;
  items: Array<{ name_ar: string; name_en: string; quantity: number; price: number; notes?: string }>;
  subtotal: number;
  discount: number;
  deliveryFee: number;
  tax: number;
  grandTotal: number;
  status: 'browsing' | 'paid';
  lastOrderNo?: string;
  changeGiven?: number;
  updatedAt: number;
}

const DISPLAY_CHANNEL = 'mahmoud_customer_display';
const DISPLAY_STORAGE_KEY = 'mahmoud_customer_display_state';

export function broadcastCustomerDisplay(payload: CustomerDisplayPayload): void {
  try {
    localStorage.setItem(DISPLAY_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage quota
  }
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(DISPLAY_CHANNEL);
      ch.postMessage(payload);
      ch.close();
    }
  } catch {
    // ignore unsupported BroadcastChannel
  }
}

export function readLastCustomerDisplay(): CustomerDisplayPayload | null {
  try {
    const raw = localStorage.getItem(DISPLAY_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as CustomerDisplayPayload) : null;
  } catch {
    return null;
  }
}

function escapeHtml(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface KitchenStationGroup {
  key: string;
  stationId?: number | null;
  printerName: string;
  isDedicated: boolean;
  stationNamesAr: string[];
  stationNamesEn: string[];
  stationLabelAr: string;
  stationLabelEn: string;
  paperWidth: '58mm' | '80mm';
  copies: number;
  autoPrint: boolean;
  items: any[];
}

/**
 * Splits an order's items into independent Kitchen Station tickets based on:
 *  1. Dynamic Custom Commercial Sub-Printers (`station_id` from `kitchen_printers`, item override or category link)
 *  2. Legacy `category_printer_name` fallback
 *  3. Default `settings.kitchen_printer_name`
 */
export function groupItemsByKitchenStation(items: any[], settings?: any): KitchenStationGroup[] {
  const defaultKitchenPrinter = String(settings?.kitchen_printer_name || '').trim();
  const map = new Map<
    string,
    {
      key: string;
      stationId: number | null;
      printerName: string;
      isDedicated: boolean;
      customHeaderAr: string;
      customHeaderEn: string;
      paperWidth: '58mm' | '80mm';
      copies: number;
      autoPrint: boolean;
      arSet: Set<string>;
      enSet: Set<string>;
      items: any[];
    }
  >();

  // Expand any Combo Meal into its constituent station items
  const expandedItems: any[] = [];
  for (const it of items || []) {
    if (Array.isArray(it?.combo_components) && it.combo_components.length > 0) {
      for (const comp of it.combo_components) {
        expandedItems.push({
          id: `${it.id}-c-${comp.component_menu_item_id}`,
          item_name_ar: `${comp.item_name_ar} (ضمن: ${it.item_name_ar})`,
          item_name_en: `${comp.item_name_en} (Combo: ${it.item_name_en})`,
          quantity: Number(comp.quantity || 1),
          notes: it.notes || '',
          category_id: comp.category_id,
          category_name_ar: comp.category_name_ar,
          category_name_en: comp.category_name_en,
          category_printer_name: comp.category_printer_name,
          station_id: comp.station_id ?? null,
          station_name_ar: comp.station_name_ar || '',
          station_name_en: comp.station_name_en || '',
          station_header_ar: comp.station_header_ar || '',
          station_header_en: comp.station_header_en || '',
          station_device_name: comp.station_device_name || '',
          station_copies: comp.station_copies || 1,
          station_paper_width: comp.station_paper_width || '80mm',
          station_auto_print: comp.station_auto_print ?? 1,
        });
      }
    } else {
      expandedItems.push(it);
    }
  }

  for (const it of expandedItems) {
    const stationId = it?.station_id ? Number(it.station_id) : null;
    const customDevice = String(it?.station_device_name || '').trim();
    const dedicated = customDevice || String(it?.category_printer_name || '').trim();
    const printerName = dedicated || defaultKitchenPrinter;
    const key = stationId ? `station:${stationId}` : printerName || '__DEFAULT_KITCHEN__';
    let entry = map.get(key);
    if (!entry) {
      entry = {
        key,
        stationId,
        printerName,
        isDedicated: Boolean(stationId || dedicated),
        customHeaderAr: String(it?.station_header_ar || it?.station_name_ar || '').trim(),
        customHeaderEn: String(it?.station_header_en || it?.station_name_en || '').trim(),
        paperWidth: it?.station_paper_width === '58mm' ? '58mm' : '80mm',
        copies: Math.min(5, Math.max(1, Number(it?.station_copies || 1))),
        autoPrint: it?.station_auto_print === undefined ? true : Number(it.station_auto_print) !== 0,
        arSet: new Set<string>(),
        enSet: new Set<string>(),
        items: [],
      };
      map.set(key, entry);
    }
    if (stationId || dedicated) entry.isDedicated = true;
    const arName = String(it?.category_name_ar || '').trim();
    const enName = String(it?.category_name_en || '').trim();
    if (arName) entry.arSet.add(arName);
    if (enName) entry.enSet.add(enName);
    entry.items.push(it);
  }

  return Array.from(map.values()).map((g) => {
    const stationNamesAr = Array.from(g.arSet);
    const stationNamesEn = Array.from(g.enSet);
    return {
      key: g.key,
      stationId: g.stationId,
      printerName: g.printerName,
      isDedicated: g.isDedicated,
      stationNamesAr,
      stationNamesEn,
      stationLabelAr: g.customHeaderAr || (stationNamesAr.length ? stationNamesAr.join(' • ') : 'المطبخ العام'),
      stationLabelEn: g.customHeaderEn || (stationNamesEn.length ? stationNamesEn.join(' • ') : 'Main Kitchen'),
      paperWidth: g.paperWidth,
      copies: g.copies,
      autoPrint: g.autoPrint,
      items: g.items,
    };
  });
}

export function buildKitchenTicketHtml(
  order: any,
  itemsToPrint: any[],
  settings: any,
  options?: { isAddition?: boolean; stationName?: string; printerName?: string; tableLabel?: string; paperWidth?: '58mm' | '80mm' },
): string {
  const isAdd = Boolean(options?.isAddition);
  const paper = options?.paperWidth === '58mm' ? '58mm' : '80mm';
  const bodyW = paper === '58mm' ? '50mm' : '72mm';
  const title = isAdd ? '➕ إضافة أصناف للمطبخ' : '🍳 طلب مطبخ / KITCHEN TICKET';
  const orderTypeLabel =
    order.order_type === 'dine_in'
      ? `داخلي (طاولة ${options?.tableLabel || order.table_code || order.table_id || ''})`
      : order.order_type === 'delivery'
        ? `توصيل (${order.delivery_provider || 'مباشر'})`
        : 'سفري / Takeaway';

  const rowsHtml = itemsToPrint
    .map(
      (it) => `
      <div style="border-bottom:1px dashed #333;padding:8px 0;">
        <div style="display:flex;justify-content:space-between;align-items:baseline;font-size:${paper === '58mm' ? '14px' : '17px'};font-weight:800;">
          <span>${escapeHtml(it.item_name_ar || it.name_ar)}</span>
          <span style="font-size:${paper === '58mm' ? '16px' : '20px'};border:2px solid #000;padding:1px 8px;border-radius:6px;">×${Number(it.quantity)}</span>
        </div>
        ${
          it.notes
            ? `<div style="margin-top:4px;padding:4px 8px;background:#000;color:#fff;font-size:13px;font-weight:700;border-radius:4px;">★ ${escapeHtml(it.notes)}</div>`
            : ''
        }
      </div>`,
    )
    .join('');

  return `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><style>
    @page { size: ${paper} auto; margin: 3mm; }
    body { font-family: Tahoma, Arial, sans-serif; color: #000; background: #fff; margin: 0; padding: 6px; width: ${bodyW}; }
  </style></head><body>
    <div style="text-align:center;border-bottom:2px solid #000;padding-bottom:6px;margin-bottom:8px;">
      <div style="font-size:${paper === '58mm' ? '15px' : '18px'};font-weight:900;">${escapeHtml(title)}</div>
      ${
        options?.stationName
          ? `<div style="display:inline-block;margin-top:4px;padding:3px 10px;background:#000;color:#fff;font-size:${paper === '58mm' ? '13px' : '16px'};font-weight:900;border-radius:4px;">${escapeHtml(options.stationName)}</div>`
          : ''
      }
      ${
        options?.printerName
          ? `<div style="font-size:11px;font-weight:700;margin-top:3px;">الطابعة: ${escapeHtml(options.printerName)}</div>`
          : ''
      }
      <div style="font-size:12px;margin-top:3px;">${escapeHtml(settings?.restaurant_name_ar || 'Mahmoud restaurant')}</div>
    </div>
    <div style="display:flex;justify-content:space-between;font-size:13px;font-weight:800;margin-bottom:4px;">
      <span>رقم: ${escapeHtml(order.order_no)}</span>
      <span>${new Date().toLocaleTimeString('ar-SA', { hour: '2-digit', minute: '2-digit' })}</span>
    </div>
    <div style="font-size:13px;font-weight:700;padding:4px 6px;border:1px solid #000;border-radius:4px;margin-bottom:8px;">
      ${escapeHtml(orderTypeLabel)}
      ${order.status === 'open' ? ' — [غير مدفوعة بعد]' : ''}
    </div>
    ${rowsHtml}
    ${order.customer_name ? `<div style="margin-top:8px;font-size:13px;">العميل: ${escapeHtml(order.customer_name)}</div>` : ''}
  </body></html>`;
}

export function buildCustomerReceiptHtml(order: any, settings: any, lang: Lang): string {
  const isAr = lang === 'ar';
  const sym = isAr ? settings?.currency_symbol_ar : settings?.currency_symbol_en;
  const isB2b = Number(order?.is_b2b_invoice || 0) === 1;
  const taxEnabled = settings?.tax_enabled !== 0 && Number(order?.tax_rate || 0) > 0;
  const rows = (order.items || [])
    .map(
      (it: any) => `
      <tr>
        <td style="padding:4px 2px;border-bottom:1px dashed #ccc;">
          <div style="font-weight:700;">${escapeHtml(it.item_name_ar)}</div>
          ${it.notes ? `<div style="font-size:11px;color:#555;">${escapeHtml(it.notes)}</div>` : ''}
        </td>
        <td style="text-align:center;padding:4px 2px;border-bottom:1px dashed #ccc;">${Number(it.quantity)}</td>
        <td style="text-align:left;padding:4px 2px;border-bottom:1px dashed #ccc;">${fmtMoney(it.line_total, sym)}</td>
      </tr>`,
    )
    .join('');

  return `<!doctype html><html dir="${isAr ? 'rtl' : 'ltr'}" lang="${lang}"><head><meta charset="utf-8"><style>
    @page { size: ${isB2b ? 'A4' : '80mm auto'}; margin: 4mm; }
    body { font-family: Tahoma, Arial, sans-serif; color: #000; background: #fff; margin: 0; padding: 8px; width: ${isB2b ? '190mm' : '72mm'}; font-size: 12.5px; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  </style></head><body>
    <div style="text-align:center;border-bottom:2px solid #000;padding-bottom:6px;">
      <div style="font-size:16px;font-weight:900;">${escapeHtml(settings?.restaurant_name_ar || 'Mahmoud restaurant')}</div>
      <div style="font-size:12px;">${escapeHtml(settings?.restaurant_name_en || '')}</div>
      ${settings?.vat_number ? `<div style="font-size:11px;">الرقم الضريبي: ${escapeHtml(settings.vat_number)}</div>` : ''}
      <div style="font-size:13px;font-weight:800;margin-top:4px;">
        ${isB2b ? 'فاتورة ضريبية / Tax Invoice (B2B)' : taxEnabled ? 'فاتورة ضريبية مبسطة' : 'فاتورة مبيعات'}
      </div>
    </div>
    <div style="margin-top:6px;font-size:12px;">
      <div>رقم الفاتورة: <strong>${escapeHtml(order.order_no)}</strong></div>
      <div>التاريخ: ${escapeHtml(String(order.created_at || '').slice(0, 16).replace('T', ' '))}</div>
      ${order.buyer_company_name ? `<div>الشركة المشترية: <strong>${escapeHtml(order.buyer_company_name)}</strong></div>` : ''}
      ${order.buyer_vat_number ? `<div>الرقم الضريبي للمشتري: <strong>${escapeHtml(order.buyer_vat_number)}</strong></div>` : ''}
      ${order.buyer_cr_number ? `<div>السجل التجاري للمشتري: ${escapeHtml(order.buyer_cr_number)}</div>` : ''}
      ${order.buyer_address ? `<div>عنوان الشركة: ${escapeHtml(order.buyer_address)}</div>` : ''}
      ${order.customer_name && !order.buyer_company_name ? `<div>العميل: ${escapeHtml(order.customer_name)} ${order.customer_phone ? `(${escapeHtml(order.customer_phone)})` : ''}</div>` : ''}
    </div>
    <table>
      <thead><tr style="border-bottom:1px solid #000;">
        <th style="text-align:right;">الصنف</th>
        <th style="text-align:center;">الكمية</th>
        <th style="text-align:left;">المبلغ</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <div style="margin-top:8px;border-top:2px solid #000;padding-top:6px;">
      <div style="display:flex;justify-content:space-between;"><span>المجموع الصافي:</span><span>${fmtMoney(order.subtotal, sym)}</span></div>
      ${Number(order.discount_amount || 0) > 0 ? `<div style="display:flex;justify-content:space-between;"><span>الخصم:</span><span>-${fmtMoney(order.discount_amount, sym)}</span></div>` : ''}
      ${Number(order.delivery_fee || 0) > 0 ? `<div style="display:flex;justify-content:space-between;"><span>رسوم التوصيل:</span><span>${fmtMoney(order.delivery_fee, sym)}</span></div>` : ''}
      ${taxEnabled ? `<div style="display:flex;justify-content:space-between;"><span>الضريبة (${order.tax_rate}%):</span><span>${fmtMoney(order.tax_amount, sym)}</span></div>` : ''}
      <div style="display:flex;justify-content:space-between;font-size:15px;font-weight:900;margin-top:4px;"><span>الإجمالي:</span><span>${fmtMoney(order.total_amount, sym)}</span></div>
      ${order.is_credit_sale ? `<div style="margin-top:4px;font-weight:800;">الدفع: آجل على حساب العميل</div>` : ''}
    </div>
    ${order.qr_svg ? `<div style="text-align:center;margin-top:10px;">${order.qr_svg}</div>` : ''}
    <div style="text-align:center;margin-top:8px;font-size:11px;">${escapeHtml(settings?.receipt_footer_ar || '')}</div>
  </body></html>`;
}

/**
 * Prints each station group's separate Kitchen Ticket directly to its assigned sub-printer,
 * respecting custom paper width (58mm/80mm) and copies count.
 */
export async function dispatchKitchenTicketsToPrinters(
  order: any,
  settings: any,
  options?: { itemsOverride?: any[]; isAddition?: boolean; tableLabel?: string; onlyAutoPrint?: boolean },
): Promise<{ printed: number; groups: KitchenStationGroup[] }> {
  const items = options?.itemsOverride?.length ? options.itemsOverride : order?.items || [];
  const groups = groupItemsByKitchenStation(items, settings);
  if (!groups.length) return { printed: 0, groups: [] };

  let printed = 0;
  for (const grp of groups) {
    if (options?.onlyAutoPrint && !grp.autoPrint) continue;
    const html = buildKitchenTicketHtml(order, grp.items, settings, {
      isAddition: options?.isAddition,
      stationName: grp.stationLabelAr,
      printerName: grp.printerName,
      tableLabel: options?.tableLabel,
      paperWidth: grp.paperWidth,
    });
    if (window.laserDesktop?.printHtml) {
      const copies = Math.min(5, Math.max(1, grp.copies || 1));
      for (let c = 0; c < copies; c++) {
        await window.laserDesktop.printHtml({
          html,
          printerName: grp.printerName || undefined,
          silent: Boolean(grp.printerName),
        });
        printed++;
      }
    }
  }
  return { printed, groups };
}

export async function triggerAutoKitchenPrint(
  order: any,
  settings: any,
  options?: { itemsOverride?: any[]; isAddition?: boolean; tableLabel?: string },
): Promise<{ printed: number; groups: KitchenStationGroup[] }> {
  const items = options?.itemsOverride?.length ? options.itemsOverride : order?.items || [];
  const groups = groupItemsByKitchenStation(items, settings);
  if (!settings || Number(settings.auto_print_kitchen || 0) !== 1) {
    return { printed: 0, groups };
  }
  if (!groups.length) return { printed: 0, groups: [] };
  return dispatchKitchenTicketsToPrinters(order, settings, { ...options, onlyAutoPrint: true });
}

/**
 * Automatically prints Customer Receipt when auto_print_receipt is ON in Settings,
 * and kicks Cash Drawer if paying Cash and open_cash_drawer is ON.
 */
export async function triggerAutoReceiptAndDrawer(
  order: any,
  settings: any,
  lang: Lang,
): Promise<{ receiptPrinted: boolean; drawerOpened: boolean }> {
  let receiptPrinted = false;
  let drawerOpened = false;

  if (settings && Number(settings.auto_print_receipt || 0) === 1 && window.laserDesktop?.printHtml) {
    const html = buildCustomerReceiptHtml(order, settings, lang);
    const printer = String(settings.printer_name || '').trim();
    await window.laserDesktop.printHtml({ html, printerName: printer || undefined, silent: Boolean(printer) });
    receiptPrinted = true;
  }

  if (
    settings &&
    Number(settings.open_cash_drawer || 0) === 1 &&
    Number(order?.cash_paid || 0) > 0 &&
    window.laserDesktop?.openCashDrawer
  ) {
    await window.laserDesktop.openCashDrawer({ printerName: String(settings.printer_name || '').trim() });
    drawerOpened = true;
  }

  return { receiptPrinted, drawerOpened };
}

export function buildWhatsAppOrderLink(order: any, settings: any, lang: Lang): string {
  const isAr = lang === 'ar';
  const sym = isAr ? settings?.currency_symbol_ar : settings?.currency_symbol_en;
  const phone = String(order?.customer_phone || '').replace(/[^\d]/g, '');
  const lines = [
    `*${settings?.restaurant_name_ar || 'Mahmoud restaurant'}*`,
    `${isAr ? 'فاتورة رقم' : 'Invoice'}: ${order.order_no}`,
    order.buyer_company_name ? `${isAr ? 'الشركة' : 'Company'}: ${order.buyer_company_name}` : '',
    ...(order.items || []).map(
      (it: any) => `• ${it.item_name_ar} ×${it.quantity} = ${fmtMoney(it.line_total, sym)}`,
    ),
    `${isAr ? 'الإجمالي' : 'Total'}: *${fmtMoney(order.total_amount, sym)}*`,
    isAr ? 'شكراً لتعاملكم معنا!' : 'Thank you!',
  ].filter(Boolean);
  const text = encodeURIComponent(lines.join('\n'));
  return phone ? `https://wa.me/${phone}?text=${text}` : `https://wa.me/?text=${text}`;
}
