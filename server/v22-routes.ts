import type { Express, Request, Response } from 'express';
import * as XLSX from 'xlsx';
import type { SqliteStore } from './db.js';
import type { RestaurantSettings } from './types.js';
import { generateSeqNo, getVatReport, nowIso, postJournalEntry, round2, todayIso } from './accounting.js';
import { generateQrSvg, generateZatcaTlvBase64 } from './zatca.js';
import { findUserByPin } from './auth.js';

export function logAudit(
  store: SqliteStore,
  entry: {
    user_id?: number | null;
    user_name?: string;
    action: string;
    entity_type?: string;
    entity_id?: string | number;
    amount?: number;
    details?: string;
  },
): void {
  try {
    let userName = String(entry.user_name || '').trim();
    if (!userName && entry.user_id) {
      const u = store.get<{ name_ar: string }>('SELECT name_ar FROM users WHERE id = ?', [Number(entry.user_id)]);
      if (u) userName = u.name_ar;
    }
    store.run(
      `INSERT INTO audit_logs (user_id, user_name, action, entity_type, entity_id, amount, details, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        entry.user_id ?? null,
        userName || 'System',
        entry.action,
        entry.entity_type || '',
        entry.entity_id !== undefined ? String(entry.entity_id) : '',
        round2(Number(entry.amount || 0)),
        entry.details || '',
        nowIso(),
      ],
    );
  } catch {
    // audit logging must never crash a core business transaction
  }
}

export function verifyManagerPin(store: SqliteStore, pin: unknown): { id: number; name_ar: string; role: string } | null {
  const cleanPin = String(pin || '').trim();
  if (!cleanPin) return null;
  const user = findUserByPin(store, cleanPin);
  if (!user || !['admin', 'accountant'].includes(user.role)) return null;
  return { id: user.id, name_ar: user.name_ar, role: user.role };
}

export function recomputeOpenOrderTotals(store: SqliteStore, orderId: number): void {
  const order = store.get<Record<string, unknown>>('SELECT * FROM orders WHERE id = ?', [orderId]);
  if (!order) return;
  const settings = store.get<RestaurantSettings>('SELECT * FROM settings WHERE id = 1')!;
  const rawItemsSum = round2(
    Number(
      store.get<{ s: number }>('SELECT COALESCE(SUM(line_total), 0) AS s FROM order_items WHERE order_id = ?', [orderId])?.s || 0,
    ),
  );
  const taxRate = settings.tax_enabled !== 0 ? Number(settings.tax_rate || 0) : 0;
  const prevTaxRate = Number(order.tax_rate || 0);
  const inclusive = !!settings.tax_inclusive && taxRate > 0;
  const prevDiscountNet = Number(order.discount_amount || 0);
  const discountGross = inclusive ? round2(prevDiscountNet * (1 + prevTaxRate / 100)) : prevDiscountNet;
  const prevFeeNet = Number(order.delivery_fee || 0);
  const feeInput = inclusive ? round2(prevFeeNet * (1 + prevTaxRate / 100)) : prevFeeNet;

  let subtotalNet = 0;
  let discountNet = 0;
  let deliveryFeeNet = 0;
  let taxAmount = 0;
  let totalAmount = 0;

  if (taxRate <= 0) {
    subtotalNet = rawItemsSum;
    discountNet = Math.min(subtotalNet, discountGross);
    deliveryFeeNet = feeInput;
    totalAmount = round2(subtotalNet - discountNet + deliveryFeeNet);
  } else if (inclusive) {
    const afterDiscountInc = Math.max(0, round2(rawItemsSum - discountGross));
    totalAmount = round2(afterDiscountInc + feeInput);
    subtotalNet = round2(rawItemsSum / (1 + taxRate / 100));
    const netItemsAfterDiscount = round2(afterDiscountInc / (1 + taxRate / 100));
    discountNet = round2(Math.max(0, subtotalNet - netItemsAfterDiscount));
    deliveryFeeNet = round2(feeInput / (1 + taxRate / 100));
    taxAmount = round2(totalAmount - netItemsAfterDiscount - deliveryFeeNet);
  } else {
    subtotalNet = rawItemsSum;
    discountNet = Math.min(subtotalNet, discountGross);
    deliveryFeeNet = feeInput;
    const taxableBase = round2(subtotalNet - discountNet + deliveryFeeNet);
    taxAmount = round2((taxableBase * taxRate) / 100);
    totalAmount = round2(taxableBase + taxAmount);
  }

  store.run(
    `UPDATE orders SET subtotal = ?, discount_amount = ?, delivery_fee = ?, tax_rate = ?, tax_amount = ?, total_amount = ?
     WHERE id = ?`,
    [subtotalNet, discountNet, deliveryFeeNet, taxRate, taxAmount, totalAmount, orderId],
  );
}

export function registerV22Routes(app: Express, store: SqliteStore): void {
  // ============================================================
  // 1. MENU ITEM MODIFIERS & SIZES (الأحجام والإضافات)
  // ============================================================
  app.get('/api/menu/items/:id/modifiers', (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const rows = store.all(
      'SELECT * FROM menu_item_modifiers WHERE menu_item_id = ? ORDER BY is_size DESC, id ASC',
      [id],
    );
    res.json(rows);
  });

  app.put('/api/menu/items/:id/modifiers', (req: Request, res: Response) => {
    try {
      const id = Number(req.params.id);
      const modifiers: Array<{
        group_name_ar?: string;
        group_name_en?: string;
        option_name_ar: string;
        option_name_en?: string;
        price_delta?: number;
        is_size?: boolean | number;
      }> = Array.isArray(req.body?.modifiers) ? req.body.modifiers : [];

      store.transaction(() => {
        store.run('DELETE FROM menu_item_modifiers WHERE menu_item_id = ?', [id]);
        for (const m of modifiers) {
          const optAr = String(m.option_name_ar || '').trim();
          if (!optAr) continue;
          const isSize = m.is_size ? 1 : 0;
          store.run(
            `INSERT INTO menu_item_modifiers (menu_item_id, group_name_ar, group_name_en, option_name_ar, option_name_en, price_delta, is_size)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
              id,
              String(m.group_name_ar || (isSize ? 'الحجم' : 'إضافات')).trim(),
              String(m.group_name_en || (isSize ? 'Size' : 'Extras')).trim(),
              optAr,
              String(m.option_name_en || optAr).trim(),
              round2(Number(m.price_delta || 0)),
              isSize,
            ],
          );
        }
      });
      res.json(
        store.all('SELECT * FROM menu_item_modifiers WHERE menu_item_id = ? ORDER BY is_size DESC, id ASC', [id]),
      );
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // ============================================================
  // 2. OPEN-ORDER ITEM EDIT / VOID (Manager PIN Protected)
  // ============================================================
  app.patch('/api/orders/:id/items/:itemId', (req: Request, res: Response) => {
    try {
      const orderId = Number(req.params.id);
      const itemId = Number(req.params.itemId);
      const b = req.body || {};
      const manager = verifyManagerPin(store, b.manager_pin);
      if (!manager) {
        res.status(403).json({ error: 'يتطلب رقم PIN صحيح للمدير أو المحاسب / Valid Manager PIN required' });
        return;
      }
      const order = store.get<Record<string, unknown>>('SELECT * FROM orders WHERE id = ?', [orderId]);
      if (!order || order.status !== 'open') {
        res.status(400).json({ error: 'الفاتورة غير مفتوحة / Order is not open' });
        return;
      }
      const item = store.get<Record<string, unknown>>(
        'SELECT * FROM order_items WHERE id = ? AND order_id = ?',
        [itemId, orderId],
      );
      if (!item) {
        res.status(404).json({ error: 'Order item not found' });
        return;
      }
      const nextQty = Number(b.quantity ?? item.quantity);
      const reason = String(b.reason || '').trim();
      store.transaction(() => {
        if (nextQty <= 0) {
          store.run('DELETE FROM order_items WHERE id = ?', [itemId]);
        } else {
          store.run('UPDATE order_items SET quantity = ?, line_total = ? WHERE id = ?', [
            nextQty,
            round2(Number(item.unit_price) * nextQty),
            itemId,
          ]);
        }
        const remaining = Number(
          store.get<{ c: number }>('SELECT COUNT(*) AS c FROM order_items WHERE order_id = ?', [orderId])?.c || 0,
        );
        if (remaining === 0) {
          store.run("UPDATE orders SET status = 'void', total_amount = 0, subtotal = 0, tax_amount = 0 WHERE id = ?", [orderId]);
          if (order.table_id) {
            store.run("UPDATE dining_tables SET status = 'available', active_order_id = NULL WHERE id = ?", [
              Number(order.table_id),
            ]);
          }
        } else {
          recomputeOpenOrderTotals(store, orderId);
        }
        logAudit(store, {
          user_id: manager.id,
          user_name: manager.name_ar,
          action: nextQty <= 0 ? 'void_order_item' : 'edit_order_item',
          entity_type: 'order',
          entity_id: String(order.order_no),
          amount: Number(item.line_total || 0),
          details: `${item.item_name_ar}: ${item.quantity} -> ${nextQty}${reason ? ` (${reason})` : ''}`,
        });
      });
      const updated = store.get<Record<string, unknown>>('SELECT * FROM orders WHERE id = ?', [orderId]);
      const items = store.all('SELECT * FROM order_items WHERE order_id = ?', [orderId]);
      res.json({ ...updated, items });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/orders/:id/items/:itemId', (req: Request, res: Response) => {
    try {
      const orderId = Number(req.params.id);
      const itemId = Number(req.params.itemId);
      const b = req.body || {};
      const manager = verifyManagerPin(store, b.manager_pin);
      if (!manager) {
        res.status(403).json({ error: 'يتطلب رقم PIN صحيح للمدير أو المحاسب / Valid Manager PIN required' });
        return;
      }
      const order = store.get<Record<string, unknown>>('SELECT * FROM orders WHERE id = ?', [orderId]);
      if (!order || order.status !== 'open') {
        res.status(400).json({ error: 'الفاتورة غير مفتوحة / Order is not open' });
        return;
      }
      const item = store.get<Record<string, unknown>>(
        'SELECT * FROM order_items WHERE id = ? AND order_id = ?',
        [itemId, orderId],
      );
      if (!item) {
        res.status(404).json({ error: 'Order item not found' });
        return;
      }
      const reason = String(b.reason || 'إلغاء صنف').trim();
      store.transaction(() => {
        store.run('DELETE FROM order_items WHERE id = ?', [itemId]);
        const remaining = Number(
          store.get<{ c: number }>('SELECT COUNT(*) AS c FROM order_items WHERE order_id = ?', [orderId])?.c || 0,
        );
        if (remaining === 0) {
          store.run("UPDATE orders SET status = 'void', total_amount = 0, subtotal = 0, tax_amount = 0 WHERE id = ?", [orderId]);
          if (order.table_id) {
            store.run("UPDATE dining_tables SET status = 'available', active_order_id = NULL WHERE id = ?", [
              Number(order.table_id),
            ]);
          }
        } else {
          recomputeOpenOrderTotals(store, orderId);
        }
        logAudit(store, {
          user_id: manager.id,
          user_name: manager.name_ar,
          action: 'void_order_item',
          entity_type: 'order',
          entity_id: String(order.order_no),
          amount: Number(item.line_total || 0),
          details: `إلغاء ${item.quantity}x ${item.item_name_ar} — السبب: ${reason}`,
        });
      });
      const updated = store.get<Record<string, unknown>>('SELECT * FROM orders WHERE id = ?', [orderId]);
      const items = store.all('SELECT * FROM order_items WHERE order_id = ?', [orderId]);
      res.json({ ...updated, items });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // ============================================================
  // 3. TABLE TRANSFER, TABLE MERGE & SPLIT BILL
  // ============================================================
  app.post('/api/tables/transfer', (req: Request, res: Response) => {
    try {
      const fromId = Number(req.body?.from_table_id);
      const toId = Number(req.body?.to_table_id);
      if (!fromId || !toId || fromId === toId) {
        res.status(400).json({ error: 'يرجى اختيار طاولتين مختلفتين / Select two different tables' });
        return;
      }
      const fromTable = store.get<Record<string, unknown>>('SELECT * FROM dining_tables WHERE id = ?', [fromId]);
      const toTable = store.get<Record<string, unknown>>('SELECT * FROM dining_tables WHERE id = ?', [toId]);
      if (!fromTable || !toTable) {
        res.status(404).json({ error: 'Table not found' });
        return;
      }
      if (fromTable.status !== 'occupied' || !fromTable.active_order_id) {
        res.status(400).json({ error: 'الطاولة المصدر لا تحتوي على طلب مفتوح / Source table has no open order' });
        return;
      }
      if (toTable.status === 'occupied') {
        res.status(400).json({ error: 'الطاولة الهدف مشغولة — استخدم الدمج بدلاً من النقل / Target table is occupied; use Merge instead' });
        return;
      }
      const orderId = Number(fromTable.active_order_id);
      store.transaction(() => {
        store.run('UPDATE orders SET table_id = ? WHERE id = ?', [toId, orderId]);
        store.run("UPDATE dining_tables SET status = 'available', active_order_id = NULL WHERE id = ?", [fromId]);
        store.run("UPDATE dining_tables SET status = 'occupied', active_order_id = ? WHERE id = ?", [orderId, toId]);
        logAudit(store, {
          user_id: req.body?.user_id ? Number(req.body.user_id) : null,
          action: 'table_transfer',
          entity_type: 'table',
          entity_id: `${fromTable.code}->${toTable.code}`,
          details: `نقل طلب الطاولة ${fromTable.code} إلى ${toTable.code}`,
        });
      });
      res.json({ ok: true, order_id: orderId, from_table_id: fromId, to_table_id: toId });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/tables/merge', (req: Request, res: Response) => {
    try {
      const sourceId = Number(req.body?.source_table_id);
      const targetId = Number(req.body?.target_table_id);
      if (!sourceId || !targetId || sourceId === targetId) {
        res.status(400).json({ error: 'يرجى اختيار طاولتين مختلفتين للدمج / Select two different occupied tables' });
        return;
      }
      const srcTable = store.get<Record<string, unknown>>('SELECT * FROM dining_tables WHERE id = ?', [sourceId]);
      const dstTable = store.get<Record<string, unknown>>('SELECT * FROM dining_tables WHERE id = ?', [targetId]);
      if (!srcTable || !dstTable) {
        res.status(404).json({ error: 'Table not found' });
        return;
      }
      if (!srcTable.active_order_id || !dstTable.active_order_id) {
        res.status(400).json({ error: 'يجب أن تحتوي كلتا الطاولتين على طلب مفتوح للدمج / Both tables must have open orders' });
        return;
      }
      const srcOrderId = Number(srcTable.active_order_id);
      const dstOrderId = Number(dstTable.active_order_id);
      const srcOrder = store.get<Record<string, unknown>>('SELECT * FROM orders WHERE id = ?', [srcOrderId]);
      const dstOrder = store.get<Record<string, unknown>>('SELECT * FROM orders WHERE id = ?', [dstOrderId]);

      store.transaction(() => {
        store.run('UPDATE order_items SET order_id = ? WHERE order_id = ?', [dstOrderId, srcOrderId]);
        store.run(
          "UPDATE orders SET status = 'void', subtotal = 0, tax_amount = 0, total_amount = 0, notes = ? WHERE id = ?",
          [`مدمجة في ${dstOrder?.order_no || dstOrderId}`, srcOrderId],
        );
        store.run("UPDATE dining_tables SET status = 'available', active_order_id = NULL WHERE id = ?", [sourceId]);
        recomputeOpenOrderTotals(store, dstOrderId);
        logAudit(store, {
          user_id: req.body?.user_id ? Number(req.body.user_id) : null,
          action: 'table_merge',
          entity_type: 'table',
          entity_id: `${srcTable.code}+${dstTable.code}`,
          details: `دمج فاتورة ${srcOrder?.order_no} (${srcTable.code}) في ${dstOrder?.order_no} (${dstTable.code})`,
        });
      });
      const merged = store.get<Record<string, unknown>>('SELECT * FROM orders WHERE id = ?', [dstOrderId]);
      const items = store.all('SELECT * FROM order_items WHERE order_id = ?', [dstOrderId]);
      res.json({ ok: true, order: { ...merged, items } });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Split selected order items off an open table order into a new paid invoice
  app.post('/api/orders/:id/split', async (req: Request, res: Response) => {
    try {
      const orderId = Number(req.params.id);
      const b = req.body || {};
      const itemIds: number[] = Array.isArray(b.item_ids) ? b.item_ids.map(Number).filter(Boolean) : [];
      const openShift = store.get<Record<string, unknown>>("SELECT * FROM shifts WHERE status = 'open' ORDER BY id DESC LIMIT 1");
      if (!openShift) {
        res.status(400).json({ error: 'لا يمكن البيع قبل فتح وردية — يرجى فتح وردية أولاً / Open a shift before selling' });
        return;
      }
      const order = store.get<Record<string, unknown>>('SELECT * FROM orders WHERE id = ?', [orderId]);
      if (!order || order.status !== 'open') {
        res.status(400).json({ error: 'الفاتورة غير مفتوحة / Order must be open to split' });
        return;
      }
      const allItems = store.all<Record<string, unknown>>('SELECT * FROM order_items WHERE order_id = ?', [orderId]);
      if (allItems.length < 2) {
        res.status(400).json({ error: 'يجب أن تحتوي الفاتورة على صنفين على الأقل للتقسيم / Need at least 2 items to split' });
        return;
      }
      const selected = allItems.filter((it) => itemIds.includes(Number(it.id)));
      if (!selected.length || selected.length === allItems.length) {
        res.status(400).json({ error: 'اختر بعض الأصناف فقط للتقسيم (وليس كل الفاتورة) / Select a subset of items to split' });
        return;
      }

      const settings = store.get<RestaurantSettings>('SELECT * FROM settings WHERE id = 1')!;
      const paymentMethod: 'cash' | 'card' = b.payment_method === 'card' ? 'card' : 'cash';

      const splitOrderId = store.transaction(() => {
        const rawSum = round2(selected.reduce((s, it) => s + Number(it.line_total || 0), 0));
        const taxRate = settings.tax_enabled !== 0 ? Number(settings.tax_rate || 0) : 0;
        let subtotalNet = rawSum;
        let taxAmount = 0;
        let totalAmount = rawSum;
        if (taxRate > 0 && settings.tax_inclusive) {
          subtotalNet = round2(rawSum / (1 + taxRate / 100));
          taxAmount = round2(rawSum - subtotalNet);
          totalAmount = rawSum;
        } else if (taxRate > 0) {
          taxAmount = round2((rawSum * taxRate) / 100);
          totalAmount = round2(rawSum + taxAmount);
        }

        const now = nowIso();
        const orderNo = generateSeqNo(store, 'orders', 'order_no', 'INV');
        const cashPaid = paymentMethod === 'cash' ? totalAmount : 0;
        const cardPaid = paymentMethod === 'card' ? totalAmount : 0;
        const changeGiven = paymentMethod === 'cash' ? round2(Math.max(0, Number(b.cash_tendered ?? totalAmount) - totalAmount)) : 0;
        const zatcaQr =
          settings.tax_enabled !== 0 && settings.enable_zatca_qr
            ? generateZatcaTlvBase64({
                sellerName: settings.restaurant_name_ar,
                vatNumber: settings.vat_number,
                timestamp: now,
                invoiceTotal: totalAmount,
                vatTotal: taxAmount,
              })
            : '';

        const ins = store.run(
          `INSERT INTO orders (
            order_no, order_type, table_id, shift_id, cashier_id, customer_name,
            status, kitchen_status, subtotal, discount_amount, delivery_fee, tax_rate, tax_amount, total_amount, cogs_amount,
            payment_method, cash_paid, card_paid, delivery_paid, change_given, zatca_qr_tlv, notes, created_at, paid_at
          ) VALUES (?, 'dine_in', ?, ?, ?, ?, 'paid', 'served', ?, 0, 0, ?, ?, ?, 0, ?, ?, ?, 0, ?, ?, ?, ?, ?)`,
          [
            orderNo,
            order.table_id ? Number(order.table_id) : null,
            Number(openShift.id),
            order.cashier_id ? Number(order.cashier_id) : null,
            String(order.customer_name || ''),
            subtotalNet,
            taxRate,
            taxAmount,
            totalAmount,
            paymentMethod,
            cashPaid,
            cardPaid,
            changeGiven,
            zatcaQr,
            `تقسيم من فاتورة ${order.order_no}`,
            now,
            now,
          ],
        );
        const newId = ins.lastInsertRowid;

        // Move selected items to the new paid invoice and deduct recipe COGS
        let totalCogs = 0;
        for (const it of selected) {
          store.run('UPDATE order_items SET order_id = ? WHERE id = ?', [newId, Number(it.id)]);
          const recs = store.all<{ inventory_item_id: number; quantity_required: number; avg_cost: number }>(
            `SELECT r.inventory_item_id, r.quantity_required, i.avg_cost
             FROM recipes r JOIN inventory_items i ON i.id = r.inventory_item_id
             WHERE r.menu_item_id = ?`,
            [Number(it.menu_item_id)],
          );
          for (const rc of recs) {
            const qtyUsed = round2(rc.quantity_required * Number(it.quantity));
            const costUsed = round2(qtyUsed * rc.avg_cost);
            totalCogs = round2(totalCogs + costUsed);
            store.run(
              `UPDATE inventory_items SET quantity = MAX(0, ROUND(quantity - ?, 4)), updated_at = datetime('now') WHERE id = ?`,
              [qtyUsed, rc.inventory_item_id],
            );
            store.run(
              `INSERT INTO stock_movements (inventory_item_id, movement_type, quantity_delta, unit_cost, total_cost, reference_type, reference_id, notes)
               VALUES (?, 'sale', ?, ?, ?, 'order', ?, ?)`,
              [rc.inventory_item_id, -qtyUsed, rc.avg_cost, costUsed, String(newId), `تقسيم فاتورة ${orderNo}`],
            );
          }
        }
        store.run('UPDATE orders SET cogs_amount = ? WHERE id = ?', [totalCogs, newId]);

        const lines: Array<{ account_code: string; debit: number; credit: number; memo: string }> = [];
        if (cashPaid > 0) lines.push({ account_code: '1101', debit: cashPaid, credit: 0, memo: `تحصيل نقدي ${orderNo}` });
        if (cardPaid > 0) lines.push({ account_code: '1102', debit: cardPaid, credit: 0, memo: `تحصيل بطاقة ${orderNo}` });
        if (subtotalNet > 0) lines.push({ account_code: '4101', debit: 0, credit: subtotalNet, memo: `إيراد تقسيم ${orderNo}` });
        if (taxAmount > 0) lines.push({ account_code: '2102', debit: 0, credit: taxAmount, memo: `ضريبة مخرجات ${taxRate}%` });
        if (totalCogs > 0) {
          lines.push({ account_code: '5101', debit: totalCogs, credit: 0, memo: `تكلفة مبيعات ${orderNo}` });
          lines.push({ account_code: '1201', debit: 0, credit: totalCogs, memo: `صرف مخزون ${orderNo}` });
        }
        postJournalEntry(store, {
          entry_date: todayIso(),
          description_ar: `تقسيم فاتورة طاولة ${orderNo}`,
          description_en: `Split Table Invoice ${orderNo}`,
          reference_type: 'order',
          reference_id: newId,
          lines,
        });

        // Recompute remaining original open order
        recomputeOpenOrderTotals(store, orderId);
        logAudit(store, {
          action: 'split_bill',
          entity_type: 'order',
          entity_id: String(orderNo),
          amount: totalAmount,
          details: `تقسيم ${selected.length} أصناف من ${order.order_no} إلى ${orderNo}`,
        });
        return newId;
      });

      const splitOrd = store.get<Record<string, unknown>>('SELECT * FROM orders WHERE id = ?', [splitOrderId]);
      const splitItems = store.all('SELECT * FROM order_items WHERE order_id = ?', [splitOrderId]);
      const qrSvg = splitOrd?.zatca_qr_tlv ? await generateQrSvg(String(splitOrd.zatca_qr_tlv)) : '';
      res.status(201).json({ ...splitOrd, items: splitItems, qr_svg: qrSvg });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // ============================================================
  // 4. CUSTOMER CREDIT STATEMENTS & RECEIPT VOUCHERS (الآجل وسندات القبض)
  // ============================================================
  app.get('/api/customers/:id/statement', (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const customer = store.get<Record<string, unknown>>('SELECT * FROM customers WHERE id = ?', [id]);
    if (!customer) {
      res.status(404).json({ error: 'Customer not found' });
      return;
    }
    const orders = store.all(
      `SELECT id, order_no, created_at, total_amount, credit_paid, is_credit_sale, is_b2b_invoice, status, payment_method
       FROM orders
       WHERE customer_id = ? OR (customer_phone != '' AND customer_phone = ?)
       ORDER BY id DESC LIMIT 100`,
      [id, String(customer.phone || '')],
    );
    const payments = store.all(
      'SELECT * FROM customer_payments WHERE customer_id = ? ORDER BY id DESC LIMIT 100',
      [id],
    );
    res.json({ customer, orders, payments });
  });

  app.post('/api/customers/:id/pay-balance', (req: Request, res: Response) => {
    try {
      const id = Number(req.params.id);
      const customer = store.get<Record<string, unknown>>('SELECT * FROM customers WHERE id = ?', [id]);
      if (!customer) {
        res.status(404).json({ error: 'Customer not found' });
        return;
      }
      const amount = round2(Number(req.body?.amount || 0));
      if (!Number.isFinite(amount) || amount <= 0) {
        res.status(400).json({ error: 'يرجى إدخال مبلغ صحيح / Enter a valid payment amount' });
        return;
      }
      const method = req.body?.payment_method === 'bank' ? 'bank' : 'cash';
      const notes = String(req.body?.notes || '').trim();
      const userId = req.body?.user_id ? Number(req.body.user_id) : null;

      const voucher = store.transaction(() => {
        const voucherNo = generateSeqNo(store, 'customer_payments', 'voucher_no', 'RV');
        const r = store.run(
          `INSERT INTO customer_payments (voucher_no, customer_id, amount, payment_method, notes, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [voucherNo, id, amount, method, notes, userId, nowIso()],
        );
        const nextBalance = round2(Math.max(0, Number(customer.credit_balance || 0) - amount));
        store.run('UPDATE customers SET credit_balance = ? WHERE id = ?', [nextBalance, id]);

        const debitAcct = method === 'cash' ? '1101' : '1102';
        postJournalEntry(store, {
          entry_date: todayIso(),
          description_ar: `سند قبض عميل آجل ${voucherNo} — ${customer.name}`,
          description_en: `Customer Credit Receipt ${voucherNo} — ${customer.name}`,
          reference_type: 'customer_payment',
          reference_id: r.lastInsertRowid,
          created_by: userId,
          lines: [
            { account_code: debitAcct, debit: amount, credit: 0, memo: method === 'cash' ? 'تحصيل نقدي' : 'تحويل بنكي' },
            { account_code: '1105', debit: 0, credit: amount, memo: `سداد ذمة ${customer.name}` },
          ],
        });
        logAudit(store, {
          user_id: userId,
          action: 'customer_credit_payment',
          entity_type: 'customer',
          entity_id: String(voucherNo),
          amount,
          details: `سند قبض من ${customer.name} (${method})`,
        });
        return store.get('SELECT * FROM customer_payments WHERE id = ?', [r.lastInsertRowid]);
      });

      const updatedCustomer = store.get('SELECT * FROM customers WHERE id = ?', [id]);
      res.status(201).json({ voucher, customer: updatedCustomer });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // ============================================================
  // 5. PROMO COUPONS (كوبونات الخصم)
  // ============================================================
  app.get('/api/coupons', (_req, res) => {
    res.json(store.all('SELECT * FROM coupons ORDER BY id DESC'));
  });

  app.post('/api/coupons', (req: Request, res: Response) => {
    try {
      const b = req.body || {};
      const code = String(b.code || '').trim().toUpperCase();
      const value = round2(Number(b.discount_value || 0));
      if (!code || value <= 0) {
        res.status(400).json({ error: 'يرجى إدخال كود الكوبون وقيمة الخصم / Code and discount value required' });
        return;
      }
      const type = b.discount_type === 'fixed' ? 'fixed' : 'percent';
      const minOrder = round2(Math.max(0, Number(b.min_order || 0)));
      const expiresAt = String(b.expires_at || '').trim();
      const r = store.run(
        `INSERT INTO coupons (code, discount_type, discount_value, min_order, is_active, expires_at)
         VALUES (?, ?, ?, ?, 1, ?)`,
        [code, type, value, minOrder, expiresAt],
      );
      res.status(201).json(store.get('SELECT * FROM coupons WHERE id = ?', [r.lastInsertRowid]));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/coupons/:id', (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const cur = store.get<Record<string, unknown>>('SELECT * FROM coupons WHERE id = ?', [id]);
    if (!cur) {
      res.status(404).json({ error: 'Coupon not found' });
      return;
    }
    const b = req.body || {};
    store.run(
      'UPDATE coupons SET is_active = ?, discount_value = ?, min_order = ?, expires_at = ? WHERE id = ?',
      [
        b.is_active !== undefined ? (b.is_active ? 1 : 0) : Number(cur.is_active),
        b.discount_value !== undefined ? round2(Number(b.discount_value)) : Number(cur.discount_value),
        b.min_order !== undefined ? round2(Number(b.min_order)) : Number(cur.min_order),
        b.expires_at !== undefined ? String(b.expires_at) : String(cur.expires_at || ''),
        id,
      ],
    );
    res.json(store.get('SELECT * FROM coupons WHERE id = ?', [id]));
  });

  app.delete('/api/coupons/:id', (req: Request, res: Response) => {
    store.run('DELETE FROM coupons WHERE id = ?', [Number(req.params.id)]);
    res.json({ ok: true });
  });

  app.post('/api/coupons/validate', (req: Request, res: Response) => {
    const code = String(req.body?.code || '').trim().toUpperCase();
    const orderTotal = Number(req.body?.order_total || 0);
    const coupon = store.get<Record<string, unknown>>(
      'SELECT * FROM coupons WHERE UPPER(code) = ? AND is_active = 1',
      [code],
    );
    if (!coupon) {
      res.status(404).json({ error: 'كوبون الخصم غير صالح أو متوقف / Invalid or inactive coupon' });
      return;
    }
    const exp = String(coupon.expires_at || '').trim();
    if (exp && exp < todayIso()) {
      res.status(400).json({ error: 'انتهت صلاحية هذا الكوبون / Coupon has expired' });
      return;
    }
    const minOrder = Number(coupon.min_order || 0);
    if (minOrder > 0 && orderTotal < minOrder) {
      res.status(400).json({ error: `الحد الأدنى للطلب هو ${minOrder} / Minimum order is ${minOrder}` });
      return;
    }
    res.json({ ok: true, coupon });
  });

  // ============================================================
  // 6. PHYSICAL INVENTORY STOCKTAKE & EXPIRY ALERTS (جرد المخزون والصلاحية)
  // ============================================================
  app.get('/api/inventory/alerts', (_req, res) => {
    const today = todayIso();
    const soonDate = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
    const items = store.all<Record<string, unknown>>('SELECT * FROM inventory_items ORDER BY name_ar ASC');
    const lowStock = items.filter((i) => Number(i.quantity) <= Number(i.reorder_level));
    const expired = items.filter((i) => String(i.expiry_date || '').trim() && String(i.expiry_date) < today);
    const expiringSoon = items.filter(
      (i) => String(i.expiry_date || '').trim() && String(i.expiry_date) >= today && String(i.expiry_date) <= soonDate,
    );
    res.json({ low_stock: lowStock, expired, expiring_soon: expiringSoon });
  });

  app.post('/api/inventory/stocktake', (req: Request, res: Response) => {
    try {
      const itemsInput: Array<{ inventory_item_id: number; actual_quantity: number; notes?: string }> =
        Array.isArray(req.body?.items) ? req.body.items : [];
      if (!itemsInput.length) {
        res.status(400).json({ error: 'لا توجد أصناف للجرد / No stocktake items submitted' });
        return;
      }
      const userId = req.body?.user_id ? Number(req.body.user_id) : null;
      const summary = store.transaction(() => {
        let adjustedCount = 0;
        let shortageCost = 0;
        let overageCost = 0;
        const details: Array<{ name_ar: string; book: number; actual: number; delta: number; value_delta: number }> = [];

        for (const row of itemsInput) {
          const item = store.get<{ id: number; name_ar: string; quantity: number; avg_cost: number }>(
            'SELECT id, name_ar, quantity, avg_cost FROM inventory_items WHERE id = ?',
            [Number(row.inventory_item_id)],
          );
          if (!item) continue;
          const actual = Math.max(0, Number(row.actual_quantity));
          const delta = round2(actual - Number(item.quantity));
          if (Math.abs(delta) < 0.001) continue;

          const costImpact = round2(Math.abs(delta) * Number(item.avg_cost || 0));
          if (delta < 0) shortageCost = round2(shortageCost + costImpact);
          else overageCost = round2(overageCost + costImpact);

          store.run("UPDATE inventory_items SET quantity = ?, updated_at = datetime('now') WHERE id = ?", [actual, item.id]);
          store.run(
            `INSERT INTO stock_movements (inventory_item_id, movement_type, quantity_delta, unit_cost, total_cost, reference_type, reference_id, notes)
             VALUES (?, 'adjustment', ?, ?, ?, 'stocktake', ?, ?)`,
            [item.id, delta, item.avg_cost, costImpact, todayIso(), row.notes || 'جرد مخزون فعلي'],
          );
          adjustedCount++;
          details.push({
            name_ar: item.name_ar,
            book: Number(item.quantity),
            actual,
            delta,
            value_delta: delta < 0 ? -costImpact : costImpact,
          });
        }

        const netVariance = round2(overageCost - shortageCost);
        if (Math.abs(netVariance) >= 0.01) {
          const absVal = round2(Math.abs(netVariance));
          postJournalEntry(store, {
            entry_date: todayIso(),
            description_ar: netVariance < 0 ? 'تسوية عجز جرد المخزون الفعلي' : 'تسوية زيادة جرد المخزون الفعلي',
            description_en: netVariance < 0 ? 'Physical Stocktake Shortage Adjustment' : 'Physical Stocktake Overage Adjustment',
            reference_type: 'stocktake',
            reference_id: todayIso(),
            created_by: userId,
            lines:
              netVariance < 0
                ? [
                    { account_code: '5102', debit: absVal, credit: 0, memo: 'عجز جرد مخزون' },
                    { account_code: '1201', debit: 0, credit: absVal, memo: 'تخفيض رصيد المخزون' },
                  ]
                : [
                    { account_code: '1201', debit: absVal, credit: 0, memo: 'زيادة رصيد المخزون' },
                    { account_code: '5102', debit: 0, credit: absVal, memo: 'فائض جرد مخزون' },
                  ],
          });
        }

        logAudit(store, {
          user_id: userId,
          action: 'inventory_stocktake',
          entity_type: 'inventory',
          entity_id: todayIso(),
          amount: netVariance,
          details: `جرد فعلي: ${adjustedCount} أصناف معدلة (عجز: ${shortageCost} / زيادة: ${overageCost})`,
        });

        return { adjustedCount, shortageCost, overageCost, netVariance, details };
      });
      res.json({ ok: true, ...summary });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // ============================================================
  // 7. AUDIT LOGS (سجل مراقبة العمليات)
  // ============================================================
  app.get('/api/audit-logs', (req: Request, res: Response) => {
    const action = String(req.query.action || '').trim();
    const limit = Math.min(500, Math.max(10, Number(req.query.limit || 150)));
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (action) {
      where.push('action = ?');
      params.push(action);
    }
    const sql = `SELECT * FROM audit_logs ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`;
    params.push(limit);
    res.json(store.all(sql, params));
  });

  // ============================================================
  // 8. FINANCIAL REPORTS EXCEL EXPORT (.xlsx)
  // ============================================================
  app.get('/api/reports/export-excel', (req: Request, res: Response) => {
    try {
      const type = String(req.query.type || 'profits');
      const from = String(req.query.from || todayIso());
      const to = String(req.query.to || todayIso());
      const wb = XLSX.utils.book_new();
      wb.Workbook = { Views: [{ RTL: true }] };

      if (type === 'delivery') {
        const rows = store.all<Record<string, unknown>>(
          `SELECT o.order_no, o.created_at, o.customer_name, o.customer_phone, o.customer_address,
                  o.delivery_provider, COALESCE(d.name_ar, o.driver_name, 'غير معين') AS driver,
                  o.delivery_fee, o.total_amount, o.status
           FROM orders o LEFT JOIN drivers d ON d.id = o.driver_id
           WHERE o.order_type = 'delivery' AND substr(o.created_at, 1, 10) BETWEEN ? AND ?
           ORDER BY o.id DESC`,
          [from, to],
        );
        const sheetRows = rows.map((r) => ({
          'رقم الفاتورة': r.order_no,
          'التاريخ': String(r.created_at || '').slice(0, 16),
          'العميل': r.customer_name,
          'الهاتف': r.customer_phone,
          'العنوان': r.customer_address,
          'القناة': r.delivery_provider,
          'السائق': r.driver,
          'رسوم التوصيل': Number(r.delivery_fee || 0),
          'الإجمالي': Number(r.total_amount || 0),
          'الحالة': r.status,
        }));
        const ws = XLSX.utils.json_to_sheet(sheetRows.length ? sheetRows : [{ 'ملاحظة': 'لا توجد طلبات توصيل في هذه الفترة' }]);
        XLSX.utils.book_append_sheet(wb, ws, 'تقرير التوصيل');
      } else if (type === 'vat') {
        const vat = getVatReport(store, from, to);
        const ws = XLSX.utils.json_to_sheet([
          { 'البند': 'إجمالي المبيعات الخاضعة للضريبة', 'المبلغ': vat.taxableSales },
          { 'البند': 'ضريبة المخرجات (المبيعات)', 'المبلغ': vat.outputVat },
          { 'البند': 'إجمالي المشتريات الخاضعة للضريبة', 'المبلغ': vat.taxablePurchases },
          { 'البند': 'ضريبة المدخلات (المشتريات)', 'المبلغ': vat.inputVat },
          { 'البند': 'صافي الضريبة المستحقة', 'المبلغ': vat.netVatPayable },
        ]);
        XLSX.utils.book_append_sheet(wb, ws, 'الإقرار الضريبي');
      } else if (type === 'audit') {
        const logs = store.all<Record<string, unknown>>('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 300');
        const ws = XLSX.utils.json_to_sheet(
          logs.length
            ? logs.map((l) => ({
                'التاريخ والوقت': String(l.created_at || '').slice(0, 19),
                'المستخدم': l.user_name,
                'العملية': l.action,
                'المرجع': l.entity_id,
                'المبلغ': Number(l.amount || 0),
                'التفاصيل': l.details,
              }))
            : [{ 'ملاحظة': 'لا توجد سجلات مراقبة بعد' }],
        );
        XLSX.utils.book_append_sheet(wb, ws, 'سجل المراقبة');
      } else {
        // Default: sales & profit invoices report
        const orders = store.all<Record<string, unknown>>(
          `SELECT order_no, created_at, order_type, customer_name, buyer_company_name, buyer_vat_number,
                  subtotal, discount_amount, delivery_fee, tax_amount, total_amount, cogs_amount,
                  payment_method, is_credit_sale, is_b2b_invoice, status
           FROM orders
           WHERE substr(created_at, 1, 10) BETWEEN ? AND ?
           ORDER BY id DESC`,
          [from, to],
        );
        const sheetRows = orders.map((o) => ({
          'رقم الفاتورة': o.order_no,
          'التاريخ': String(o.created_at || '').slice(0, 16),
          'النوع': o.order_type,
          'فاتورة شركات B2B': o.is_b2b_invoice ? 'نعم' : 'لا',
          'العميل / الشركة': o.buyer_company_name || o.customer_name || '',
          'الرقم الضريبي للعميل': o.buyer_vat_number || '',
          'الصافي': Number(o.subtotal || 0),
          'الخصم': Number(o.discount_amount || 0),
          'رسوم التوصيل': Number(o.delivery_fee || 0),
          'الضريبة': Number(o.tax_amount || 0),
          'الإجمالي': Number(o.total_amount || 0),
          'التكلفة COGS': Number(o.cogs_amount || 0),
          'الربح الإجمالي': round2(Number(o.subtotal || 0) - Number(o.discount_amount || 0) - Number(o.cogs_amount || 0)),
          'طريقة الدفع': o.is_credit_sale ? 'آجل' : o.payment_method,
          'الحالة': o.status,
        }));
        const ws = XLSX.utils.json_to_sheet(sheetRows.length ? sheetRows : [{ 'ملاحظة': 'لا توجد فواتير في هذه الفترة' }]);
        XLSX.utils.book_append_sheet(wb, ws, 'المبيعات والأرباح');
      }

      const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
      const filename = `mahmoud-restaurant-${type}-${from}-to-${to}.xlsx`;
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(buf);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });
}
