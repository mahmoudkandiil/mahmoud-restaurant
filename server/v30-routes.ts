import type { Express, Request, Response } from 'express';
import os from 'node:os';
import type { SqliteStore } from './db.js';
import type { RestaurantSettings } from './types.js';
import {
  generateSeqNo,
  nowIso,
  postJournalEntry,
  round2,
  todayIso,
} from './accounting.js';
import { generateQrSvg } from './zatca.js';
import { logAudit, recomputeOpenOrderTotals } from './v22-routes.js';
import { createRateLimiter, findUserByPin } from './auth.js';
import { recordIngredientCostSpike } from './v40-routes.js';

function getAcctBalance(store: SqliteStore, accountCode: string): number {
  const row = store.get<{ d: number; c: number }>(
    'SELECT COALESCE(SUM(debit), 0) AS d, COALESCE(SUM(credit), 0) AS c FROM journal_lines WHERE account_code = ?',
    [accountCode],
  );
  return round2(Number(row?.d || 0) - Number(row?.c || 0));
}

export interface ComboComponentResolved {
  component_menu_item_id: number;
  item_name_ar: string;
  item_name_en: string;
  quantity: number;
  category_id: number | null;
  category_name_ar: string;
  category_name_en: string;
  category_color: string;
  category_printer_name: string;
  station_id?: number | null;
  station_name_ar?: string;
  station_name_en?: string;
  station_header_ar?: string;
  station_header_en?: string;
  station_device_name?: string;
  station_copies?: number;
  station_paper_width?: string;
  station_auto_print?: number;
}

/**
 * Enriches an array of order_items with combo_components (if any item is a Combo Meal)
 * so both Kitchen Station Printers and KDS automatically split Combo components to their
 * respective kitchen stations (e.g. Shawarma -> Shawarma-Printer, Pepsi -> Drinks-Printer).
 */
export function attachComboComponents(store: SqliteStore, items: any[]): any[] {
  if (!items || !items.length) return items || [];
  const allComboRows = store.all<Record<string, unknown>>(
    `SELECT ci.combo_menu_item_id, ci.component_menu_item_id, ci.quantity,
            mi.name_ar AS item_name_ar, mi.name_en AS item_name_en, mi.category_id,
            COALESCE(mc.name_ar, '') AS category_name_ar,
            COALESCE(mc.name_en, '') AS category_name_en,
            COALESCE(mc.color, '') AS category_color,
            COALESCE(kp.device_name, mc.printer_name, '') AS category_printer_name,
            kp.id AS station_id,
            COALESCE(kp.name_ar, '') AS station_name_ar,
            COALESCE(kp.name_en, '') AS station_name_en,
            COALESCE(kp.header_title_ar, kp.name_ar, '') AS station_header_ar,
            COALESCE(kp.header_title_en, kp.name_en, '') AS station_header_en,
            COALESCE(kp.device_name, '') AS station_device_name,
            COALESCE(kp.copies, 1) AS station_copies,
            COALESCE(kp.paper_width, '80mm') AS station_paper_width,
            COALESCE(kp.auto_print, 1) AS station_auto_print
     FROM combo_items ci
     JOIN menu_items mi ON mi.id = ci.component_menu_item_id
     LEFT JOIN menu_categories mc ON mc.id = mi.category_id
     LEFT JOIN kitchen_printers kp ON kp.id = COALESCE(mi.kitchen_printer_id, mc.kitchen_printer_id) AND kp.is_active = 1`,
  );
  if (!allComboRows.length) return items;

  const map = new Map<number, ComboComponentResolved[]>();
  for (const r of allComboRows) {
    const cid = Number(r.combo_menu_item_id);
    const list = map.get(cid) || [];
    list.push({
      component_menu_item_id: Number(r.component_menu_item_id),
      item_name_ar: String(r.item_name_ar || ''),
      item_name_en: String(r.item_name_en || ''),
      quantity: Number(r.quantity || 1),
      category_id: r.category_id ? Number(r.category_id) : null,
      category_name_ar: String(r.category_name_ar || ''),
      category_name_en: String(r.category_name_en || ''),
      category_color: String(r.category_color || ''),
      category_printer_name: String(r.category_printer_name || ''),
      station_id: r.station_id ? Number(r.station_id) : null,
      station_name_ar: String(r.station_name_ar || ''),
      station_name_en: String(r.station_name_en || ''),
      station_header_ar: String(r.station_header_ar || ''),
      station_header_en: String(r.station_header_en || ''),
      station_device_name: String(r.station_device_name || ''),
      station_copies: Number(r.station_copies || 1),
      station_paper_width: String(r.station_paper_width || '80mm'),
      station_auto_print: Number(r.station_auto_print ?? 1),
    });
    map.set(cid, list);
  }

  return items.map((it) => {
    const comps = map.get(Number(it.menu_item_id));
    if (!comps || !comps.length) return it;
    const itemQty = Number(it.quantity || 1);
    return {
      ...it,
      is_combo: 1,
      combo_components: comps.map((c) => ({
        ...c,
        quantity: round2(c.quantity * itemQty),
      })),
    };
  });
}

/**
 * Deducts recipe ingredients for every component inside a Combo Meal, returning added COGS.
 */
export function deductComboRecipes(
  store: SqliteStore,
  comboMenuItemId: number,
  comboQty: number,
  orderId: number,
  orderNo: string,
): number {
  const comps = store.all<{ component_menu_item_id: number; quantity: number }>(
    'SELECT component_menu_item_id, quantity FROM combo_items WHERE combo_menu_item_id = ?',
    [comboMenuItemId],
  );
  if (!comps.length) return 0;
  let addedCogs = 0;
  for (const comp of comps) {
    const recs = store.all<{ inventory_item_id: number; quantity_required: number; avg_cost: number }>(
      `SELECT r.inventory_item_id, r.quantity_required, i.avg_cost
       FROM recipes r JOIN inventory_items i ON i.id = r.inventory_item_id
       WHERE r.menu_item_id = ?`,
      [comp.component_menu_item_id],
    );
    for (const rc of recs) {
      const qtyUsed = round2(rc.quantity_required * comp.quantity * comboQty);
      const costUsed = round2(qtyUsed * rc.avg_cost);
      addedCogs = round2(addedCogs + costUsed);
      store.run(
        `UPDATE inventory_items SET quantity = MAX(0, ROUND(quantity - ?, 4)), updated_at = datetime('now') WHERE id = ?`,
        [qtyUsed, rc.inventory_item_id],
      );
      store.run(
        `INSERT INTO stock_movements (inventory_item_id, movement_type, quantity_delta, unit_cost, total_cost, reference_type, reference_id, notes)
         VALUES (?, 'sale', ?, ?, ?, 'order', ?, ?)`,
        [rc.inventory_item_id, -qtyUsed, rc.avg_cost, costUsed, String(orderId), `كومبو فاتورة ${orderNo}`],
      );
    }
  }
  return addedCogs;
}

function getLanIp(): string {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        return net.address;
      }
    }
  }
  return '127.0.0.1';
}

