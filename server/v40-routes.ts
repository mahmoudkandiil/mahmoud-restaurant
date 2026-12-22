import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import type { SqliteStore } from './db.js';
import type { RestaurantSettings } from './types.js';
import {
  createRateLimiter,
  createSession,
  deleteSession,
  findUserByPin,
  hashPin,
  isLoopbackRequest,
  sanitizeUser,
} from './auth.js';
import {
  buildZatcaPhase2Invoice,
  generateZatcaPhase2Keypair,
  getGenesisPih,
} from './zatca-phase2.js';

function round2(n: number): number {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function nowIso(): string {
  return new Date().toISOString();
}

/**
 * Compute recipe cost of a menu item (or combo item) given current inventory avg_cost.
 */
function computeMenuItemCost(
  store: SqliteStore,
  menuItemId: number,
  overrideInvId?: number,
  overrideAvgCost?: number,
): number {
  const direct = store.all<{ inventory_item_id: number; quantity_required: number; avg_cost: number }>(
    `SELECT r.inventory_item_id, r.quantity_required, i.avg_cost
     FROM recipes r JOIN inventory_items i ON i.id = r.inventory_item_id
     WHERE r.menu_item_id = ?`,
    [menuItemId],
  );
  let total = 0;
  for (const r of direct) {
    const unitCost =
      overrideInvId !== undefined && Number(r.inventory_item_id) === overrideInvId && overrideAvgCost !== undefined
        ? overrideAvgCost
        : Number(r.avg_cost || 0);
    total += Number(r.quantity_required || 0) * unitCost;
  }
  const comps = store.all<{ component_menu_item_id: number; quantity: number }>(
    'SELECT component_menu_item_id, quantity FROM combo_items WHERE combo_menu_item_id = ?',
    [menuItemId],
  );
  for (const c of comps) {
    total += computeMenuItemCost(store, Number(c.component_menu_item_id), overrideInvId, overrideAvgCost) * Number(c.quantity || 1);
  }
  return round2(total);
}

/**
 * Detects menu items impacted by an ingredient cost increase and records an alert
 * in `ingredient_cost_alerts` with margin impact & suggested new selling price.
 */
export function recordIngredientCostSpike(
  store: SqliteStore,
  inventoryItemId: number,
  oldAvgCost: number,
  newAvgCost: number,
): Record<string, unknown> | null {
  const oldC = round2(oldAvgCost);
  const newC = round2(newAvgCost);
  if (newC <= oldC || newC <= 0) return null;
  const pct = oldC > 0 ? round2(((newC - oldC) / oldC) * 100) : 100;
  if (oldC > 0 && pct < 1) return null;

  const inv = store.get<{ id: number; name_ar: string; name_en: string }>(
    'SELECT id, name_ar, name_en FROM inventory_items WHERE id = ?',
    [inventoryItemId],
  );
  if (!inv) return null;

  // Find direct menu items using this ingredient + any combos containing them
  const directRows = store.all<{ id: number; name_ar: string; name_en: string; price: number }>(
    `SELECT DISTINCT mi.id, mi.name_ar, mi.name_en, mi.price
     FROM recipes r JOIN menu_items mi ON mi.id = r.menu_item_id
     WHERE r.inventory_item_id = ?`,
    [inventoryItemId],
  );
  const affectedMap = new Map<number, { id: number; name_ar: string; name_en: string; price: number }>();
  for (const d of directRows) affectedMap.set(Number(d.id), d);

  if (directRows.length > 0) {
    const directIds = directRows.map((d) => Number(d.id));
    const comboRows = store.all<{ id: number; name_ar: string; name_en: string; price: number }>(
      `SELECT DISTINCT mi.id, mi.name_ar, mi.name_en, mi.price
       FROM combo_items ci JOIN menu_items mi ON mi.id = ci.combo_menu_item_id
       WHERE ci.component_menu_item_id IN (${directIds.map(() => '?').join(',')})`,
      directIds,
    );
    for (const c of comboRows) affectedMap.set(Number(c.id), c);
  }

  const affectedItems = Array.from(affectedMap.values()).map((mi) => {
    const price = round2(Number(mi.price || 0));
    const oldItemCost = computeMenuItemCost(store, Number(mi.id), inventoryItemId, oldC);
    const newItemCost = computeMenuItemCost(store, Number(mi.id), inventoryItemId, newC);
    const oldMarginPct = price > 0 ? round2(((price - oldItemCost) / price) * 100) : 0;
    const newMarginPct = price > 0 ? round2(((price - newItemCost) / price) * 100) : 0;
    const targetMargin = oldMarginPct > 10 ? oldMarginPct : 65;
    const suggestedPrice =
      targetMargin < 95 ? round2(newItemCost / (1 - targetMargin / 100)) : round2(price + (newItemCost - oldItemCost));
    return {
      menu_item_id: Number(mi.id),
      name_ar: mi.name_ar,
      name_en: mi.name_en,
      current_price: price,
      old_cost: oldItemCost,
      new_cost: newItemCost,
      old_margin_pct: oldMarginPct,
      new_margin_pct: newMarginPct,
      margin_drop_pct: round2(oldMarginPct - newMarginPct),
      suggested_price: Math.max(price, suggestedPrice),
    };
  });

  const ins = store.run(
    `INSERT INTO ingredient_cost_alerts
       (inventory_item_id, ingredient_name_ar, ingredient_name_en, old_avg_cost, new_avg_cost, increase_pct, affected_items_json)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [inventoryItemId, inv.name_ar, inv.name_en, oldC, newC, pct, JSON.stringify(affectedItems)],
  );

  return {
    id: ins.lastInsertRowid,
    inventory_item_id: inventoryItemId,
    ingredient_name_ar: inv.name_ar,
    ingredient_name_en: inv.name_en,
    old_avg_cost: oldC,
    new_avg_cost: newC,
    increase_pct: pct,
    affected_items: affectedItems,
  };
}

/**
 * Generate & store ZATCA Phase 2 UBL 2.1 XML, SHA-256 hash chain (ICV/PIH), and Phase 2 QR on an order.
 */
export function generateAndStoreZatcaPhase2ForOrder(store: SqliteStore, orderId: number) {
  const settings = store.get<RestaurantSettings>('SELECT * FROM settings WHERE id = 1');
  const order = store.get<Record<string, any>>('SELECT * FROM orders WHERE id = ?', [orderId]);
  if (!order) throw new Error('الطلب غير موجود / Order not found');

  const items = store.all<Record<string, any>>(
    'SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC',
    [orderId],
  );
  const taxRate = settings?.tax_enabled === 0 ? 0 : Number(settings?.tax_rate ?? 15);
  const taxInclusive = settings?.tax_inclusive !== 0;

  let icv = Number(order.zatca_icv || 0);
  let prevHash = String(order.zatca_prev_hash || '');
  const uuid = String(order.zatca_uuid || '') || crypto.randomUUID();

  if (!icv) {
    icv = Number(settings?.zatca_icv_counter || 0) + 1;
    prevHash = String(settings?.zatca_last_hash || '') || getGenesisPih();
  }

  const createdStr = String(order.created_at || nowIso());
  const issueDate = createdStr.slice(0, 10);
  const issueTime = createdStr.includes('T')
    ? createdStr.slice(11, 19)
    : createdStr.length >= 19
      ? createdStr.slice(11, 19)
      : '12:00:00';

  const lines = items.map((it, idx) => {
    const qty = Number(it.quantity || 1);
    const lineTotal = Number(it.line_total || 0);
    const lineExcl = taxInclusive && taxRate > 0 ? round2(lineTotal / (1 + taxRate / 100)) : round2(lineTotal);
    const lineTax = taxInclusive && taxRate > 0 ? round2(lineTotal - lineExcl) : round2(lineExcl * (taxRate / 100));
    return {
      id: idx + 1,
      name: String(it.item_name_ar || it.item_name_en || 'صنف'),
      quantity: qty,
      unitPriceExclTax: qty > 0 ? round2(lineExcl / qty) : lineExcl,
      lineExtensionAmount: lineExcl,
      taxAmount: lineTax,
      taxPercent: taxRate,
    };
  });

  const isCorporate = Number(order.is_b2b_invoice || 0) === 1 && Boolean(order.buyer_vat_number);
  const artifact = buildZatcaPhase2Invoice({
    orderNumber: String(order.order_no),
    uuid,
    icv,
    previousInvoiceHash: prevHash,
    issueDate,
    issueTime,
    currencyCode: String(settings?.currency_code || 'SAR'),
    invoiceType: isCorporate ? 'standard' : 'simplified',
    seller: {
      nameAr: String(settings?.restaurant_name_ar || 'Mahmoud restaurant'),
      nameEn: String(settings?.restaurant_name_en || 'Mahmoud restaurant'),
      vatNumber: String(settings?.vat_number || '300000000000003'),
      crn: String(settings?.zatca_crn || settings?.cr_number || '1010000000'),
      street: String(settings?.zatca_street || settings?.address_ar || 'Main Street'),
      building: String(settings?.zatca_building || '1234'),
      district: String(settings?.zatca_district || 'Central'),
      city: String(settings?.zatca_city || 'الرياض'),
      postalCode: String(settings?.zatca_postal_code || '11564'),
    },
    buyer: isCorporate
      ? {
          name: String(order.buyer_company_name || ''),
          vatNumber: String(order.buyer_vat_number || ''),
          address: String(order.buyer_address || ''),
        }
      : undefined,
    subtotalExclTax: round2(Number(order.subtotal || 0)),
    discountAmount: round2(Number(order.discount_amount || 0)),
    taxAmount: round2(Number(order.tax_amount || 0)),
    totalInclTax: round2(Number(order.total_amount || 0)),
    taxRate,
    lines,
    privateKeyPem: String(settings?.zatca_private_key || '') || undefined,
    certificateBase64: String(settings?.zatca_csid || '') || undefined,
  });

  store.transaction(() => {
    store.run(
      `UPDATE orders
       SET zatca_uuid = ?, zatca_icv = ?, zatca_hash = ?, zatca_prev_hash = ?,
           zatca_xml = ?, zatca_qr_tlv = ?, zatca_status = CASE WHEN zatca_status IN ('cleared','reported') THEN zatca_status ELSE 'generated' END
       WHERE id = ?`,
      [artifact.uuid, artifact.icv, artifact.invoiceHash, artifact.prevHash, artifact.xml, artifact.qrBase64, orderId],
    );
    if (icv > Number(settings?.zatca_icv_counter || 0)) {
      store.run(
        `UPDATE settings SET zatca_icv_counter = ?, zatca_last_hash = ? WHERE id = 1`,
        [icv, artifact.invoiceHash],
      );
    }
  });

  return artifact;
}

/**
 * Helper used by `server/index.ts` daily scheduler and `POST /api/backup/cloud-sync`.
 */
export function runCloudBackupSync(store: SqliteStore): {
  synced: boolean;
  filePath?: string;
  latestPath?: string;
  error?: string;
} {
  const settings = store.get<RestaurantSettings>('SELECT * FROM settings WHERE id = 1');
  const syncDir = String(settings?.cloud_sync_path || '').trim();
  if (!syncDir) {
    return { synced: false, error: 'لم يتم تحديد مجلد المزامنة السحابية (مثل Google Drive / OneDrive)' };
  }
  const resolvedDir = path.resolve(syncDir);
  if (!fs.existsSync(resolvedDir)) {
    fs.mkdirSync(resolvedDir, { recursive: true });
  }
  store.flushNow();
  const buf = store.exportBuffer();
  const dateStr = todayIso();
  const datedFile = path.join(resolvedDir, `mahmoud-restaurant-cloud-${dateStr}.db`);
  const latestFile = path.join(resolvedDir, `mahmoud-restaurant-latest.db`);
  fs.writeFileSync(datedFile, buf);
  fs.writeFileSync(latestFile, buf);
  store.run('UPDATE settings SET last_cloud_sync_at = ? WHERE id = 1', [nowIso()]);
  return { synced: true, filePath: datedFile, latestPath: latestFile };
}

export function registerV40Routes(app: Express, store: SqliteStore): void {
  const feedbackRateLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 15,
    message: 'تم إرسال عدة تقييمات مؤخراً، يرجى المحاولة بعد دقيقة.',
  });

  // =========================================================================
  // 1. AUTHENTICATION & SESSIONS
  // =========================================================================
  app.get('/api/auth/me', (req: Request, res: Response) => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Not authenticated' });
      return;
    }
    res.json({ user: req.authUser });
  });

  app.post('/api/auth/auto-login', (req: Request, res: Response) => {
    const settings = store.get<RestaurantSettings>('SELECT * FROM settings WHERE id = 1');
    if (!isLoopbackRequest(req)) {
      res.status(403).json({ error: 'الدخول التلقائي مسموح من الجهاز الرئيسي فقط' });
      return;
    }
    if (settings && Number(settings.require_pin_on_startup) === 1 && Number(settings.setup_completed) === 1) {
      res.status(401).json({ error: 'مطلوب إدخال رقم PIN للدخول' });
      return;
    }
    const admin = store.get<Record<string, any>>(
      "SELECT id, name_ar, name_en, role, phone, monthly_salary, is_active FROM users WHERE is_active = 1 AND role = 'admin' ORDER BY id ASC LIMIT 1",
    ) || store.get<Record<string, any>>(
      'SELECT id, name_ar, name_en, role, phone, monthly_salary, is_active FROM users WHERE is_active = 1 ORDER BY id ASC LIMIT 1',
    );
    if (!admin) {
      res.status(404).json({ error: 'No active user found' });
      return;
    }
    const user = {
      id: Number(admin.id),
      name_ar: String(admin.name_ar),
      name_en: String(admin.name_en),
      role: admin.role,
      phone: String(admin.phone || ''),
      monthly_salary: Number(admin.monthly_salary || 0),
      is_active: Number(admin.is_active || 1),
    };
    const sess = createSession(store, user);
    res.json({ ...user, token: sess.token, expires_at: sess.expires_at });
  });

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    if (req.sessionToken) {
      deleteSession(store, req.sessionToken);
    }
    res.json({ ok: true });
  });

  app.post('/api/auth/change-pin', (req: Request, res: Response) => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Not authenticated' });
      return;
    }
    const { current_pin, new_pin } = req.body || {};
    if (!new_pin || String(new_pin).trim().length < 4) {
      res.status(400).json({ error: 'يجب أن يكون رقم PIN الجديد 4 أرقام على الأقل' });
      return;
    }
    const verified = findUserByPin(store, String(current_pin || ''));
    if (!verified || verified.id !== req.authUser.id) {
      res.status(401).json({ error: 'رقم PIN الحالي غير صحيح' });
      return;
    }
    store.run("UPDATE users SET pin_hash = ?, pin = '***' WHERE id = ?", [hashPin(String(new_pin)), req.authUser.id]);
    res.json({ ok: true });
  });

  // =========================================================================
  // 2. CUSTOM COMMERCIAL SUB-PRINTERS / KITCHEN STATIONS (UNLIMITED & RENAMEABLE)
  // =========================================================================
  app.get('/api/kitchen-printers', (_req: Request, res: Response) => {
    try {
      const printers = store.all<Record<string, any>>(
        'SELECT * FROM kitchen_printers ORDER BY sort_order ASC, id ASC',
      );
      const cats = store.all<{ id: number; name_ar: string; name_en: string; kitchen_printer_id: number | null; printer_name: string }>(
        'SELECT id, name_ar, name_en, kitchen_printer_id, printer_name FROM menu_categories ORDER BY sort_order ASC, id ASC',
      );
      const itemOverrides = store.all<{ id: number; name_ar: string; name_en: string; kitchen_printer_id: number | null }>(
        'SELECT id, name_ar, name_en, kitchen_printer_id FROM menu_items WHERE kitchen_printer_id IS NOT NULL ORDER BY id ASC',
      );
      const enriched = printers.map((p) => ({
        ...p,
        assigned_categories: cats.filter((c) => Number(c.kitchen_printer_id) === Number(p.id)),
        assigned_items: itemOverrides.filter((it) => Number(it.kitchen_printer_id) === Number(p.id)),
      }));
      res.json(enriched);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/kitchen-printers', (req: Request, res: Response) => {
    try {
      const b = req.body || {};
      const nameAr = String(b.name_ar || '').trim();
      if (!nameAr) {
        res.status(400).json({ error: 'اسم الطابعة الفرعية مطلوب / Sub-printer name is required' });
        return;
      }
      const nameEn = String(b.name_en || nameAr).trim();
      const deviceName = String(b.device_name || '').trim();
      const headerAr = String(b.header_title_ar || nameAr).trim();
      const headerEn = String(b.header_title_en || nameEn).trim();
      const paperWidth = b.paper_width === '58mm' ? '58mm' : '80mm';
      const copies = Math.min(5, Math.max(1, Number(b.copies || 1)));
      const autoPrint = b.auto_print === false || b.auto_print === 0 ? 0 : 1;
      const color = String(b.color || '#b45309').trim();
      const sortOrder = Number(b.sort_order ?? 10);

      const ins = store.run(
        `INSERT INTO kitchen_printers
           (name_ar, name_en, device_name, header_title_ar, header_title_en, paper_width, copies, auto_print, color, is_active, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
        [nameAr, nameEn, deviceName, headerAr, headerEn, paperWidth, copies, autoPrint, color, sortOrder],
      );
      const printerId = ins.lastInsertRowid;

      // Optional immediate assignment of categories or menu items
      if (Array.isArray(b.category_ids)) {
        for (const cid of b.category_ids) {
          store.run(
            'UPDATE menu_categories SET kitchen_printer_id = ?, printer_name = ? WHERE id = ?',
            [printerId, deviceName, Number(cid)],
          );
        }
      }
      if (Array.isArray(b.menu_item_ids)) {
        for (const mid of b.menu_item_ids) {
          store.run('UPDATE menu_items SET kitchen_printer_id = ? WHERE id = ?', [printerId, Number(mid)]);
        }
      }

      res.status(201).json(store.get('SELECT * FROM kitchen_printers WHERE id = ?', [printerId]));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/kitchen-printers/:id', (req: Request, res: Response) => {
    try {
      const id = Number(req.params.id);
      const cur = store.get<Record<string, any>>('SELECT * FROM kitchen_printers WHERE id = ?', [id]);
      if (!cur) {
        res.status(404).json({ error: 'الطابعة غير موجودة / Sub-printer not found' });
        return;
      }
      const b = req.body || {};
      const nextNameAr = b.name_ar !== undefined ? String(b.name_ar).trim() : String(cur.name_ar);
      const nextNameEn = b.name_en !== undefined ? String(b.name_en).trim() : String(cur.name_en);
      const nextDevice = b.device_name !== undefined ? String(b.device_name).trim() : String(cur.device_name);
      const nextHeaderAr = b.header_title_ar !== undefined ? String(b.header_title_ar).trim() : String(cur.header_title_ar);
      const nextHeaderEn = b.header_title_en !== undefined ? String(b.header_title_en).trim() : String(cur.header_title_en);
      const nextWidth = b.paper_width !== undefined ? (b.paper_width === '58mm' ? '58mm' : '80mm') : String(cur.paper_width);
      const nextCopies = b.copies !== undefined ? Math.min(5, Math.max(1, Number(b.copies || 1))) : Number(cur.copies || 1);
      const nextAuto = b.auto_print !== undefined ? (b.auto_print ? 1 : 0) : Number(cur.auto_print ?? 1);
      const nextColor = b.color !== undefined ? String(b.color) : String(cur.color || '#b45309');
      const nextActive = b.is_active !== undefined ? (b.is_active ? 1 : 0) : Number(cur.is_active ?? 1);
      const nextSort = b.sort_order !== undefined ? Number(b.sort_order) : Number(cur.sort_order ?? 10);

      store.transaction(() => {
        store.run(
          `UPDATE kitchen_printers
           SET name_ar = ?, name_en = ?, device_name = ?, header_title_ar = ?, header_title_en = ?,
               paper_width = ?, copies = ?, auto_print = ?, color = ?, is_active = ?, sort_order = ?
           WHERE id = ?`,
          [nextNameAr, nextNameEn, nextDevice, nextHeaderAr, nextHeaderEn, nextWidth, nextCopies, nextAuto, nextColor, nextActive, nextSort, id],
        );
        // Keep linked menu_categories.printer_name in sync with updated device_name
        store.run('UPDATE menu_categories SET printer_name = ? WHERE kitchen_printer_id = ?', [nextDevice, id]);
      });

      res.json(store.get('SELECT * FROM kitchen_printers WHERE id = ?', [id]));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/kitchen-printers/:id', (req: Request, res: Response) => {
    try {
      const id = Number(req.params.id);
      store.transaction(() => {
        store.run("UPDATE menu_categories SET kitchen_printer_id = NULL, printer_name = '' WHERE kitchen_printer_id = ?", [id]);
        store.run('UPDATE menu_items SET kitchen_printer_id = NULL WHERE kitchen_printer_id = ?', [id]);
        store.run('DELETE FROM kitchen_printers WHERE id = ?', [id]);
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Bulk assign categories and/or individual menu items to custom sub-printers
  app.post('/api/kitchen-printers/assign', (req: Request, res: Response) => {
    try {
      const b = req.body || {};
      const categoryMappings: Array<{ category_id: number; kitchen_printer_id: number | null }> = Array.isArray(b.categories) ? b.categories : [];
      const itemMappings: Array<{ menu_item_id: number; kitchen_printer_id: number | null }> = Array.isArray(b.items) ? b.items : [];

      store.transaction(() => {
        for (const m of categoryMappings) {
          const pid = m.kitchen_printer_id ? Number(m.kitchen_printer_id) : null;
          let deviceName = '';
          if (pid) {
            const p = store.get<{ device_name: string }>('SELECT device_name FROM kitchen_printers WHERE id = ?', [pid]);
            deviceName = String(p?.device_name || '');
          }
          store.run('UPDATE menu_categories SET kitchen_printer_id = ?, printer_name = ? WHERE id = ?', [
            pid,
            deviceName,
            Number(m.category_id),
          ]);
        }
        for (const im of itemMappings) {
          const pid = im.kitchen_printer_id ? Number(im.kitchen_printer_id) : null;
          store.run('UPDATE menu_items SET kitchen_printer_id = ? WHERE id = ?', [pid, Number(im.menu_item_id)]);
        }
      });

      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // =========================================================================
  // 3. SMART INGREDIENT COST-SPIKE ALERTS
  // =========================================================================
  app.get('/api/inventory/cost-alerts', (req: Request, res: Response) => {
    try {
      const includeDismissed = req.query.all === '1';
      const rows = store.all<Record<string, any>>(
        `SELECT * FROM ingredient_cost_alerts ${includeDismissed ? '' : 'WHERE is_dismissed = 0'} ORDER BY id DESC LIMIT 50`,
      );
      const parsed: Array<Record<string, any>> = rows.map((r) => ({
        ...r,
        affected_items: (() => {
          try {
            return JSON.parse(String(r.affected_items_json || '[]'));
          } catch {
            return [];
          }
        })(),
      }));
      res.json({ active_count: parsed.filter((x) => !x.is_dismissed).length, alerts: parsed });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/inventory/cost-alerts/:id/dismiss', (req: Request, res: Response) => {
    store.run('UPDATE ingredient_cost_alerts SET is_dismissed = 1 WHERE id = ?', [Number(req.params.id)]);
    res.json({ ok: true });
  });

  app.post('/api/inventory/cost-alerts/dismiss-all', (_req: Request, res: Response) => {
    store.run('UPDATE ingredient_cost_alerts SET is_dismissed = 1 WHERE is_dismissed = 0');
    res.json({ ok: true });
  });

  // =========================================================================
  // 4. OWNER DAILY SUMMARY & CLOUD BACKUP SYNC
  // =========================================================================
  app.get('/api/reports/owner-daily-summary', (req: Request, res: Response) => {
    try {
      const date = String(req.query.date || todayIso()).slice(0, 10);
      const settings = store.get<RestaurantSettings>('SELECT * FROM settings WHERE id = 1');

      const sales = store.get<Record<string, number>>(
        `SELECT
           COUNT(*) AS orders_count,
           COALESCE(SUM(subtotal), 0) AS net_sales,
           COALESCE(SUM(discount_amount), 0) AS discounts,
           COALESCE(SUM(tax_amount), 0) AS vat_collected,
           COALESCE(SUM(total_amount), 0) AS gross_sales,
           COALESCE(SUM(cogs_amount), 0) AS cogs,
           COALESCE(SUM(cash_paid), 0) AS cash_paid,
           COALESCE(SUM(card_paid), 0) AS card_paid,
           COALESCE(SUM(delivery_paid), 0) AS delivery_paid,
           COALESCE(SUM(credit_paid), 0) AS credit_paid,
           COALESCE(SUM(wallet_paid), 0) AS wallet_paid,
           COALESCE(SUM(gift_card_paid), 0) AS gift_card_paid
         FROM orders
         WHERE status = 'paid' AND substr(created_at, 1, 10) = ?`,
        [date],
      );

      const refunds = store.get<{ cnt: number; amt: number }>(
        `SELECT COUNT(*) AS cnt, COALESCE(SUM(total_amount), 0) AS amt
         FROM orders WHERE status IN ('refunded','void') AND substr(created_at, 1, 10) = ?`,
        [date],
      );
      const expenses = store.get<{ amt: number }>(
        `SELECT COALESCE(SUM(total_amount), 0) AS amt FROM expenses WHERE substr(expense_date, 1, 10) = ?`,
        [date],
      );
      const costAlerts = store.get<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM ingredient_cost_alerts WHERE is_dismissed = 0');
      const complaints = store.get<{ cnt: number }>(
        "SELECT COUNT(*) AS cnt FROM customer_feedback WHERE is_complaint = 1 AND status = 'new'",
      );

      const gross = round2(Number(sales?.gross_sales || 0));
      const net = round2(Number(sales?.net_sales || 0));
      const cogs = round2(Number(sales?.cogs || 0));
      const expAmt = round2(Number(expenses?.amt || 0));
      const estProfit = round2(net - cogs - expAmt);
      const curAr = settings?.currency_symbol_ar || 'ر.س';
      const curEn = settings?.currency_symbol_en || 'SAR';
      const restAr = settings?.restaurant_name_ar || 'Mahmoud restaurant';
      const restEn = settings?.restaurant_name_en || 'Mahmoud restaurant';

      const messageAr = [
        `📊 *ملخص إغلاق اليوم — ${restAr}*`,
        `📅 التاريخ: ${date}`,
        `━━━━━━━━━━━━━━━`,
        `🧾 عدد الفواتير: ${Number(sales?.orders_count || 0)}`,
        `💰 إجمالي المبيعات: ${gross.toFixed(2)} ${curAr}`,
        `💵 نقدي: ${round2(sales?.cash_paid || 0).toFixed(2)} | 💳 شبكة: ${round2(sales?.card_paid || 0).toFixed(2)}`,
        `🚗 توصيل: ${round2(sales?.delivery_paid || 0).toFixed(2)} | 👛 محفظة/هدايا: ${round2((sales?.wallet_paid || 0) + (sales?.gift_card_paid || 0)).toFixed(2)}`,
        `📉 تكلفة البضاعة (COGS): ${cogs.toFixed(2)} ${curAr}`,
        `🧾 المصروفات اليومية: ${expAmt.toFixed(2)} ${curAr}`,
        `✅ صافي الربح التقديري: ${estProfit.toFixed(2)} ${curAr}`,
        `↩️ المرتجعات/الإلغاء: ${Number(refunds?.cnt || 0)} (${round2(refunds?.amt || 0).toFixed(2)} ${curAr})`,
        Number(costAlerts?.cnt || 0) > 0 ? `⚠️ تنبيهات ارتفاع تكلفة مكونات: ${costAlerts?.cnt}` : null,
        Number(complaints?.cnt || 0) > 0 ? `⭐ شكاوى عملاء غير معالجة: ${complaints?.cnt}` : null,
      ]
        .filter(Boolean)
        .join('\n');

      const messageEn = [
        `📊 *Daily Closing Summary — ${restEn}*`,
        `📅 Date: ${date}`,
        `━━━━━━━━━━━━━━━`,
        `🧾 Paid Orders: ${Number(sales?.orders_count || 0)}`,
        `💰 Gross Sales: ${gross.toFixed(2)} ${curEn}`,
        `💵 Cash: ${round2(sales?.cash_paid || 0).toFixed(2)} | 💳 Card: ${round2(sales?.card_paid || 0).toFixed(2)}`,
        `🚗 Delivery: ${round2(sales?.delivery_paid || 0).toFixed(2)} | 👛 Wallet/Gift: ${round2((sales?.wallet_paid || 0) + (sales?.gift_card_paid || 0)).toFixed(2)}`,
        `📉 COGS: ${cogs.toFixed(2)} ${curEn}`,
        `🧾 Expenses: ${expAmt.toFixed(2)} ${curEn}`,
        `✅ Estimated Net Profit: ${estProfit.toFixed(2)} ${curEn}`,
        `↩️ Refunds/Voids: ${Number(refunds?.cnt || 0)} (${round2(refunds?.amt || 0).toFixed(2)} ${curEn})`,
      ].join('\n');

      const phoneDigits = String(settings?.owner_whatsapp || '').replace(/[^\d]/g, '');
      const waLinkAr = `https://wa.me/${phoneDigits}?text=${encodeURIComponent(messageAr)}`;
      const waLinkEn = `https://wa.me/${phoneDigits}?text=${encodeURIComponent(messageEn)}`;

      res.json({
        date,
        summary: {
          orders_count: Number(sales?.orders_count || 0),
          gross_sales: gross,
          net_sales: net,
          vat_collected: round2(sales?.vat_collected || 0),
          discounts: round2(sales?.discounts || 0),
          cogs,
          expenses: expAmt,
          estimated_profit: estProfit,
          cash_paid: round2(sales?.cash_paid || 0),
          card_paid: round2(sales?.card_paid || 0),
          delivery_paid: round2(sales?.delivery_paid || 0),
          credit_paid: round2(sales?.credit_paid || 0),
          wallet_paid: round2(sales?.wallet_paid || 0),
          gift_card_paid: round2(sales?.gift_card_paid || 0),
          refunds_count: Number(refunds?.cnt || 0),
          refunds_amount: round2(refunds?.amt || 0),
          active_cost_alerts: Number(costAlerts?.cnt || 0),
          unresolved_complaints: Number(complaints?.cnt || 0),
        },
        message_ar: messageAr,
        message_en: messageEn,
        wa_link_ar: waLinkAr,
        wa_link_en: waLinkEn,
        owner_whatsapp: settings?.owner_whatsapp || '',
        owner_email: settings?.owner_email || '',
        cloud_sync_path: settings?.cloud_sync_path || '',
        last_cloud_sync_at: settings?.last_cloud_sync_at || '',
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/backup/cloud-sync', async (req: Request, res: Response) => {
    try {
      const b = req.body || {};
      if (b.cloud_sync_path !== undefined) {
        store.run('UPDATE settings SET cloud_sync_path = ?, cloud_sync_enabled = 1 WHERE id = 1', [
          String(b.cloud_sync_path).trim(),
        ]);
      }
      const result = runCloudBackupSync(store);
      if (!result.synced) {
        res.status(400).json({ error: result.error || 'Sync failed' });
        return;
      }

      // Optional webhook notification (Slack / n8n / Zapier / custom owner bot)
      const settings = store.get<RestaurantSettings>('SELECT * FROM settings WHERE id = 1');
      let webhookSent = false;
      const webhookUrl = String(settings?.owner_webhook_url || '').trim();
      if (webhookUrl && /^https?:\/\//i.test(webhookUrl)) {
        try {
          const controller = new AbortController();
          const t = setTimeout(() => controller.abort(), 5000);
          await fetch(webhookUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              event: 'cloud_backup_synced',
              restaurant: settings?.restaurant_name_ar || 'Mahmoud restaurant',
              synced_at: nowIso(),
              file: result.filePath,
            }),
            signal: controller.signal,
          });
          clearTimeout(t);
          webhookSent = true;
        } catch {
          // Non-fatal webhook timeout
        }
      }

      res.json({ ok: true, ...result, webhook_sent: webhookSent });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // =========================================================================
  // 5. INSTANT CUSTOMER FEEDBACK VIA QR
  // =========================================================================
  app.post('/api/public/feedback', feedbackRateLimiter, (req: Request, res: Response) => {
    try {
      const b = req.body || {};
      const rating = Math.min(5, Math.max(1, Math.round(Number(b.rating || 5))));
      const foodRating = Math.min(5, Math.max(1, Math.round(Number(b.food_rating || rating))));
      const serviceRating = Math.min(5, Math.max(1, Math.round(Number(b.service_rating || rating))));
      const speedRating = Math.min(5, Math.max(1, Math.round(Number(b.speed_rating || rating))));
      const comment = String(b.comment || '').trim().slice(0, 500);
      const customerName = String(b.customer_name || '').trim().slice(0, 80);
      const customerPhone = String(b.customer_phone || '').trim().slice(0, 30);
      const orderId = b.order_id ? Number(b.order_id) : null;
      const tableId = b.table_id ? Number(b.table_id) : null;
      let tableName = String(b.table_name || '').trim();
      if (tableId && !tableName) {
        const tbl = store.get<{ name_ar: string }>('SELECT name_ar FROM dining_tables WHERE id = ?', [tableId]);
        if (tbl) tableName = tbl.name_ar;
      }
      const isComplaint = rating <= 3 ? 1 : 0;

      const ins = store.run(
        `INSERT INTO customer_feedback
           (order_id, table_id, table_name, rating, food_rating, service_rating, speed_rating, comment, customer_name, customer_phone, is_complaint, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new')`,
        [orderId, tableId, tableName, rating, foodRating, serviceRating, speedRating, comment, customerName, customerPhone, isComplaint],
      );
      res.status(201).json(store.get('SELECT * FROM customer_feedback WHERE id = ?', [ins.lastInsertRowid]));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/feedback', (_req: Request, res: Response) => {
    try {
      const rows = store.all<Record<string, any>>('SELECT * FROM customer_feedback ORDER BY id DESC LIMIT 200');
      const total = rows.length;
      const avgRating = total > 0 ? round2(rows.reduce((s, r) => s + Number(r.rating || 0), 0) / total) : 0;
      const avgFood = total > 0 ? round2(rows.reduce((s, r) => s + Number(r.food_rating || 0), 0) / total) : 0;
      const avgService = total > 0 ? round2(rows.reduce((s, r) => s + Number(r.service_rating || 0), 0) / total) : 0;
      const unresolvedComplaints = rows.filter((r) => Number(r.is_complaint) === 1 && r.status === 'new').length;
      res.json({
        summary: {
          total_reviews: total,
          avg_rating: avgRating,
          avg_food: avgFood,
          avg_service: avgService,
          unresolved_complaints: unresolvedComplaints,
        },
        feedback: rows,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/feedback/:id', (req: Request, res: Response) => {
    try {
      const id = Number(req.params.id);
      const b = req.body || {};
      const status = b.status === 'new' ? 'new' : 'resolved';
      const note = String(b.manager_note || '').trim();
      store.run('UPDATE customer_feedback SET status = ?, manager_note = ? WHERE id = ?', [status, note, id]);
      res.json(store.get('SELECT * FROM customer_feedback WHERE id = ?', [id]));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // =========================================================================
  // 6. MULTI-BRANCH & CENTRAL KITCHEN MANAGEMENT
  // =========================================================================
  app.get('/api/branches', (_req: Request, res: Response) => {
    res.json(store.all('SELECT * FROM branches ORDER BY is_main DESC, is_central_kitchen DESC, id ASC'));
  });

  app.post('/api/branches', (req: Request, res: Response) => {
    try {
      const b = req.body || {};
      const nameAr = String(b.name_ar || '').trim();
      if (!nameAr) {
        res.status(400).json({ error: 'اسم الفرع مطلوب / Branch name is required' });
        return;
      }
      const count = Number(store.get<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM branches')?.cnt ?? 0);
      const code = String(b.code || `BR-${String(count + 1).padStart(2, '0')}`).trim().toUpperCase();
      const ins = store.run(
        `INSERT INTO branches (code, name_ar, name_en, is_central_kitchen, is_main, address, phone, vat_number, cr_number, is_active)
         VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, 1)`,
        [
          code,
          nameAr,
          String(b.name_en || nameAr).trim(),
          b.is_central_kitchen ? 1 : 0,
          String(b.address || '').trim(),
          String(b.phone || '').trim(),
          String(b.vat_number || '').trim(),
          String(b.cr_number || '').trim(),
        ],
      );
      res.status(201).json(store.get('SELECT * FROM branches WHERE id = ?', [ins.lastInsertRowid]));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/branches/:id', (req: Request, res: Response) => {
    try {
      const id = Number(req.params.id);
      const cur = store.get<Record<string, any>>('SELECT * FROM branches WHERE id = ?', [id]);
      if (!cur) {
        res.status(404).json({ error: 'الفرع غير موجود' });
        return;
      }
      const b = req.body || {};
      store.run(
        `UPDATE branches SET name_ar = ?, name_en = ?, is_central_kitchen = ?, address = ?, phone = ?, vat_number = ?, cr_number = ?, is_active = ?
         WHERE id = ?`,
        [
          b.name_ar ?? cur.name_ar,
          b.name_en ?? cur.name_en,
          b.is_central_kitchen !== undefined ? (b.is_central_kitchen ? 1 : 0) : cur.is_central_kitchen,
          b.address ?? cur.address,
          b.phone ?? cur.phone,
          b.vat_number ?? cur.vat_number,
          b.cr_number ?? cur.cr_number,
          b.is_active !== undefined ? (b.is_active ? 1 : 0) : cur.is_active,
          id,
        ],
      );
      res.json(store.get('SELECT * FROM branches WHERE id = ?', [id]));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/branches/:id', (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const cur = store.get<{ is_main: number }>('SELECT is_main FROM branches WHERE id = ?', [id]);
    if (cur?.is_main === 1) {
      res.status(400).json({ error: 'لا يمكن حذف الفرع الرئيسي' });
      return;
    }
    store.run('DELETE FROM branches WHERE id = ?', [id]);
    res.json({ ok: true });
  });

  app.get('/api/branches/:id/stock', (req: Request, res: Response) => {
    const branchId = Number(req.params.id);
    if (branchId === 1) {
      // Main branch mirrors primary inventory_items
      const rows = store.all(
        `SELECT id AS inventory_item_id, sku, name_ar, name_en, unit, quantity AS quantity, avg_cost,
                ROUND(quantity * avg_cost, 2) AS stock_value
         FROM inventory_items ORDER BY name_ar ASC`,
      );
      res.json(rows);
      return;
    }
    const rows = store.all(
      `SELECT i.id AS inventory_item_id, i.sku, i.name_ar, i.name_en, i.unit,
              COALESCE(bs.quantity, 0) AS quantity,
              COALESCE(bs.avg_cost, i.avg_cost) AS avg_cost,
              ROUND(COALESCE(bs.quantity, 0) * COALESCE(bs.avg_cost, i.avg_cost), 2) AS stock_value
       FROM inventory_items i
       LEFT JOIN branch_stock bs ON bs.inventory_item_id = i.id AND bs.branch_id = ?
       ORDER BY i.name_ar ASC`,
      [branchId],
    );
    res.json(rows);
  });

  app.get('/api/branches/comparison', (req: Request, res: Response) => {
    try {
      const from = String(req.query.from || `${todayIso().slice(0, 7)}-01`);
      const to = String(req.query.to || todayIso());
      const branches = store.all<Record<string, any>>('SELECT * FROM branches WHERE is_active = 1 ORDER BY is_main DESC, id ASC');
      const data = branches.map((br) => {
        const bid = Number(br.id);
        const ord = store.get<Record<string, number>>(
          `SELECT COUNT(*) AS orders_count,
                  COALESCE(SUM(total_amount), 0) AS gross_sales,
                  COALESCE(SUM(subtotal), 0) AS net_sales,
                  COALESCE(SUM(cogs_amount), 0) AS cogs
           FROM orders
           WHERE status = 'paid' AND COALESCE(branch_id, 1) = ? AND substr(created_at, 1, 10) BETWEEN ? AND ?`,
          [bid, from, to],
        );
        const exp = store.get<{ amt: number }>(
          `SELECT COALESCE(SUM(total_amount), 0) AS amt
           FROM expenses
           WHERE COALESCE(branch_id, 1) = ? AND substr(expense_date, 1, 10) BETWEEN ? AND ?`,
          [bid, from, to],
        );
        const stockVal =
          bid === 1
            ? Number(store.get<{ v: number }>('SELECT COALESCE(SUM(quantity * avg_cost), 0) AS v FROM inventory_items')?.v ?? 0)
            : Number(store.get<{ v: number }>('SELECT COALESCE(SUM(quantity * avg_cost), 0) AS v FROM branch_stock WHERE branch_id = ?', [bid])?.v ?? 0);
        const netSales = round2(ord?.net_sales || 0);
        const cogs = round2(ord?.cogs || 0);
        const expensesAmt = round2(exp?.amt || 0);
        return {
          ...br,
          orders_count: Number(ord?.orders_count || 0),
          gross_sales: round2(ord?.gross_sales || 0),
          net_sales: netSales,
          cogs,
          expenses: expensesAmt,
          net_profit: round2(netSales - cogs - expensesAmt),
          stock_value: round2(stockVal),
        };
      });
      res.json({ from, to, branches: data });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/branch-transfers', (_req: Request, res: Response) => {
    try {
      const transfers = store.all<Record<string, any>>(
        `SELECT bt.*, fb.name_ar AS from_branch_ar, fb.name_en AS from_branch_en,
                tb.name_ar AS to_branch_ar, tb.name_en AS to_branch_en
         FROM branch_transfers bt
         JOIN branches fb ON fb.id = bt.from_branch_id
         JOIN branches tb ON tb.id = bt.to_branch_id
         ORDER BY bt.id DESC LIMIT 100`,
      );
      const items = store.all<Record<string, any>>(
        `SELECT bti.*, i.name_ar, i.name_en, i.unit
         FROM branch_transfer_items bti
         JOIN inventory_items i ON i.id = bti.inventory_item_id`,
      );
      const itemMap = new Map<number, any[]>();
      for (const it of items) {
        const tid = Number(it.transfer_id);
        const arr = itemMap.get(tid) || [];
        arr.push(it);
        itemMap.set(tid, arr);
      }
      res.json(transfers.map((t) => ({ ...t, items: itemMap.get(Number(t.id)) || [] })));
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/branch-transfers', (req: Request, res: Response) => {
    try {
      const b = req.body || {};
      const fromId = Number(b.from_branch_id);
      const toId = Number(b.to_branch_id);
      const items: Array<{ inventory_item_id: number; quantity: number }> = Array.isArray(b.items) ? b.items : [];
      if (!fromId || !toId || fromId === toId) {
        res.status(400).json({ error: 'يرجى اختيار فرع مُرسِل وفرع مُستقبِل مختلفين' });
        return;
      }
      if (!items.length) {
        res.status(400).json({ error: 'يرجى إضافة صنف واحد على الأقل للتحويل' });
        return;
      }

      const transferId = store.transaction(() => {
        const count = Number(store.get<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM branch_transfers')?.cnt ?? 0);
        const transferNo = `BT-${todayIso().replace(/-/g, '')}-${String(count + 1).padStart(4, '0')}`;
        let totalCost = 0;
        const resolved: Array<{ inventory_item_id: number; quantity: number; unit_cost: number; line_total: number }> = [];

        for (const it of items) {
          const qty = round2(Number(it.quantity || 0));
          if (qty <= 0) continue;
          const inv = store.get<{ id: number; avg_cost: number }>('SELECT id, avg_cost FROM inventory_items WHERE id = ?', [
            Number(it.inventory_item_id),
          ]);
          if (!inv) continue;
          const cost = round2(Number(inv.avg_cost || 0));
          const line = round2(qty * cost);
          totalCost = round2(totalCost + line);
          resolved.push({ inventory_item_id: inv.id, quantity: qty, unit_cost: cost, line_total: line });
        }
        if (!resolved.length) throw new Error('لا توجد أصناف صالحة في التحويل');

        const ins = store.run(
          `INSERT INTO branch_transfers (transfer_no, from_branch_id, to_branch_id, status, total_cost, notes, created_by)
           VALUES (?, ?, ?, 'pending', ?, ?, ?)`,
          [transferNo, fromId, toId, totalCost, String(b.notes || ''), req.authUser?.id || null],
        );
        const tid = ins.lastInsertRowid;
        for (const r of resolved) {
          store.run(
            `INSERT INTO branch_transfer_items (transfer_id, inventory_item_id, quantity, unit_cost, line_total)
             VALUES (?, ?, ?, ?, ?)`,
            [tid, r.inventory_item_id, r.quantity, r.unit_cost, r.line_total],
          );
        }
        return tid;
      });

      res.status(201).json(store.get('SELECT * FROM branch_transfers WHERE id = ?', [transferId]));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/branch-transfers/:id/complete', (req: Request, res: Response) => {
    try {
      const id = Number(req.params.id);
      const tr = store.get<Record<string, any>>('SELECT * FROM branch_transfers WHERE id = ?', [id]);
      if (!tr) {
        res.status(404).json({ error: 'أمر التحويل غير موجود' });
        return;
      }
      if (tr.status !== 'pending') {
        res.status(400).json({ error: 'هذا التحويل تم تنفيذه أو إلغاؤه مسبقاً' });
        return;
      }

      store.transaction(() => {
        const items = store.all<{ inventory_item_id: number; quantity: number; unit_cost: number; line_total: number }>(
          'SELECT inventory_item_id, quantity, unit_cost, line_total FROM branch_transfer_items WHERE transfer_id = ?',
          [id],
        );
        const fromId = Number(tr.from_branch_id);
        const toId = Number(tr.to_branch_id);

        for (const it of items) {
          // Decrement source branch
          if (fromId === 1) {
            store.run('UPDATE inventory_items SET quantity = quantity - ? WHERE id = ?', [
              it.quantity,
              it.inventory_item_id,
            ]);
          } else {
            store.run(
              `INSERT INTO branch_stock (branch_id, inventory_item_id, quantity, avg_cost, updated_at)
               VALUES (?, ?, ?, ?, datetime('now'))
               ON CONFLICT(branch_id, inventory_item_id) DO UPDATE SET
                 quantity = quantity - excluded.quantity,
                 updated_at = datetime('now')`,
              [fromId, it.inventory_item_id, -it.quantity, it.unit_cost],
            );
          }

          // Increment destination branch
          if (toId === 1) {
            store.run('UPDATE inventory_items SET quantity = quantity + ? WHERE id = ?', [
              it.quantity,
              it.inventory_item_id,
            ]);
          } else {
            store.run(
              `INSERT INTO branch_stock (branch_id, inventory_item_id, quantity, avg_cost, updated_at)
               VALUES (?, ?, ?, ?, datetime('now'))
               ON CONFLICT(branch_id, inventory_item_id) DO UPDATE SET
                 quantity = quantity + excluded.quantity,
                 avg_cost = excluded.avg_cost,
                 updated_at = datetime('now')`,
              [toId, it.inventory_item_id, it.quantity, it.unit_cost],
            );
          }

          store.run(
            `INSERT INTO stock_movements (inventory_item_id, movement_type, quantity_delta, unit_cost, total_cost, reference_type, reference_id, notes)
             VALUES (?, 'adjustment', ?, ?, ?, 'branch_transfer', ?, ?)`,
            [
              it.inventory_item_id,
              fromId === 1 ? -it.quantity : toId === 1 ? it.quantity : 0,
              it.unit_cost,
              it.line_total,
              String(id),
              `تحويل بين الفروع ${tr.transfer_no}`,
            ],
          );
        }

        store.run("UPDATE branch_transfers SET status = 'completed', completed_at = datetime('now') WHERE id = ?", [id]);
      });

      res.json(store.get('SELECT * FROM branch_transfers WHERE id = ?', [id]));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // =========================================================================
  // 7. ZATCA PHASE 2 (FATOORA — UBL 2.1 XML, HASH CHAIN, SIGNING, CLEARANCE)
  // =========================================================================
  app.get('/api/zatca/status', (_req: Request, res: Response) => {
    try {
      const s = store.get<RestaurantSettings>('SELECT * FROM settings WHERE id = 1');
      const stats = store.get<Record<string, number>>(
        `SELECT
           COUNT(*) AS total_paid,
           SUM(CASE WHEN COALESCE(zatca_hash, '') != '' THEN 1 ELSE 0 END) AS xml_generated,
           SUM(CASE WHEN zatca_status IN ('reported','cleared') THEN 1 ELSE 0 END) AS submitted_count
         FROM orders WHERE status = 'paid'`,
      );
      res.json({
        zatca_phase: Number(s?.zatca_phase || 1),
        zatca_env: s?.zatca_env || 'sandbox',
        vat_number: s?.vat_number || '',
        zatca_crn: s?.zatca_crn || s?.cr_number || '',
        zatca_street: s?.zatca_street || '',
        zatca_building: s?.zatca_building || '',
        zatca_district: s?.zatca_district || '',
        zatca_city: s?.zatca_city || 'الرياض',
        zatca_postal_code: s?.zatca_postal_code || '',
        has_csid: Boolean(s?.zatca_csid),
        has_private_key: Boolean(s?.zatca_private_key),
        icv_counter: Number(s?.zatca_icv_counter || 0),
        last_hash: s?.zatca_last_hash || getGenesisPih(),
        stats: {
          total_paid: Number(stats?.total_paid || 0),
          xml_generated: Number(stats?.xml_generated || 0),
          submitted_count: Number(stats?.submitted_count || 0),
        },
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/zatca/generate-keys', (_req: Request, res: Response) => {
    try {
      const kp = generateZatcaPhase2Keypair();
      store.run(
        `UPDATE settings SET zatca_private_key = ?, zatca_csid = ?, zatca_phase = 2 WHERE id = 1`,
        [kp.privateKeyPem, kp.simulatedCsid],
      );
      res.json({
        ok: true,
        public_key_pem: kp.publicKeyPem,
        simulated_csid: kp.simulatedCsid,
        message_ar: 'تم توليد مفاتيح التوقيع التشفيري (ECDSA) وشهادة CSID التجريبية بنجاح وتفعيل المرحلة الثانية',
        message_en: 'ECDSA keypair and Sandbox CSID generated; ZATCA Phase 2 activated',
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/zatca/invoices', (_req: Request, res: Response) => {
    try {
      const rows = store.all(
        `SELECT id, order_no, order_no AS order_number, created_at, total_amount, tax_amount, is_b2b_invoice,
                buyer_company_name, buyer_vat_number, zatca_uuid, zatca_icv, zatca_hash,
                zatca_prev_hash, zatca_status
         FROM orders
         WHERE status = 'paid'
         ORDER BY id DESC LIMIT 100`,
      );
      res.json(rows);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/zatca/orders/:id/xml', (req: Request, res: Response) => {
    try {
      const orderId = Number(req.params.id);
      const artifact = generateAndStoreZatcaPhase2ForOrder(store, orderId);
      res.json(artifact);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/zatca/orders/:id/submit', (req: Request, res: Response) => {
    try {
      const orderId = Number(req.params.id);
      const order = store.get<Record<string, any>>('SELECT * FROM orders WHERE id = ?', [orderId]);
      if (!order) {
        res.status(404).json({ error: 'الفاتورة غير موجودة' });
        return;
      }
      const artifact = order.zatca_xml
        ? {
            uuid: order.zatca_uuid,
            icv: order.zatca_icv,
            prevHash: order.zatca_prev_hash,
            invoiceHash: order.zatca_hash,
            qrBase64: order.zatca_qr_tlv,
            xml: order.zatca_xml,
          }
        : generateAndStoreZatcaPhase2ForOrder(store, orderId);

      const isB2B = Number(order.is_b2b_invoice || 0) === 1 && Boolean(order.buyer_vat_number);
      const nextStatus = isB2B ? 'cleared' : 'reported';
      store.run('UPDATE orders SET zatca_status = ? WHERE id = ?', [nextStatus, orderId]);

      res.json({
        ok: true,
        order_id: orderId,
        order_no: order.order_no,
        order_number: order.order_no,
        invoice_type: isB2B ? 'Standard B2B (Clearance)' : 'Simplified B2C (Reporting)',
        zatca_status: nextStatus,
        uuid: artifact.uuid,
        icv: artifact.icv,
        invoice_hash: artifact.invoiceHash,
        prev_hash: artifact.prevHash,
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Ensure sanitizeUser is exported/available if needed
  void sanitizeUser;
}