export function registerV30Routes(app: Express, store: SqliteStore): void {
  // =========================================================================
  // PILLAR 1: PUBLIC PICKUP QUEUE SCREEN (LOBBY TV DISPLAY)
  // =========================================================================
  app.get('/api/public/queue', (_req: Request, res: Response) => {
    try {
      const settings = store.get<RestaurantSettings>('SELECT * FROM settings WHERE id = 1');
      const today = todayIso();
      const rows = store.all<Record<string, unknown>>(
        `SELECT o.id, o.order_no, o.order_type, o.customer_name, o.kitchen_status, o.created_at,
                COALESCE(dt.code, '') AS table_code
         FROM orders o
         LEFT JOIN dining_tables dt ON dt.id = o.table_id
         WHERE o.status IN ('open', 'paid')
           AND o.kitchen_status IN ('pending', 'preparing', 'ready')
           AND substr(o.created_at, 1, 10) = ?
         ORDER BY o.id DESC
         LIMIT 60`,
        [today],
      );
      res.json({
        restaurant_name_ar: settings?.restaurant_name_ar || 'Mahmoud restaurant',
        restaurant_name_en: settings?.restaurant_name_en || 'Mahmoud restaurant',
        preparing: rows.filter((r) => r.kitchen_status === 'pending' || r.kitchen_status === 'preparing'),
        ready: rows.filter((r) => r.kitchen_status === 'ready'),
        updated_at: nowIso(),
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // =========================================================================
  // PILLAR 2: PUBLIC TABLE QR SELF-ORDER MENU, WAITER PAD & RESERVATIONS
  // =========================================================================
  app.get('/api/public/menu', (_req: Request, res: Response) => {
    try {
      const settings = store.get<RestaurantSettings>('SELECT * FROM settings WHERE id = 1');
      const categories = store.all('SELECT * FROM menu_categories ORDER BY sort_order ASC, id ASC');
      const rawItems = store.all<Record<string, unknown>>(
        `SELECT mi.*, COALESCE(mc.name_ar, '') AS category_name_ar, COALESCE(mc.name_en, '') AS category_name_en
         FROM menu_items mi
         LEFT JOIN menu_categories mc ON mc.id = mi.category_id
         WHERE mi.is_available = 1
         ORDER BY mi.category_id ASC, mi.id ASC`,
      );
      const modifiers = store.all<Record<string, unknown>>('SELECT * FROM menu_item_modifiers ORDER BY is_size DESC, id ASC');
      const modMap = new Map<number, any[]>();
      for (const m of modifiers) {
        const mid = Number(m.menu_item_id);
        const list = modMap.get(mid) || [];
        list.push(m);
        modMap.set(mid, list);
      }
      const items = rawItems.map((it) => ({
        ...it,
        modifiers: modMap.get(Number(it.id)) || [],
      }));
      const tables = store.all('SELECT id, code, name_ar, name_en, seats, status, active_order_id FROM dining_tables ORDER BY id ASC');
      res.json({
        restaurant: {
          name_ar: settings?.restaurant_name_ar || 'Mahmoud restaurant',
          name_en: settings?.restaurant_name_en || 'Mahmoud restaurant',
          currency_symbol_ar: settings?.currency_symbol_ar || 'ر.س',
          currency_symbol_en: settings?.currency_symbol_en || 'SAR',
          tax_enabled: settings?.tax_enabled ?? 1,
          tax_rate: settings?.tax_rate ?? 15,
          tax_inclusive: settings?.tax_inclusive ?? 1,
        },
        categories,
        items,
        tables,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  const qrOrderRateLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 25,
    message: 'تم إرسال عدة طلبات مؤخراً، يرجى الانتظار دقيقة قبل إرسال طلب جديد.',
  });

  app.get('/api/tables/:id/qr', async (req: Request, res: Response) => {
    try {
      const table = store.get<Record<string, unknown>>('SELECT * FROM dining_tables WHERE id = ?', [Number(req.params.id)]);
      if (!table) {
        res.status(404).json({ error: 'Table not found' });
        return;
      }
      const lanIp = getLanIp();
      const port = req.socket.localPort || 3456;
      const base = String(req.query.baseUrl || `http://${lanIp}:${port}`).replace(/\/+$/, '');
      const qrPin = String(table.qr_pin || '').trim();
      const url = `${base}/?qr=${encodeURIComponent(String(table.code))}${qrPin ? `&k=${encodeURIComponent(qrPin)}` : ''}`;
      const qrSvg = await generateQrSvg(url);
      res.json({ table, url, qr_pin: qrPin, qr_svg: qrSvg });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/public/qr-order', qrOrderRateLimiter, (req: Request, res: Response) => {
    try {
      const b = req.body || {};
      const tableCode = String(b.table_code || '').trim();
      const tableIdParam = b.table_id ? Number(b.table_id) : null;
      const table = tableIdParam
        ? store.get<Record<string, unknown>>('SELECT * FROM dining_tables WHERE id = ?', [tableIdParam])
        : tableCode
          ? store.get<Record<string, unknown>>('SELECT * FROM dining_tables WHERE LOWER(code) = LOWER(?)', [tableCode])
          : null;
      if (!table) {
        res.status(404).json({ error: 'الطاولة غير موجودة / Table not found' });
        return;
      }
      // If a qr_pin is passed by the QR menu client, verify it matches the table's security code
      if (b.qr_pin !== undefined && String(b.qr_pin).trim() !== '' && String(table.qr_pin || '') !== '') {
        if (String(b.qr_pin).trim() !== String(table.qr_pin).trim()) {
          res.status(403).json({ error: 'رمز تحقق الطاولة غير صحيح / Invalid table verification key' });
          return;
        }
      }
      const itemsInput: Array<{ menu_item_id: number; quantity: number; unit_price?: number; notes?: string }> = b.items || [];
      if (!itemsInput.length) {
        res.status(400).json({ error: 'يرجى اختيار صنف واحد على الأقل / Select at least one item' });
        return;
      }

      const settings = store.get<RestaurantSettings>('SELECT * FROM settings WHERE id = 1')!;
      const openShift = store.get<{ id: number }>("SELECT id FROM shifts WHERE status = 'open' ORDER BY id DESC LIMIT 1");
      const customerName = String(b.customer_name || '').trim();
      const orderNotes = String(b.notes || '').trim();

      const resultOrderId = store.transaction(() => {
        // Resolve menu items
        const resolved = itemsInput.map((it) => {
          const mi = store.get<{ id: number; name_ar: string; name_en: string; price: number }>(
            'SELECT id, name_ar, name_en, price FROM menu_items WHERE id = ?',
            [Number(it.menu_item_id)],
          );
          if (!mi) throw new Error(`Menu item ${it.menu_item_id} not found`);
          const qty = Math.max(1, Number(it.quantity || 1));
          const unitPrice = it.unit_price !== undefined ? Number(it.unit_price) : Number(mi.price);
          return {
            menu_item_id: mi.id,
            name_ar: mi.name_ar,
            name_en: mi.name_en,
            quantity: qty,
            unit_price: unitPrice,
            line_total: round2(qty * unitPrice),
            notes: String(it.notes || '').trim(),
          };
        });

        // If table already has an open order, append directly to it!
        if (table.active_order_id) {
          const existing = store.get<Record<string, unknown>>(
            "SELECT * FROM orders WHERE id = ? AND status = 'open'",
            [Number(table.active_order_id)],
          );
          if (existing) {
            for (const item of resolved) {
              store.run(
                `INSERT INTO order_items (order_id, menu_item_id, item_name_ar, item_name_en, quantity, unit_price, unit_cost, line_total, notes)
                 VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
                [Number(existing.id), item.menu_item_id, item.name_ar, item.name_en, item.quantity, item.unit_price, item.line_total, item.notes],
              );
            }
            store.run("UPDATE orders SET kitchen_status = 'pending' WHERE id = ?", [Number(existing.id)]);
            recomputeOpenOrderTotals(store, Number(existing.id));
            return Number(existing.id);
          }
        }

        // Otherwise create a brand new unpaid dine-in order routed straight to KDS
        const rawSum = round2(resolved.reduce((s, r) => s + r.line_total, 0));
        const taxEnabled = settings.tax_enabled !== 0;
        const taxRate = taxEnabled ? Number(settings.tax_rate || 0) : 0;
        let subtotalNet = rawSum;
        let taxAmount = 0;
        let totalAmount = rawSum;
        if (taxRate > 0) {
          if (settings.tax_inclusive) {
            subtotalNet = round2(rawSum / (1 + taxRate / 100));
            taxAmount = round2(rawSum - subtotalNet);
            totalAmount = rawSum;
          } else {
            taxAmount = round2((rawSum * taxRate) / 100);
            totalAmount = round2(rawSum + taxAmount);
          }
        }
        const orderNo = generateSeqNo(store, 'orders', 'order_no', 'INV');
        const ins = store.run(
          `INSERT INTO orders (
            order_no, order_type, table_id, shift_id, cashier_id,
            customer_name, status, kitchen_status, subtotal, discount_amount,
            delivery_fee, tax_rate, tax_amount, total_amount, cogs_amount,
            payment_method, notes, created_at
          ) VALUES (?, 'dine_in', ?, ?, NULL, ?, 'open', 'pending', ?, 0, 0, ?, ?, ?, 0, 'cash', ?, ?)`,
          [
            orderNo,
            Number(table.id),
            openShift ? Number(openShift.id) : null,
            customerName || `QR ${table.code}`,
            subtotalNet,
            taxRate,
            taxAmount,
            totalAmount,
            orderNotes ? `[QR] ${orderNotes}` : '[QR Self-Order]',
            nowIso(),
          ],
        );
        const newOrdId = ins.lastInsertRowid;
        for (const item of resolved) {
          store.run(
            `INSERT INTO order_items (order_id, menu_item_id, item_name_ar, item_name_en, quantity, unit_price, unit_cost, line_total, notes)
             VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
            [newOrdId, item.menu_item_id, item.name_ar, item.name_en, item.quantity, item.unit_price, item.line_total, item.notes],
          );
        }
        store.run("UPDATE dining_tables SET status = 'occupied', active_order_id = ? WHERE id = ?", [newOrdId, Number(table.id)]);
        return newOrdId;
      });

      const order = store.get<Record<string, unknown>>('SELECT * FROM orders WHERE id = ?', [resultOrderId]);
      const items = attachComboComponents(
        store,
        store.all(
          `SELECT oi.*, mi.category_id, COALESCE(mc.name_ar, '') AS category_name_ar,
                  COALESCE(mc.name_en, '') AS category_name_en, COALESCE(mc.printer_name, '') AS category_printer_name
           FROM order_items oi
           LEFT JOIN menu_items mi ON mi.id = oi.menu_item_id
           LEFT JOIN menu_categories mc ON mc.id = mi.category_id
           WHERE oi.order_id = ?`,
          [resultOrderId],
        ),
      );
      res.status(201).json({ ...order, table_code: table.code, items });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Table Reservations CRUD
  app.get('/api/reservations', (_req: Request, res: Response) => {
    try {
      const rows = store.all(
        `SELECT r.*, COALESCE(dt.code, '') AS table_code, COALESCE(dt.name_ar, '') AS table_name_ar
         FROM table_reservations r
         LEFT JOIN dining_tables dt ON dt.id = r.table_id
         ORDER BY CASE r.status WHEN 'confirmed' THEN 0 WHEN 'seated' THEN 1 ELSE 2 END, r.reserved_at ASC`,
      );
      res.json(rows);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/reservations', (req: Request, res: Response) => {
    try {
      const b = req.body || {};
      const customerName = String(b.customer_name || '').trim();
      const reservedAt = String(b.reserved_at || '').trim();
      if (!customerName || !reservedAt) {
        res.status(400).json({ error: 'اسم العميل ووقت الحجز مطلوبان / Customer name and time are required' });
        return;
      }
      const tableId = b.table_id ? Number(b.table_id) : null;
      const r = store.run(
        `INSERT INTO table_reservations (table_id, customer_name, customer_phone, party_size, reserved_at, notes, status)
         VALUES (?, ?, ?, ?, ?, ?, 'confirmed')`,
        [
          tableId,
          customerName,
          String(b.customer_phone || '').trim(),
          Math.max(1, Number(b.party_size || 2)),
          reservedAt,
          String(b.notes || '').trim(),
        ],
      );
      if (tableId) {
        store.run("UPDATE dining_tables SET status = 'reserved' WHERE id = ? AND status = 'available'", [tableId]);
      }
      res.status(201).json(store.get('SELECT * FROM table_reservations WHERE id = ?', [r.lastInsertRowid]));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/reservations/:id', (req: Request, res: Response) => {
    try {
      const id = Number(req.params.id);
      const cur = store.get<Record<string, unknown>>('SELECT * FROM table_reservations WHERE id = ?', [id]);
      if (!cur) {
        res.status(404).json({ error: 'Reservation not found' });
        return;
      }
      const status = String(req.body?.status || cur.status);
      store.run('UPDATE table_reservations SET status = ? WHERE id = ?', [status, id]);
      if (cur.table_id) {
        if (status === 'cancelled' || status === 'completed') {
          store.run("UPDATE dining_tables SET status = 'available' WHERE id = ? AND status = 'reserved'", [Number(cur.table_id)]);
        } else if (status === 'seated') {
          store.run("UPDATE dining_tables SET status = 'occupied' WHERE id = ? AND status = 'reserved'", [Number(cur.table_id)]);
        }
      }
      res.json(store.get('SELECT * FROM table_reservations WHERE id = ?', [id]));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/reservations/:id', (req: Request, res: Response) => {
    try {
      const id = Number(req.params.id);
      const cur = store.get<Record<string, unknown>>('SELECT * FROM table_reservations WHERE id = ?', [id]);
      if (cur?.table_id) {
        store.run("UPDATE dining_tables SET status = 'available' WHERE id = ? AND status = 'reserved'", [Number(cur.table_id)]);
      }
      store.run('DELETE FROM table_reservations WHERE id = ?', [id]);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // =========================================================================
  // PILLAR 3: COMBO MEALS & HAPPY HOUR TIME-BASED PROMOS
  // =========================================================================
  app.get('/api/combos', (_req: Request, res: Response) => {
    try {
      const combos = store.all<Record<string, unknown>>(
        `SELECT mi.*, COALESCE(mc.name_ar, '') AS category_name_ar
         FROM menu_items mi
         LEFT JOIN menu_categories mc ON mc.id = mi.category_id
         WHERE mi.is_combo = 1
         ORDER BY mi.id DESC`,
      );
      const rows = store.all<Record<string, unknown>>(
        `SELECT ci.*, mi.name_ar AS component_name_ar, mi.name_en AS component_name_en, mi.price AS component_price,
                COALESCE(mc.name_ar, '') AS category_name_ar, COALESCE(mc.printer_name, '') AS category_printer_name
         FROM combo_items ci
         JOIN menu_items mi ON mi.id = ci.component_menu_item_id
         LEFT JOIN menu_categories mc ON mc.id = mi.category_id`,
      );
      const byCombo = new Map<number, any[]>();
      for (const r of rows) {
        const cid = Number(r.combo_menu_item_id);
        const list = byCombo.get(cid) || [];
        list.push(r);
        byCombo.set(cid, list);
      }
      res.json(combos.map((c) => ({ ...c, components: byCombo.get(Number(c.id)) || [] })));
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/combos', (req: Request, res: Response) => {
    try {
      const b = req.body || {};
      const nameAr = String(b.name_ar || '').trim();
      const nameEn = String(b.name_en || nameAr).trim();
      const price = Number(b.price || 0);
      const components: Array<{ component_menu_item_id: number; quantity: number }> = b.components || [];
      if (!nameAr || price <= 0 || !components.length) {
        res.status(400).json({ error: 'اسم الوجبة المجمّعة والسعر والمكونات مطلوبة / Combo name, price & components required' });
        return;
      }
      let catId = b.category_id ? Number(b.category_id) : 0;
      if (!catId) {
        const firstCat = store.get<{ id: number }>('SELECT id FROM menu_categories ORDER BY id ASC LIMIT 1');
        catId = firstCat ? Number(firstCat.id) : 1;
      }

      const comboId = store.transaction(() => {
        const sku = String(b.sku || '').trim() || `CMB-${Date.now().toString().slice(-5)}`;
        const ins = store.run(
          `INSERT INTO menu_items (category_id, sku, name_ar, name_en, price, is_available, is_combo, image_url)
           VALUES (?, ?, ?, ?, ?, 1, 1, ?)`,
          [catId, sku, nameAr, nameEn, round2(price), String(b.image_url || '')],
        );
        const newId = ins.lastInsertRowid;
        for (const c of components) {
          if (!c.component_menu_item_id) continue;
          store.run(
            'INSERT INTO combo_items (combo_menu_item_id, component_menu_item_id, quantity) VALUES (?, ?, ?)',
            [newId, Number(c.component_menu_item_id), Math.max(0.5, Number(c.quantity || 1))],
          );
        }
        return newId;
      });
      const created = store.get<Record<string, unknown>>('SELECT * FROM menu_items WHERE id = ?', [comboId]);
      const comps = store.all('SELECT * FROM combo_items WHERE combo_menu_item_id = ?', [comboId]);
      res.status(201).json({ ...created, components: comps });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/combos/:id', (req: Request, res: Response) => {
    try {
      const id = Number(req.params.id);
      store.run('DELETE FROM combo_items WHERE combo_menu_item_id = ?', [id]);
      store.run('UPDATE menu_items SET is_combo = 0, is_available = 0 WHERE id = ?', [id]);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Happy Hour Time-Based Promos
  app.get('/api/happy-hours', (_req: Request, res: Response) => {
    res.json(store.all('SELECT * FROM happy_hours ORDER BY id DESC'));
  });

  app.get('/api/happy-hours/active', (req: Request, res: Response) => {
    try {
      const now = new Date();
      const hhmm = String(req.query.time || `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`);
      const dow = String(req.query.day ?? now.getDay()); // 0=Sun..6=Sat
      const rules = store.all<Record<string, unknown>>('SELECT * FROM happy_hours WHERE is_active = 1 ORDER BY discount_percent DESC');
      const active = rules.filter((r) => {
        const days = String(r.days_of_week || '0,1,2,3,4,5,6')
          .split(',')
          .map((d) => d.trim());
        if (!days.includes(dow)) return false;
        const start = String(r.start_time || '00:00');
        const end = String(r.end_time || '23:59');
        if (start <= end) {
          return hhmm >= start && hhmm <= end;
        }
        // Overnight window (e.g. 22:00 - 02:00)
        return hhmm >= start || hhmm <= end;
      });
      res.json({ now_time: hhmm, day: dow, active });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/happy-hours', (req: Request, res: Response) => {
    try {
      const b = req.body || {};
      const nameAr = String(b.name_ar || '').trim();
      const discountPercent = Number(b.discount_percent || 0);
      if (!nameAr || discountPercent <= 0 || discountPercent > 100) {
        res.status(400).json({ error: 'اسم العرض ونسبة الخصم (1-100%) مطلوبان' });
        return;
      }
      const r = store.run(
        `INSERT INTO happy_hours (name_ar, name_en, discount_percent, start_time, end_time, days_of_week, category_id, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
        [
          nameAr,
          String(b.name_en || nameAr).trim(),
          round2(discountPercent),
          String(b.start_time || '12:00'),
          String(b.end_time || '16:00'),
          String(b.days_of_week || '0,1,2,3,4,5,6'),
          b.category_id ? Number(b.category_id) : null,
        ],
      );
      res.status(201).json(store.get('SELECT * FROM happy_hours WHERE id = ?', [r.lastInsertRowid]));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/happy-hours/:id', (req: Request, res: Response) => {
    try {
      const id = Number(req.params.id);
      const isActive = req.body?.is_active ? 1 : 0;
      store.run('UPDATE happy_hours SET is_active = ? WHERE id = ?', [isActive, id]);
      res.json(store.get('SELECT * FROM happy_hours WHERE id = ?', [id]));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/happy-hours/:id', (req: Request, res: Response) => {
    store.run('DELETE FROM happy_hours WHERE id = ?', [Number(req.params.id)]);
    res.json({ ok: true });
  });

  // =========================================================================
  // PILLAR 4: DELIVERY APPS COMMISSION & SETTLEMENT
  // =========================================================================
  app.get('/api/delivery-platforms', (_req: Request, res: Response) => {
    res.json(store.all('SELECT * FROM delivery_platforms ORDER BY id ASC'));
  });

  app.post('/api/delivery-platforms', (req: Request, res: Response) => {
    try {
      const b = req.body || {};
      const nameAr = String(b.name_ar || '').trim();
      const nameEn = String(b.name_en || nameAr).trim();
      const comm = Math.max(0, Math.min(100, Number(b.commission_percent || 0)));
      if (!nameAr) {
        res.status(400).json({ error: 'اسم تطبيق التوصيل مطلوب' });
        return;
      }
      const r = store.run(
        `INSERT INTO delivery_platforms (name_ar, name_en, commission_percent, is_active) VALUES (?, ?, ?, 1)`,
        [nameAr, nameEn, round2(comm)],
      );
      res.status(201).json(store.get('SELECT * FROM delivery_platforms WHERE id = ?', [r.lastInsertRowid]));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.put('/api/delivery-platforms/:id', (req: Request, res: Response) => {
    try {
      const id = Number(req.params.id);
      const b = req.body || {};
      store.run(
        'UPDATE delivery_platforms SET name_ar = COALESCE(?, name_ar), commission_percent = ? WHERE id = ?',
        [b.name_ar ? String(b.name_ar).trim() : null, round2(Math.max(0, Math.min(100, Number(b.commission_percent || 0)))), id],
      );
      res.json(store.get('SELECT * FROM delivery_platforms WHERE id = ?', [id]));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/delivery-platforms/summary', (req: Request, res: Response) => {
    try {
      const from = String(req.query.from || todayIso().slice(0, 8) + '01');
      const to = String(req.query.to || todayIso());
      const platforms = store.all<Record<string, unknown>>('SELECT * FROM delivery_platforms ORDER BY id ASC');
      const salesRows = store.all<{ delivery_provider: string; orders_count: number; gross_sales: number }>(
        `SELECT COALESCE(dp.name_en, NULLIF(o.delivery_provider, ''), 'In-House Delivery') AS delivery_provider,
                COUNT(*) AS orders_count,
                ROUND(COALESCE(SUM(o.total_amount), 0), 2) AS gross_sales
         FROM orders o
         LEFT JOIN delivery_platforms dp ON dp.id = o.delivery_platform_id
         WHERE o.status = 'paid' AND o.order_type = 'delivery'
           AND substr(o.created_at, 1, 10) >= ? AND substr(o.created_at, 1, 10) <= ?
         GROUP BY COALESCE(dp.name_en, NULLIF(o.delivery_provider, ''), 'In-House Delivery')`,
        [from, to],
      );
      const settledRows = store.all<{ platform_name: string; settled_gross: number; settled_net: number; settled_comm: number }>(
        `SELECT platform_name,
                ROUND(COALESCE(SUM(gross_sales), 0), 2) AS settled_gross,
                ROUND(COALESCE(SUM(net_received), 0), 2) AS settled_net,
                ROUND(COALESCE(SUM(commission_amount), 0), 2) AS settled_comm
         FROM delivery_settlements
         WHERE to_date >= ? AND from_date <= ?
         GROUP BY platform_name`,
        [from, to],
      );
      const salesMap = new Map(salesRows.map((r) => [r.delivery_provider, r]));
      const settledMap = new Map(settledRows.map((r) => [r.platform_name, r]));

      const allNames = new Set<string>([
        ...platforms.map((p) => String(p.name_en)),
        ...salesRows.map((s) => s.delivery_provider),
      ]);

      const summary = Array.from(allNames).map((key) => {
        const p = platforms.find((x) => String(x.name_en) === key || String(x.name_ar) === key);
        const s = salesMap.get(key);
        const st = settledMap.get(key);
        const gross = round2(Number(s?.gross_sales || 0));
        const commPct = Number(p?.commission_percent ?? 0);
        const commAmt = round2((gross * commPct) / 100);
        const netDue = round2(gross - commAmt);
        const settledGross = round2(Number(st?.settled_gross || 0));
        return {
          platform_id: p ? Number(p.id) : null,
          platform_key: key,
          name_ar: p ? String(p.name_ar) : key,
          name_en: p ? String(p.name_en) : key,
          commission_percent: commPct,
          orders_count: Number(s?.orders_count || 0),
          gross_sales: gross,
          commission_amount: commAmt,
          net_due: netDue,
          settled_gross: settledGross,
          remaining_gross: round2(Math.max(0, gross - settledGross)),
        };
      });

      const settlements = store.all('SELECT * FROM delivery_settlements ORDER BY id DESC LIMIT 100');
      res.json({ from, to, summary, settlements });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/delivery-settlements', (req: Request, res: Response) => {
    try {
      const b = req.body || {};
      const platformName = String(b.platform_name || '').trim();
      const grossSales = round2(Number(b.gross_sales || 0));
      const commPct = round2(Math.max(0, Math.min(100, Number(b.commission_percent || 0))));
      const commissionAmount =
        b.commission_amount !== undefined ? round2(Number(b.commission_amount)) : round2((grossSales * commPct) / 100);
      const netReceived = round2(grossSales - commissionAmount);
      const treasuryCode = String(b.treasury_account_code || '1102');
      if (!platformName || grossSales <= 0 || netReceived < 0) {
        res.status(400).json({ error: 'بيانات التسوية غير صالحة / Invalid settlement amount' });
        return;
      }

      const createdId = store.transaction(() => {
        const settNo = generateSeqNo(store, 'delivery_settlements', 'settlement_no', 'DSET');
        const lines: Array<{ account_code: string; debit: number; credit: number; memo: string }> = [];
        if (netReceived > 0) {
          lines.push({
            account_code: treasuryCode,
            debit: netReceived,
            credit: 0,
            memo: `تحصيل صافي مستحقات ${platformName} (${settNo})`,
          });
        }
        if (commissionAmount > 0) {
          lines.push({
            account_code: '5206',
            debit: commissionAmount,
            credit: 0,
            memo: `عمولة تطبيق التوصيل ${platformName} (${commPct}%)`,
          });
        }
        lines.push({
          account_code: '1103',
          debit: 0,
          credit: grossSales,
          memo: `تسوية ذمم تطبيق التوصيل ${platformName}`,
        });

        const jeId = postJournalEntry(store, {
          entry_date: todayIso(),
          description_ar: `تسوية تطبيق توصيل ${platformName} (${settNo})`,
          description_en: `Delivery Platform Settlement ${platformName} (${settNo})`,
          reference_type: 'delivery_settlement',
          lines,
        });

        const ins = store.run(
          `INSERT INTO delivery_settlements (
            settlement_no, platform_name, from_date, to_date, orders_count,
            gross_sales, commission_percent, commission_amount, net_received,
            treasury_account_code, journal_entry_id, notes
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            settNo,
            platformName,
            String(b.from_date || todayIso()),
            String(b.to_date || todayIso()),
            Number(b.orders_count || 0),
            grossSales,
            commPct,
            commissionAmount,
            netReceived,
            treasuryCode,
            jeId,
            String(b.notes || ''),
          ],
        );
        return ins.lastInsertRowid;
      });
      res.status(201).json(store.get('SELECT * FROM delivery_settlements WHERE id = ?', [createdId]));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // =========================================================================
  // PILLAR 5: HR ATTENDANCE, ADVANCES/BONUSES/DEDUCTIONS & MONTHLY PAYROLL
  // =========================================================================
  app.get('/api/hr/summary', (req: Request, res: Response) => {
    try {
      const month = String(req.query.month || todayIso().slice(0, 7));
      const employees = store.all<Record<string, unknown>>(
        'SELECT id, name_ar, name_en, role, phone, monthly_salary, is_active FROM users WHERE is_active = 1 ORDER BY id ASC',
      );
      const attendance = store.all<Record<string, unknown>>(
        `SELECT * FROM hr_attendance WHERE substr(clock_in, 1, 7) = ? OR clock_out IS NULL ORDER BY id DESC`,
        [month],
      );
      const adjustments = store.all<Record<string, unknown>>(
        `SELECT a.*, u.name_ar AS employee_name_ar
         FROM hr_adjustments a JOIN users u ON u.id = a.employee_id
         WHERE a.month_ym = ? OR (a.type = 'advance' AND a.is_settled = 0)
         ORDER BY a.id DESC`,
        [month],
      );
      const runs = store.all('SELECT * FROM hr_payroll_runs ORDER BY id DESC LIMIT 24');

      const staffRows = employees.map((emp) => {
        const eid = Number(emp.id);
        const empAtt = attendance.filter((a) => Number(a.employee_id) === eid);
        const openAtt = empAtt.find((a) => !a.clock_out) || null;
        const workedHours = round2(
          empAtt
            .filter((a) => String(a.clock_in).startsWith(month))
            .reduce((s, a) => s + Number(a.worked_hours || 0), 0),
        );
        const empAdj = adjustments.filter((a) => Number(a.employee_id) === eid);
        const bonuses = round2(
          empAdj
            .filter((a) => a.type === 'bonus' && a.month_ym === month)
            .reduce((s, a) => s + Number(a.amount || 0), 0),
        );
        const deductions = round2(
          empAdj
            .filter((a) => a.type === 'deduction' && a.month_ym === month)
            .reduce((s, a) => s + Number(a.amount || 0), 0),
        );
        const unsettledAdvances = round2(
          empAdj
            .filter((a) => a.type === 'advance' && Number(a.is_settled || 0) === 0)
            .reduce((s, a) => s + Number(a.amount || 0), 0),
        );
        const base = round2(Number(emp.monthly_salary || 0));
        const grossEarned = round2(Math.max(0, base + bonuses - deductions));
        const advanceDeducted = round2(Math.min(grossEarned, unsettledAdvances));
        const netPayable = round2(grossEarned - advanceDeducted);
        return {
          ...emp,
          is_clocked_in: Boolean(openAtt),
          open_clock_in: openAtt?.clock_in || null,
          worked_hours: workedHours,
          bonuses,
          deductions,
          unsettled_advances: unsettledAdvances,
          advance_to_deduct: advanceDeducted,
          net_payable: netPayable,
        };
      });

      res.json({ month, employees: staffRows, attendance: attendance.slice(0, 60), adjustments, runs });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/hr/clock', (req: Request, res: Response) => {
    try {
      const b = req.body || {};
      const pin = String(b.pin || '').trim();
      const empId = b.employee_id ? Number(b.employee_id) : null;
      const emp = empId
        ? store.get<Record<string, unknown>>('SELECT id, name_ar, name_en, role FROM users WHERE id = ? AND is_active = 1', [empId])
        : pin
          ? (findUserByPin(store, pin) as unknown as Record<string, unknown> | null)
          : null;
      if (!emp) {
        res.status(404).json({ error: 'رمز PIN غير صحيح أو الموظف غير موجود / Invalid employee PIN' });
        return;
      }

      const openRow = store.get<Record<string, unknown>>(
        'SELECT * FROM hr_attendance WHERE employee_id = ? AND clock_out IS NULL ORDER BY id DESC LIMIT 1',
        [Number(emp.id)],
      );
      const now = nowIso();
      if (openRow) {
        const startMs = new Date(String(openRow.clock_in)).getTime();
        const endMs = new Date(now).getTime();
        const hours = round2(Math.max(0.01, (endMs - startMs) / 3600000));
        store.run('UPDATE hr_attendance SET clock_out = ?, worked_hours = ? WHERE id = ?', [
          now,
          hours,
          Number(openRow.id),
        ]);
        const updated = store.get('SELECT * FROM hr_attendance WHERE id = ?', [Number(openRow.id)]);
        res.json({ action: 'clock_out', employee: emp, record: updated });
      } else {
        const ins = store.run(
          'INSERT INTO hr_attendance (employee_id, clock_in, notes) VALUES (?, ?, ?)',
          [Number(emp.id), now, String(b.notes || '')],
        );
        const created = store.get('SELECT * FROM hr_attendance WHERE id = ?', [ins.lastInsertRowid]);
        res.status(201).json({ action: 'clock_in', employee: emp, record: created });
      }
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/hr/adjustments', (req: Request, res: Response) => {
    try {
      const b = req.body || {};
      const employeeId = Number(b.employee_id);
      const type = String(b.type || 'advance') as 'advance' | 'bonus' | 'deduction';
      const amount = round2(Number(b.amount || 0));
      const monthYm = String(b.month_ym || todayIso().slice(0, 7));
      const payAcct = String(b.payment_account_code || '1101');
      if (!employeeId || amount <= 0 || !['advance', 'bonus', 'deduction'].includes(type)) {
        res.status(400).json({ error: 'بيانات الحركة الوظيفية غير صالحة' });
        return;
      }
      const emp = store.get<{ id: number; name_ar: string }>('SELECT id, name_ar FROM users WHERE id = ?', [employeeId]);
      if (!emp) {
        res.status(404).json({ error: 'الموظف غير موجود' });
        return;
      }

      const adjId = store.transaction(() => {
        let jeId: number | null = null;
        if (type === 'advance') {
          jeId = postJournalEntry(store, {
            entry_date: todayIso(),
            description_ar: `سلفة موظف: ${emp.name_ar}`,
            description_en: `Employee Salary Advance: ${emp.name_ar}`,
            reference_type: 'hr_advance',
            lines: [
              { account_code: '1104', debit: amount, credit: 0, memo: `سلفة ${emp.name_ar} (${monthYm})` },
              { account_code: payAcct, debit: 0, credit: amount, memo: `صرف سلفة موظف` },
            ],
          });
        }
        const ins = store.run(
          `INSERT INTO hr_adjustments (employee_id, type, amount, month_ym, payment_account_code, notes, journal_entry_id)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [employeeId, type, amount, monthYm, payAcct, String(b.notes || ''), jeId],
        );
        return ins.lastInsertRowid;
      });
      res.status(201).json(store.get('SELECT * FROM hr_adjustments WHERE id = ?', [adjId]));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/hr/payroll-run', (req: Request, res: Response) => {
    try {
      const b = req.body || {};
      const monthYm = String(b.month_ym || todayIso().slice(0, 7));
      const payAcct = String(b.payment_account_code || '1101');

      if (!b.force) {
        const existing = store.get<{ id: number; run_no: string }>(
          'SELECT id, run_no FROM hr_payroll_runs WHERE month_ym = ? LIMIT 1',
          [monthYm],
        );
        if (existing) {
          res.status(409).json({
            error: `تم صرف مسير رواتب شهر ${monthYm} مسبقاً (${existing.run_no}). لمنع التكرار المحاسبي لا يمكن إعادة الصرف لنفس الشهر.`,
            existing_run_no: existing.run_no,
          });
          return;
        }
      }

      const runId = store.transaction(() => {
        const employees = store.all<{ id: number; name_ar: string; monthly_salary: number }>(
          'SELECT id, name_ar, monthly_salary FROM users WHERE is_active = 1 ORDER BY id ASC',
        );
        if (!employees.length) throw new Error('لا يوجد موظفون نشطون');

        let totalBase = 0;
        let totalBonuses = 0;
        let totalDeductions = 0;
        let totalAdvancesDeducted = 0;
        let totalGrossExpense = 0;
        let totalNetPaid = 0;

        const linesToInsert: Array<{
          employee_id: number;
          employee_name_ar: string;
          base_salary: number;
          worked_hours: number;
          bonuses: number;
          deductions: number;
          advances_deducted: number;
          net_salary: number;
        }> = [];
        const settledAdvanceIds: number[] = [];

        for (const emp of employees) {
          const base = round2(Number(emp.monthly_salary || 0));
          const hours = round2(
            Number(
              store.get<{ h: number }>(
                `SELECT COALESCE(SUM(worked_hours), 0) AS h FROM hr_attendance WHERE employee_id = ? AND substr(clock_in, 1, 7) = ?`,
                [emp.id, monthYm],
              )?.h || 0,
            ),
          );
          const bonuses = round2(
            Number(
              store.get<{ s: number }>(
                `SELECT COALESCE(SUM(amount), 0) AS s FROM hr_adjustments WHERE employee_id = ? AND type = 'bonus' AND month_ym = ?`,
                [emp.id, monthYm],
              )?.s || 0,
            ),
          );
          const deductions = round2(
            Number(
              store.get<{ s: number }>(
                `SELECT COALESCE(SUM(amount), 0) AS s FROM hr_adjustments WHERE employee_id = ? AND type = 'deduction' AND month_ym = ?`,
                [emp.id, monthYm],
              )?.s || 0,
            ),
          );
          const openAdvances = store.all<{ id: number; amount: number }>(
            `SELECT id, amount FROM hr_adjustments WHERE employee_id = ? AND type = 'advance' AND is_settled = 0 ORDER BY id ASC`,
            [emp.id],
          );
          const grossEarned = round2(Math.max(0, base + bonuses - deductions));
          let advDeducted = 0;
          for (const adv of openAdvances) {
            if (round2(advDeducted + adv.amount) <= grossEarned) {
              advDeducted = round2(advDeducted + adv.amount);
              settledAdvanceIds.push(adv.id);
            }
          }
          const netSalary = round2(grossEarned - advDeducted);
          if (grossEarned <= 0 && advDeducted <= 0) continue;

          totalBase = round2(totalBase + base);
          totalBonuses = round2(totalBonuses + bonuses);
          totalDeductions = round2(totalDeductions + deductions);
          totalAdvancesDeducted = round2(totalAdvancesDeducted + advDeducted);
          totalGrossExpense = round2(totalGrossExpense + grossEarned);
          totalNetPaid = round2(totalNetPaid + netSalary);

          linesToInsert.push({
            employee_id: emp.id,
            employee_name_ar: emp.name_ar,
            base_salary: base,
            worked_hours: hours,
            bonuses,
            deductions,
            advances_deducted: advDeducted,
            net_salary: netSalary,
          });
        }

        if (totalGrossExpense <= 0) throw new Error('لا توجد مستحقات رواتب لصرفها في هذا الشهر');

        const runNo = generateSeqNo(store, 'hr_payroll_runs', 'run_no', 'PAY');
        const glLines: Array<{ account_code: string; debit: number; credit: number; memo: string }> = [
          { account_code: '5203', debit: totalGrossExpense, credit: 0, memo: `رواتب وأجور شهر ${monthYm} (${runNo})` },
        ];
        if (totalAdvancesDeducted > 0) {
          glLines.push({
            account_code: '1104',
            debit: 0,
            credit: totalAdvancesDeducted,
            memo: `استقطاع سلف الموظفين شهر ${monthYm}`,
          });
        }
        if (totalNetPaid > 0) {
          glLines.push({
            account_code: payAcct,
            debit: 0,
            credit: totalNetPaid,
            memo: `صرف صافي رواتب شهر ${monthYm}`,
          });
        }

        const jeId = postJournalEntry(store, {
          entry_date: todayIso(),
          description_ar: `كشف رواتب شهر ${monthYm} (${runNo})`,
          description_en: `Monthly Payroll Run ${monthYm} (${runNo})`,
          reference_type: 'payroll',
          lines: glLines,
        });

        const ins = store.run(
          `INSERT INTO hr_payroll_runs (
            run_no, month_ym, total_base, total_bonuses, total_deductions,
            total_advances_deducted, net_paid, payment_account_code, journal_entry_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [runNo, monthYm, totalBase, totalBonuses, totalDeductions, totalAdvancesDeducted, totalNetPaid, payAcct, jeId],
        );
        const newRunId = ins.lastInsertRowid;

        for (const ln of linesToInsert) {
          store.run(
            `INSERT INTO hr_payroll_lines (
              run_id, employee_id, employee_name_ar, base_salary, worked_hours,
              bonuses, deductions, advances_deducted, net_salary
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              newRunId,
              ln.employee_id,
              ln.employee_name_ar,
              ln.base_salary,
              ln.worked_hours,
              ln.bonuses,
              ln.deductions,
              ln.advances_deducted,
              ln.net_salary,
            ],
          );
        }
        for (const advId of settledAdvanceIds) {
          store.run('UPDATE hr_adjustments SET is_settled = 1 WHERE id = ?', [advId]);
        }
        return newRunId;
      });

      const run = store.get<Record<string, unknown>>('SELECT * FROM hr_payroll_runs WHERE id = ?', [runId]);
      const lines = store.all('SELECT * FROM hr_payroll_lines WHERE run_id = ?', [runId]);
      res.status(201).json({ ...run, lines });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // =========================================================================
  // PILLAR 6: MENU ENGINEERING & SMART REORDER PURCHASE ORDERS
  // =========================================================================
  app.get('/api/reports/menu-engineering', (req: Request, res: Response) => {
    try {
      const from = String(req.query.from || todayIso().slice(0, 4) + '-01-01');
      const to = String(req.query.to || todayIso());
      const rows = store.all<Record<string, unknown>>(
        `SELECT mi.id, mi.name_ar, mi.name_en, mi.price, COALESCE(mc.name_ar, '') AS category_name_ar,
                COALESCE(SUM(oi.quantity), 0) AS qty_sold,
                ROUND(COALESCE(SUM(oi.line_total), 0), 2) AS revenue,
                (
                  SELECT ROUND(COALESCE(SUM(r.quantity_required * ii.avg_cost), 0), 2)
                  FROM recipes r JOIN inventory_items ii ON ii.id = r.inventory_item_id
                  WHERE r.menu_item_id = mi.id
                ) AS recipe_cost
         FROM menu_items mi
         LEFT JOIN menu_categories mc ON mc.id = mi.category_id
         LEFT JOIN order_items oi ON oi.menu_item_id = mi.id
         LEFT JOIN orders o ON o.id = oi.order_id AND o.status = 'paid'
           AND substr(o.created_at, 1, 10) >= ? AND substr(o.created_at, 1, 10) <= ?
         WHERE mi.is_available = 1
         GROUP BY mi.id
         HAVING COALESCE(SUM(CASE WHEN o.id IS NOT NULL THEN oi.quantity ELSE 0 END), 0) > 0
         ORDER BY revenue DESC`,
        [from, to],
      );

      // Recalculate strictly from paid orders in range so LEFT JOIN doesn't count unpaid orders
      const exactRows = store.all<Record<string, unknown>>(
        `SELECT mi.id, mi.name_ar, mi.name_en, mi.price, COALESCE(mc.name_ar, '') AS category_name_ar,
                COALESCE(SUM(oi.quantity), 0) AS qty_sold,
                ROUND(COALESCE(SUM(oi.line_total), 0), 2) AS revenue,
                (
                  SELECT ROUND(COALESCE(SUM(r.quantity_required * ii.avg_cost), 0), 2)
                  FROM recipes r JOIN inventory_items ii ON ii.id = r.inventory_item_id
                  WHERE r.menu_item_id = mi.id
                ) AS recipe_cost
         FROM order_items oi
         JOIN orders o ON o.id = oi.order_id
         JOIN menu_items mi ON mi.id = oi.menu_item_id
         LEFT JOIN menu_categories mc ON mc.id = mi.category_id
         WHERE o.status = 'paid'
           AND substr(o.created_at, 1, 10) >= ? AND substr(o.created_at, 1, 10) <= ?
         GROUP BY mi.id
         ORDER BY revenue DESC`,
        [from, to],
      );

      const source = exactRows.length ? exactRows : rows;
      const enriched = source.map((r) => {
        const qty = Number(r.qty_sold || 0);
        const revenue = round2(Number(r.revenue || 0));
        const price = round2(Number(r.price || 0));
        const recipeCost = Number(r.recipe_cost || 0);
        const unitCost = recipeCost > 0 ? round2(recipeCost) : round2(price * 0.35);
        const avgSellingPrice = qty > 0 ? round2(revenue / qty) : price;
        const unitProfit = round2(avgSellingPrice - unitCost);
        const totalCost = round2(unitCost * qty);
        const totalProfit = round2(revenue - totalCost);
        const marginPct = avgSellingPrice > 0 ? round2((unitProfit / avgSellingPrice) * 100) : 0;
        return {
          id: Number(r.id),
          name_ar: String(r.name_ar),
          name_en: String(r.name_en),
          category_name_ar: String(r.category_name_ar),
          qty_sold: qty,
          revenue,
          unit_cost: unitCost,
          unit_profit: unitProfit,
          total_profit: totalProfit,
          margin_pct: marginPct,
        };
      });

      const avgQty = enriched.length ? enriched.reduce((s, i) => s + i.qty_sold, 0) / enriched.length : 0;
      const avgUnitProfit = enriched.length ? enriched.reduce((s, i) => s + i.unit_profit, 0) / enriched.length : 0;

      const items = enriched.map((it) => {
        const highPop = it.qty_sold >= avgQty;
        const highProfit = it.unit_profit >= avgUnitProfit;
        const quadrant =
          highPop && highProfit
            ? 'star'
            : highPop && !highProfit
              ? 'plowhorse'
              : !highPop && highProfit
                ? 'puzzle'
                : 'dog';
        const advice_ar =
          quadrant === 'star'
            ? 'نجم القائمة — حافظ على الجودة وروّج له كصنف مميز'
            : quadrant === 'plowhorse'
              ? 'مبيعات عالية وربح متوسط — راجع التكلفة أو ارفع السعر قليلاً'
              : quadrant === 'puzzle'
                ? 'ربح ممتاز ومبيعات قليلة — أبرز الصنف في المنيو والعروض'
                : 'أداء ضعيف — طوّر الوصفة أو استبدله بصنف أقوى';
        const advice_en =
          quadrant === 'star'
            ? 'Star — Maintain quality & feature prominently'
            : quadrant === 'plowhorse'
              ? 'Plowhorse — Review recipe cost or raise price slightly'
              : quadrant === 'puzzle'
                ? 'Puzzle — High margin! Promote in combos & signage'
                : 'Dog — Re-engineer recipe or consider replacing';
        return { ...it, quadrant, advice_ar, advice_en };
      });

      res.json({
        from,
        to,
        avg_qty: round2(avgQty),
        avg_unit_profit: round2(avgUnitProfit),
        summary: {
          stars: items.filter((i) => i.quadrant === 'star').length,
          plowhorses: items.filter((i) => i.quadrant === 'plowhorse').length,
          puzzles: items.filter((i) => i.quadrant === 'puzzle').length,
          dogs: items.filter((i) => i.quadrant === 'dog').length,
          total_profit: round2(items.reduce((s, i) => s + i.total_profit, 0)),
        },
        items,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/inventory/reorder-suggestions', (_req: Request, res: Response) => {
    try {
      const lowItems = store.all<Record<string, unknown>>(
        `SELECT * FROM inventory_items WHERE quantity <= reorder_level ORDER BY (reorder_level - quantity) DESC`,
      );
      const suggestions = lowItems.map((it) => {
        const qty = Number(it.quantity || 0);
        const reorder = Number(it.reorder_level || 5);
        const suggestedQty = round2(Math.max(reorder * 2 - qty, reorder || 5));
        const unitCost = round2(Number(it.avg_cost || 0));
        return {
          ...it,
          suggested_qty: suggestedQty,
          estimated_cost: round2(suggestedQty * unitCost),
        };
      });
      res.json({
        count: suggestions.length,
        estimated_total: round2(suggestions.reduce((s, x) => s + x.estimated_cost, 0)),
        items: suggestions,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/inventory/smart-po', (req: Request, res: Response) => {
    try {
      const b = req.body || {};
      const supplierId = Number(b.supplier_id);
      const paymentStatus = (b.payment_status || 'credit') as 'paid_cash' | 'paid_bank' | 'credit';
      const items: Array<{ inventory_item_id: number; quantity: number; unit_cost: number }> = b.items || [];
      if (!supplierId || !items.length) {
        res.status(400).json({ error: 'يرجى اختيار المورد وإضافة صنف واحد على الأقل' });
        return;
      }
      const settings = store.get<RestaurantSettings>('SELECT * FROM settings WHERE id = 1')!;
      const taxRate = settings.tax_enabled !== 0 ? Number(settings.tax_rate || 0) : 0;

      const purchaseId = store.transaction(() => {
        const invoiceNo = generateSeqNo(store, 'purchases', 'invoice_no', 'PO');
        let subtotal = 0;
        const resolved = items.map((it) => {
          const qty = Math.max(0.1, Number(it.quantity || 1));
          const cost = Math.max(0, Number(it.unit_cost || 0));
          const lineTotal = round2(qty * cost);
          subtotal = round2(subtotal + lineTotal);
          return { inventory_item_id: Number(it.inventory_item_id), quantity: qty, unit_cost: cost, line_total: lineTotal };
        });
        const taxAmount = round2((subtotal * taxRate) / 100);
        const totalAmount = round2(subtotal + taxAmount);
        const paidAmount = paymentStatus === 'credit' ? 0 : totalAmount;

        const ins = store.run(
          `INSERT INTO purchases (invoice_no, supplier_id, invoice_date, payment_status, subtotal, tax_amount, total_amount, paid_amount, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [invoiceNo, supplierId, todayIso(), paymentStatus, subtotal, taxAmount, totalAmount, paidAmount, String(b.notes || 'أمر شراء تلقائي للنواقص (Smart PO)')],
        );
        const pid = ins.lastInsertRowid;

        for (const r of resolved) {
          store.run(
            `INSERT INTO purchase_items (purchase_id, inventory_item_id, quantity, unit_cost, line_total) VALUES (?, ?, ?, ?, ?)`,
            [pid, r.inventory_item_id, r.quantity, r.unit_cost, r.line_total],
          );
          const cur = store.get<{ quantity: number; avg_cost: number }>('SELECT quantity, avg_cost FROM inventory_items WHERE id = ?', [
            r.inventory_item_id,
          ]);
          const curQty = Number(cur?.quantity || 0);
          const curAvg = Number(cur?.avg_cost || 0);
          const newQty = round2(curQty + r.quantity);
          const newAvg = newQty > 0 ? round2((curQty * curAvg + r.quantity * r.unit_cost) / newQty) : r.unit_cost;
          store.run(
            `UPDATE inventory_items SET quantity = ?, avg_cost = ?, updated_at = datetime('now') WHERE id = ?`,
            [newQty, newAvg, r.inventory_item_id],
          );
          if (newAvg > curAvg) {
            recordIngredientCostSpike(store, r.inventory_item_id, curAvg, newAvg);
          }
          store.run(
            `INSERT INTO stock_movements (inventory_item_id, movement_type, quantity_delta, unit_cost, total_cost, reference_type, reference_id, notes)
             VALUES (?, 'purchase', ?, ?, ?, 'purchase', ?, ?)`,
            [r.inventory_item_id, r.quantity, r.unit_cost, r.line_total, String(pid), `أمر شراء ذكي ${invoiceNo}`],
          );
        }

        const creditAcct = paymentStatus === 'paid_cash' ? '1101' : paymentStatus === 'paid_bank' ? '1102' : '2101';
        const lines: Array<{ account_code: string; debit: number; credit: number; memo: string }> = [
          { account_code: '1201', debit: subtotal, credit: 0, memo: `مشتريات مخزون ${invoiceNo}` },
        ];
        if (taxAmount > 0) {
          lines.push({ account_code: '2103', debit: taxAmount, credit: 0, memo: `ضريبة مدخلات ${invoiceNo}` });
        }
        lines.push({ account_code: creditAcct, debit: 0, credit: totalAmount, memo: `سداد/استحقاق أمر شراء ${invoiceNo}` });
        postJournalEntry(store, {
          entry_date: todayIso(),
          description_ar: `أمر شراء ذكي للنواقص ${invoiceNo}`,
          description_en: `Smart Reorder PO ${invoiceNo}`,
          reference_type: 'purchase',
          reference_id: pid,
          lines,
        });
        return pid;
      });

      const created = store.get<Record<string, unknown>>('SELECT * FROM purchases WHERE id = ?', [purchaseId]);
      res.status(201).json(created);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // =========================================================================
  // PILLAR 7: MULTI-TREASURY TRANSFERS & LOSS PREVENTION REPORT
  // =========================================================================
  app.get('/api/treasury/overview', (_req: Request, res: Response) => {
    try {
      const codes = ['1101', '1106', '1102', '1107', '1103'];
      const accounts = codes.map((code) => {
        const meta = store.get<{ code: string; name_ar: string; name_en: string; subtype: string }>(
          'SELECT code, name_ar, name_en, subtype FROM accounts WHERE code = ?',
          [code],
        );
        return {
          code,
          name_ar: meta?.name_ar || code,
          name_en: meta?.name_en || code,
          subtype: meta?.subtype || 'cash',
          balance: getAcctBalance(store, code),
        };
      });
      const transfers = store.all(
        `SELECT t.*, fa.name_ar AS from_name_ar, ta.name_ar AS to_name_ar
         FROM treasury_transfers t
         LEFT JOIN accounts fa ON fa.code = t.from_account_code
         LEFT JOIN accounts ta ON ta.code = t.to_account_code
         ORDER BY t.id DESC LIMIT 60`,
      );
      res.json({
        total_liquid: round2(accounts.filter((a) => a.code !== '1103').reduce((s, a) => s + a.balance, 0)),
        accounts,
        transfers,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/treasury/transfers', (req: Request, res: Response) => {
    try {
      const b = req.body || {};
      const fromCode = String(b.from_account_code || '').trim();
      const toCode = String(b.to_account_code || '').trim();
      const amount = round2(Number(b.amount || 0));
      if (!fromCode || !toCode || fromCode === toCode || amount <= 0) {
        res.status(400).json({ error: 'يرجى اختيار حسابين مختلفين ومبلغ أكبر من صفر' });
        return;
      }

      const transferId = store.transaction(() => {
        const trNo = generateSeqNo(store, 'treasury_transfers', 'transfer_no', 'TRF');
        const jeId = postJournalEntry(store, {
          entry_date: todayIso(),
          description_ar: `تحويل بين الخزائن (${trNo}): من ${fromCode} إلى ${toCode}`,
          description_en: `Treasury Transfer (${trNo}): ${fromCode} -> ${toCode}`,
          reference_type: 'treasury_transfer',
          lines: [
            { account_code: toCode, debit: amount, credit: 0, memo: `وارد تحويل خزنة ${trNo}` },
            { account_code: fromCode, debit: 0, credit: amount, memo: `صادر تحويل خزنة ${trNo}` },
          ],
        });
        const ins = store.run(
          `INSERT INTO treasury_transfers (transfer_no, from_account_code, to_account_code, amount, notes, created_by, journal_entry_id)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [trNo, fromCode, toCode, amount, String(b.notes || ''), b.user_id ? Number(b.user_id) : null, jeId],
        );
        logAudit(store, {
          user_id: b.user_id ? Number(b.user_id) : null,
          action: 'treasury_transfer',
          entity_type: 'treasury',
          entity_id: trNo,
          amount,
          details: `تحويل ${amount} من ${fromCode} إلى ${toCode}`,
        });
        return ins.lastInsertRowid;
      });
      res.status(201).json(store.get('SELECT * FROM treasury_transfers WHERE id = ?', [transferId]));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/audit-logs/drawer-open', (req: Request, res: Response) => {
    try {
      const b = req.body || {};
      logAudit(store, {
        user_id: b.user_id ? Number(b.user_id) : null,
        user_name: String(b.user_name || ''),
        action: 'drawer_open_no_sale',
        entity_type: 'cash_drawer',
        entity_id: 'manual',
        amount: 0,
        details: String(b.reason || 'فتح درج الكاشير يدوياً بدون عملية بيع'),
      });
      res.status(201).json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/reports/loss-prevention', (req: Request, res: Response) => {
    try {
      const from = String(req.query.from || todayIso().slice(0, 8) + '01');
      const to = String(req.query.to || todayIso());
      const events = store.all<Record<string, unknown>>(
        `SELECT * FROM audit_logs
         WHERE substr(created_at, 1, 10) >= ? AND substr(created_at, 1, 10) <= ?
           AND action IN ('item_void', 'order_refund', 'order_discount', 'drawer_open_no_sale')
         ORDER BY id DESC LIMIT 200`,
        [from, to],
      );
      const shortages = store.all<Record<string, unknown>>(
        `SELECT s.id, s.shift_no, s.cashier_id, COALESCE(u.name_ar, 'Cashier') AS cashier_name,
                s.variance AS cash_variance, s.closed_at
         FROM shifts s LEFT JOIN users u ON u.id = s.cashier_id
         WHERE s.status = 'closed' AND s.variance < -0.01
           AND substr(COALESCE(s.closed_at, s.opened_at), 1, 10) >= ?
           AND substr(COALESCE(s.closed_at, s.opened_at), 1, 10) <= ?
         ORDER BY s.id DESC`,
        [from, to],
      );

      // Group risk stats per staff member
      const byStaff = new Map<
        string,
        {
          user_name: string;
          voids_count: number;
          voids_amount: number;
          refunds_count: number;
          refunds_amount: number;
          discounts_count: number;
          discounts_amount: number;
          drawer_opens: number;
          shortages_count: number;
          shortages_amount: number;
        }
      >();
      const getRow = (name: string) => {
        const key = name || 'System';
        let r = byStaff.get(key);
        if (!r) {
          r = {
            user_name: key,
            voids_count: 0,
            voids_amount: 0,
            refunds_count: 0,
            refunds_amount: 0,
            discounts_count: 0,
            discounts_amount: 0,
            drawer_opens: 0,
            shortages_count: 0,
            shortages_amount: 0,
          };
          byStaff.set(key, r);
        }
        return r;
      };

      for (const ev of events) {
        const r = getRow(String(ev.user_name || 'System'));
        const amt = round2(Number(ev.amount || 0));
        if (ev.action === 'item_void') {
          r.voids_count++;
          r.voids_amount = round2(r.voids_amount + amt);
        } else if (ev.action === 'order_refund') {
          r.refunds_count++;
          r.refunds_amount = round2(r.refunds_amount + amt);
        } else if (ev.action === 'order_discount') {
          r.discounts_count++;
          r.discounts_amount = round2(r.discounts_amount + amt);
        } else if (ev.action === 'drawer_open_no_sale') {
          r.drawer_opens++;
        }
      }
      for (const sh of shortages) {
        const r = getRow(String(sh.cashier_name || 'Cashier'));
        r.shortages_count++;
        r.shortages_amount = round2(r.shortages_amount + Math.abs(Number(sh.cash_variance || 0)));
      }

      const staffSummary = Array.from(byStaff.values()).sort(
        (a, b) =>
          b.voids_amount + b.refunds_amount + b.shortages_amount - (a.voids_amount + a.refunds_amount + a.shortages_amount),
      );
      res.json({
        from,
        to,
        totals: {
          voids_count: staffSummary.reduce((s, r) => s + r.voids_count, 0),
          voids_amount: round2(staffSummary.reduce((s, r) => s + r.voids_amount, 0)),
          refunds_count: staffSummary.reduce((s, r) => s + r.refunds_count, 0),
          refunds_amount: round2(staffSummary.reduce((s, r) => s + r.refunds_amount, 0)),
          discounts_amount: round2(staffSummary.reduce((s, r) => s + r.discounts_amount, 0)),
          drawer_opens: staffSummary.reduce((s, r) => s + r.drawer_opens, 0),
          shortages_amount: round2(staffSummary.reduce((s, r) => s + r.shortages_amount, 0)),
        },
        staff_summary: staffSummary,
        shortages,
        events,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // =========================================================================
  // PILLAR 8: CUSTOMER PREPAID WALLET & GIFT CARDS
  // =========================================================================
  app.get('/api/customers/:id/wallet', (req: Request, res: Response) => {
    try {
      const cid = Number(req.params.id);
      const cust = store.get<Record<string, unknown>>('SELECT id, name, phone, wallet_balance FROM customers WHERE id = ?', [cid]);
      if (!cust) {
        res.status(404).json({ error: 'Customer not found' });
        return;
      }
      const transactions = store.all('SELECT * FROM wallet_transactions WHERE customer_id = ? ORDER BY id DESC LIMIT 100', [cid]);
      res.json({ customer: cust, transactions });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/customers/:id/wallet/topup', (req: Request, res: Response) => {
    try {
      const cid = Number(req.params.id);
      const b = req.body || {};
      const amount = round2(Number(b.amount || 0));
      const payMethod = String(b.payment_method || 'cash');
      if (amount <= 0) {
        res.status(400).json({ error: 'مبلغ الشحن يجب أن يكون أكبر من صفر' });
        return;
      }
      const cust = store.get<{ id: number; name: string; wallet_balance: number }>(
        'SELECT id, name, wallet_balance FROM customers WHERE id = ?',
        [cid],
      );
      if (!cust) {
        res.status(404).json({ error: 'العميل غير موجود' });
        return;
      }

      const debitAcct = payMethod === 'card' || payMethod === 'bank' ? '1102' : '1101';
      const newBalance = store.transaction(() => {
        const nextBal = round2(Number(cust.wallet_balance || 0) + amount);
        store.run('UPDATE customers SET wallet_balance = ? WHERE id = ?', [nextBal, cid]);
        const jeId = postJournalEntry(store, {
          entry_date: todayIso(),
          description_ar: `شحن محفظة العميل: ${cust.name}`,
          description_en: `Customer Wallet Top-Up: ${cust.name}`,
          reference_type: 'wallet_topup',
          reference_id: cid,
          lines: [
            { account_code: debitAcct, debit: amount, credit: 0, memo: `تحصيل شحن محفظة ${cust.name}` },
            { account_code: '2105', debit: 0, credit: amount, memo: `رصيد مسبق الدفع للعميل ${cust.name}` },
          ],
        });
        store.run(
          `INSERT INTO wallet_transactions (customer_id, type, amount, balance_after, payment_method, notes, journal_entry_id)
           VALUES (?, 'topup', ?, ?, ?, ?, ?)`,
          [cid, amount, nextBal, payMethod, String(b.notes || 'شحن رصيد محفظة'), jeId],
        );
        return nextBal;
      });
      res.status(201).json({ ok: true, customer_id: cid, wallet_balance: newBalance });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/gift-cards', (_req: Request, res: Response) => {
    res.json(store.all('SELECT * FROM gift_cards ORDER BY id DESC'));
  });

  app.post('/api/gift-cards', (req: Request, res: Response) => {
    try {
      const b = req.body || {};
      const amount = round2(Number(b.initial_amount || b.amount || 0));
      const payMethod = String(b.payment_method || 'cash');
      if (amount <= 0) {
        res.status(400).json({ error: 'قيمة بطاقة الهدية يجب أن تكون أكبر من صفر' });
        return;
      }
      const code =
        String(b.code || '')
          .trim()
          .toUpperCase() || `GIFT-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
      const debitAcct = payMethod === 'card' || payMethod === 'bank' ? '1102' : '1101';

      const id = store.transaction(() => {
        const jeId = postJournalEntry(store, {
          entry_date: todayIso(),
          description_ar: `إصدار بطاقة هدية ${code}`,
          description_en: `Gift Card Issued ${code}`,
          reference_type: 'gift_card',
          lines: [
            { account_code: debitAcct, debit: amount, credit: 0, memo: `تحصيل بطاقة هدية ${code}` },
            { account_code: '2105', debit: 0, credit: amount, memo: `التزام بطاقة هدية ${code}` },
          ],
        });
        const ins = store.run(
          `INSERT INTO gift_cards (code, initial_amount, remaining_amount, customer_name, customer_phone, payment_method, expires_at, is_active, journal_entry_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`,
          [
            code,
            amount,
            amount,
            String(b.customer_name || '').trim(),
            String(b.customer_phone || '').trim(),
            payMethod,
            String(b.expires_at || ''),
            jeId,
          ],
        );
        return ins.lastInsertRowid;
      });
      res.status(201).json(store.get('SELECT * FROM gift_cards WHERE id = ?', [id]));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/gift-cards/validate', (req: Request, res: Response) => {
    try {
      const code = String(req.body?.code || '').trim().toUpperCase();
      if (!code) {
        res.status(400).json({ error: 'أدخل كود البطاقة' });
        return;
      }
      const card = store.get<Record<string, unknown>>('SELECT * FROM gift_cards WHERE UPPER(code) = ? AND is_active = 1', [code]);
      if (!card) {
        res.status(404).json({ error: 'بطاقة الهدية غير موجودة أو غير مفعلة / Gift card not found' });
        return;
      }
      if (card.expires_at && String(card.expires_at) < todayIso()) {
        res.status(400).json({ error: 'بطاقة الهدية منتهية الصلاحية / Gift card expired' });
        return;
      }
      if (Number(card.remaining_amount || 0) <= 0) {
        res.status(400).json({ error: 'رصيد بطاقة الهدية مستنفد بالكامل / Gift card balance is 0' });
        return;
      }
      res.json({ ok: true, card });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });
}
