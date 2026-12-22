import express, { type Express, type Request, type Response } from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import * as XLSX from 'xlsx';
import type { SqliteStore } from './db.js';
import type { RestaurantSettings } from './types.js';
import {
  generateSeqNo,
  getBalanceSheet,
  getIncomeStatement,
  getTrialBalance,
  getVatReport,
  nowIso,
  postJournalEntry,
  round2,
  todayIso,
} from './accounting.js';
import { generateQrSvg, generateZatcaTlvBase64 } from './zatca.js';
import { logAudit, registerV22Routes } from './v22-routes.js';
import { attachComboComponents, deductComboRecipes, registerV30Routes } from './v30-routes.js';
import {
  createAuthMiddleware,
  createSession,
  findUserByPin,
  hashPin,
  migratePlaintextPins,
  sanitizeUser,
} from './auth.js';
import {
  generateAndStoreZatcaPhase2ForOrder,
  recordIngredientCostSpike,
  registerV40Routes,
} from './v40-routes.js';

/** Reusable SQL SELECT + JOIN fragment to resolve each order item's custom sub-printer station. */
const ORDER_ITEM_STATION_SELECT = `
  SELECT oi.*,
         mi.category_id,
         COALESCE(kp.device_name, mc.printer_name, '') AS category_printer_name,
         COALESCE(mc.name_ar, '') AS category_name_ar,
         COALESCE(mc.name_en, '') AS category_name_en,
         COALESCE(mc.color, '') AS category_color,
         kp.id AS station_id,
         COALESCE(kp.name_ar, '') AS station_name_ar,
         COALESCE(kp.name_en, '') AS station_name_en,
         COALESCE(kp.header_title_ar, kp.name_ar, '') AS station_header_ar,
         COALESCE(kp.header_title_en, kp.name_en, '') AS station_header_en,
         COALESCE(kp.device_name, '') AS station_device_name,
         COALESCE(kp.copies, 1) AS station_copies,
         COALESCE(kp.paper_width, '80mm') AS station_paper_width,
         COALESCE(kp.auto_print, 1) AS station_auto_print,
         COALESCE(kp.color, mc.color, '#b45309') AS station_color
  FROM order_items oi
  LEFT JOIN menu_items mi ON mi.id = oi.menu_item_id
  LEFT JOIN menu_categories mc ON mc.id = mi.category_id
  LEFT JOIN kitchen_printers kp ON kp.id = COALESCE(mi.kitchen_printer_id, mc.kitchen_printer_id) AND kp.is_active = 1
`;

function enrichShiftWithExtendedPayments(store: SqliteStore, shift: Record<string, any> | undefined) {
  if (!shift) return shift;
  const sid = Number(shift.id);
  const ext = store.get<{
    wallet_sales: number;
    gift_card_sales: number;
    credit_sales: number;
  }>(
    `SELECT COALESCE(SUM(wallet_paid),0) AS wallet_sales,
            COALESCE(SUM(gift_card_paid),0) AS gift_card_sales,
            COALESCE(SUM(credit_paid),0) AS credit_sales
     FROM orders WHERE shift_id = ? AND status = 'paid'`,
    [sid],
  );
  const extRef = store.get<{ wallet_refunds: number; gift_card_refunds: number }>(
    `SELECT COALESCE(SUM(wallet_paid),0) AS wallet_refunds,
            COALESCE(SUM(gift_card_paid),0) AS gift_card_refunds
     FROM orders WHERE shift_id = ? AND status = 'refunded'`,
    [sid],
  );
  return {
    ...shift,
    wallet_sales: round2(Number(ext?.wallet_sales || 0)),
    gift_card_sales: round2(Number(ext?.gift_card_sales || 0)),
    credit_sales: round2(Number(ext?.credit_sales || 0)),
    wallet_refunds: round2(Number(extRef?.wallet_refunds || 0)),
    gift_card_refunds: round2(Number(extRef?.gift_card_refunds || 0)),
  };
}

export const REGIONAL_PRESETS: Record<
  string,
  Partial<RestaurantSettings>
> = {
  saudi: {
    preset_key: 'saudi',
    currency_code: 'SAR',
    currency_symbol_ar: 'ر.س',
    currency_symbol_en: 'SAR',
    tax_name_ar: 'ضريبة القيمة المضافة',
    tax_name_en: 'VAT',
    tax_rate: 15,
    tax_inclusive: 1,
    enable_zatca_qr: 1,
  },
  egypt: {
    preset_key: 'egypt',
    currency_code: 'EGP',
    currency_symbol_ar: 'ج.م',
    currency_symbol_en: 'EGP',
    tax_name_ar: 'ضريبة القيمة المضافة',
    tax_name_en: 'VAT',
    tax_rate: 14,
    tax_inclusive: 0,
    enable_zatca_qr: 0,
  },
  uae: {
    preset_key: 'uae',
    currency_code: 'AED',
    currency_symbol_ar: 'د.إ',
    currency_symbol_en: 'AED',
    tax_name_ar: 'ضريبة القيمة المضافة',
    tax_name_en: 'VAT',
    tax_rate: 5,
    tax_inclusive: 1,
    enable_zatca_qr: 0,
  },
  custom: {
    preset_key: 'custom',
  },
};

function getSettings(store: SqliteStore): RestaurantSettings {
  const s = store.get<RestaurantSettings>('SELECT * FROM settings WHERE id = 1');
  if (!s) throw new Error('Settings not initialized');
  return s;
}

function getMenuItemRecipeCost(store: SqliteStore, menuItemId: number): number {
  const row = store.get<{ cost: number }>(
    `SELECT COALESCE(SUM(r.quantity_required * i.avg_cost), 0) AS cost
     FROM recipes r
     JOIN inventory_items i ON i.id = r.inventory_item_id
     WHERE r.menu_item_id = ?`,
    [menuItemId],
  );
  return round2(Number(row?.cost ?? 0));
}

function getOpenShift(store: SqliteStore) {
  return store.get<Record<string, unknown>>("SELECT * FROM shifts WHERE status = 'open' ORDER BY id DESC LIMIT 1");
}

const NO_SHIFT_ERROR = 'لا يمكن البيع قبل فتح وردية — يرجى فتح وردية أولاً / Open a shift before selling';

function resolveUserId(store: SqliteStore, requested?: unknown): number | null {
  if (requested != null) {
    const found = store.get<{ id: number }>('SELECT id FROM users WHERE id = ?', [Number(requested)]);
    if (found) return Number(found.id);
  }
  const fallback = store.get<{ id: number }>('SELECT id FROM users ORDER BY id ASC LIMIT 1');
  return fallback ? Number(fallback.id) : null;
}

function recalculateShiftLive(store: SqliteStore, shiftId: number) {
  const shift = store.get<{ id: number; opening_cash: number }>('SELECT id, opening_cash FROM shifts WHERE id = ?', [
    shiftId,
  ]);
  if (!shift) return null;

  const salesAgg = store.get<{
    total_sales: number;
    cash_sales: number;
    card_sales: number;
    delivery_sales: number;
    total_vat: number;
    total_discounts: number;
    orders_count: number;
  }>(
    `SELECT COALESCE(SUM(total_amount),0) AS total_sales,
            COALESCE(SUM(cash_paid),0) AS cash_sales,
            COALESCE(SUM(card_paid),0) AS card_sales,
            COALESCE(SUM(delivery_paid),0) AS delivery_sales,
            COALESCE(SUM(tax_amount),0) AS total_vat,
            COALESCE(SUM(discount_amount),0) AS total_discounts,
            COUNT(*) AS orders_count
     FROM orders WHERE shift_id = ? AND status = 'paid'`,
    [shiftId],
  );

  const refundAgg = store.get<{ total_refunds: number; cash_refunds: number }>(
    `SELECT COALESCE(SUM(total_amount),0) AS total_refunds,
            COALESCE(SUM(cash_paid),0) AS cash_refunds
     FROM orders WHERE shift_id = ? AND status = 'refunded'`,
    [shiftId],
  );

  const expAgg = store.get<{ cash_expenses: number }>(
    `SELECT COALESCE(SUM(total_amount),0) AS cash_expenses
     FROM expenses WHERE shift_id = ? AND payment_source = 'cash'`,
    [shiftId],
  );

  const cashSales = round2(Number(salesAgg?.cash_sales ?? 0));
  const cashExpenses = round2(Number(expAgg?.cash_expenses ?? 0));
  const expectedCash = round2(Number(shift.opening_cash) + cashSales - cashExpenses);

  store.run(
    `UPDATE shifts
     SET total_sales = ?, cash_sales = ?, card_sales = ?, delivery_sales = ?,
         total_vat = ?, total_discounts = ?, total_refunds = ?, cash_expenses = ?,
         orders_count = ?, expected_cash = ?
     WHERE id = ?`,
    [
      round2(Number(salesAgg?.total_sales ?? 0)),
      cashSales,
      round2(Number(salesAgg?.card_sales ?? 0)),
      round2(Number(salesAgg?.delivery_sales ?? 0)),
      round2(Number(salesAgg?.total_vat ?? 0)),
      round2(Number(salesAgg?.total_discounts ?? 0)),
      round2(Number(refundAgg?.total_refunds ?? 0)),
      cashExpenses,
      Number(salesAgg?.orders_count ?? 0),
      expectedCash,
      shiftId,
    ],
  );

  return store.get('SELECT * FROM shifts WHERE id = ?', [shiftId]);
}

function upsertCustomerFromOrder(
  store: SqliteStore,
  opts: {
    name?: string;
    phone?: string;
    address?: string;
    amountDelta?: number;
    countDelta?: number;
    orderTime?: string;
  },
) {
  const phone = String(opts.phone || '').trim();
  if (!phone) return;
  const name = String(opts.name || '').trim();
  const address = String(opts.address || '').trim();
  const amountDelta = round2(Number(opts.amountDelta || 0));
  const countDelta = Number(opts.countDelta || 0);
  const now = opts.orderTime || nowIso();

  const existing = store.get<{ id: number; name: string; address: string; orders_count: number; total_spent: number }>(
    'SELECT id, name, address, orders_count, total_spent FROM customers WHERE phone = ?',
    [phone],
  );
  if (existing) {
    store.run(
      `UPDATE customers
       SET name = ?,
           address = ?,
           orders_count = MAX(0, orders_count + ?),
           total_spent = MAX(0, ROUND(total_spent + ?, 2)),
           last_order_at = CASE WHEN ? > 0 THEN ? ELSE last_order_at END
       WHERE id = ?`,
      [
        name || existing.name,
        address || existing.address,
        countDelta,
        amountDelta,
        countDelta,
        now,
        existing.id,
      ],
    );
  } else if (countDelta >= 0) {
    store.run(
      `INSERT INTO customers (name, phone, address, orders_count, total_spent, last_order_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [name || phone, phone, address, Math.max(0, countDelta), Math.max(0, amountDelta), countDelta > 0 ? now : null],
    );
  }
}

export function runDailyBackupIfDue(
  store: SqliteStore,
  options?: { force?: boolean; dirOverride?: string },
): { ran: boolean; filePath?: string; fileName?: string; sizeBytes?: number; date?: string; reason?: string } {
  const settings = getSettings(store);
  const enabled = Number(settings?.auto_backup_enabled || 0) === 1;
  const targetDir = String(options?.dirOverride ?? settings?.auto_backup_dir ?? '').trim();
  const today = todayIso();

  if (!targetDir) {
    return { ran: false, reason: 'No backup directory configured' };
  }
  if (!options?.force && (!enabled || String(settings?.last_auto_backup_date || '') === today)) {
    return { ran: false, reason: enabled ? 'Already backed up today' : 'Auto backup disabled' };
  }

  const resolvedDir = path.resolve(targetDir);
  if (!fs.existsSync(resolvedDir)) {
    fs.mkdirSync(resolvedDir, { recursive: true });
  }
  const fileName = `mahmoud-restaurant-backup-${today}.db`;
  const filePath = path.join(resolvedDir, fileName);
  const tmpPath = `${filePath}.tmp`;
  const buf = store.exportBuffer();
  fs.writeFileSync(tmpPath, buf);
  fs.renameSync(tmpPath, filePath);

  // Retention cleanup: keep most recent N daily backups
  const keepDays = Math.max(1, Math.min(365, Number(settings?.backup_keep_days || 30)));
  try {
    const files = fs
      .readdirSync(resolvedDir)
      .filter((f) => /^mahmoud-restaurant-backup-\d{4}-\d{2}-\d{2}\.db$/.test(f))
      .sort()
      .reverse();
    for (const stale of files.slice(keepDays)) {
      try {
        fs.unlinkSync(path.join(resolvedDir, stale));
      } catch {
        // ignore single unlink failure
      }
    }
  } catch {
    // ignore cleanup error
  }

  store.run(
    'UPDATE settings SET last_auto_backup_date = ?, last_auto_backup_file = ? WHERE id = 1',
    [today, filePath],
  );
  return { ran: true, filePath, fileName, sizeBytes: buf.length, date: today };
}

export function createApp(
  store: SqliteStore,
  staticDistDir?: string,
  options?: { enforceAuth?: boolean },
): Express {
  migratePlaintextPins(store);

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '15mb' }));
  app.use(createAuthMiddleware(store, { enforceAuth: options?.enforceAuth ?? true }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, app: 'Mahmoud restaurant', version: '4.0.0', time: nowIso() });
  });

  registerV22Routes(app, store);
  registerV30Routes(app, store);
  registerV40Routes(app, store);

  // ============================================================
  // FIRST-RUN SETUP WIZARD (OOBE)
  // ============================================================
  app.get('/api/setup/status', (_req, res) => {
    const settings = getSettings(store);
    const users = store.all(
      'SELECT id, name_ar, name_en, role, phone, monthly_salary, is_active FROM users ORDER BY id ASC',
    );
    res.json({
      setup_completed: Boolean(settings.setup_completed),
      settings,
      users,
    });
  });

  app.post('/api/setup/complete', (req: Request, res: Response) => {
    try {
      const b = req.body || {};
      const cur = getSettings(store);
      const businessType = ['full_restaurant', 'fast_food', 'cafe', 'cloud_kitchen'].includes(b.business_type)
        ? b.business_type
        : cur.business_type || 'full_restaurant';

      const nameAr = String(b.restaurant_name_ar || '').trim();
      const nameEn = String(b.restaurant_name_en || '').trim() || nameAr;
      if (!nameAr) {
        res.status(400).json({ error: 'Restaurant name is required / اسم المطعم مطلوب' });
        return;
      }

      const admin = b.admin || {};
      const adminPin = String(admin.pin || '').trim();
      if (adminPin.length < 4) {
        res.status(400).json({ error: 'Master PIN must be at least 4 characters / الرقم السري يجب أن يكون 4 خانات على الأقل' });
        return;
      }

      const presetKey = String(b.preset_key || cur.preset_key || 'saudi');
      const preset = REGIONAL_PRESETS[presetKey] || {};
      const dataMode: 'demo' | 'clean' = b.data_mode === 'clean' ? 'clean' : 'demo';
      const taxEnabled = b.tax_enabled !== undefined ? (b.tax_enabled ? 1 : 0) : 1;
      const extraUsers: Array<{
        name_ar: string;
        name_en?: string;
        role: string;
        pin: string;
        phone?: string;
        monthly_salary?: number;
      }> = Array.isArray(b.extra_users) ? b.extra_users : [];

      store.transaction(() => {
        // 1. Update Settings & mark setup completed
        store.run(
          `UPDATE settings SET
            business_type = ?,
            restaurant_name_ar = ?,
            restaurant_name_en = ?,
            vat_number = ?,
            cr_number = ?,
            address_ar = ?,
            address_en = ?,
            phone = ?,
            preset_key = ?,
            currency_code = ?,
            currency_symbol_ar = ?,
            currency_symbol_en = ?,
            tax_name_ar = ?,
            tax_name_en = ?,
            tax_rate = ?,
            tax_inclusive = ?,
            enable_zatca_qr = ?,
            tax_enabled = ?,
            setup_completed = 1
          WHERE id = 1`,
          [
            businessType,
            nameAr,
            nameEn,
            b.vat_number !== undefined ? String(b.vat_number) : cur.vat_number,
            b.cr_number !== undefined ? String(b.cr_number) : cur.cr_number,
            b.address_ar !== undefined ? String(b.address_ar) : cur.address_ar,
            b.address_en !== undefined ? String(b.address_en) : cur.address_en,
            b.phone !== undefined ? String(b.phone) : cur.phone,
            presetKey,
            b.currency_code ?? preset.currency_code ?? cur.currency_code,
            b.currency_symbol_ar ?? preset.currency_symbol_ar ?? cur.currency_symbol_ar,
            b.currency_symbol_en ?? preset.currency_symbol_en ?? cur.currency_symbol_en,
            b.tax_name_ar ?? preset.tax_name_ar ?? cur.tax_name_ar,
            b.tax_name_en ?? preset.tax_name_en ?? cur.tax_name_en,
            taxEnabled ? Number(b.tax_rate ?? preset.tax_rate ?? cur.tax_rate) : 0,
            b.tax_inclusive !== undefined
              ? b.tax_inclusive ? 1 : 0
              : (preset.tax_inclusive ?? cur.tax_inclusive),
            taxEnabled
              ? b.enable_zatca_qr !== undefined
                ? b.enable_zatca_qr ? 1 : 0
                : (preset.enable_zatca_qr ?? cur.enable_zatca_qr)
              : 0,
            taxEnabled,
          ],
        );

        // 2. Update Master Admin User (id = 1)
        const adminNameAr = String(admin.name_ar || 'المدير الرئيسي').trim();
        const adminNameEn = String(admin.name_en || adminNameAr).trim();
        store.run(
          `UPDATE users SET name_ar = ?, name_en = ?, role = 'admin', pin = '***', pin_hash = ?, phone = ?, is_active = 1 WHERE id = 1`,
          [adminNameAr, adminNameEn, hashPin(adminPin), String(admin.phone || '')],
        );

        // 3. Zero-Start Clean Mode (wipe ALL demo transactions, demo products, recipes, inventory, suppliers, drivers, customers & demo staff)
        if (dataMode === 'clean') {
          store.run('DELETE FROM order_items');
          store.run('DELETE FROM orders');
          store.run('DELETE FROM purchase_items');
          store.run('DELETE FROM purchases');
          store.run('DELETE FROM expenses');
          store.run('DELETE FROM custodies');
          store.run('DELETE FROM shifts');
          store.run('DELETE FROM stock_movements');
          store.run('DELETE FROM journal_lines');
          store.run('DELETE FROM journal_entries');
          store.run('DELETE FROM recipes');
          store.run('DELETE FROM menu_items');
          store.run('DELETE FROM inventory_items');
          store.run('DELETE FROM suppliers');
          store.run('DELETE FROM drivers');
          store.run('DELETE FROM customers');
          store.run("UPDATE dining_tables SET status = 'available', active_order_id = NULL");
          store.run('DELETE FROM users WHERE id > 1');
        }

        // 4. Add additional users entered in Setup Wizard
        const validRoles = ['admin', 'accountant', 'cashier', 'chef', 'waiter'];
        for (const eu of extraUsers) {
          const euNameAr = String(eu.name_ar || '').trim();
          const euPin = String(eu.pin || '').trim();
          if (!euNameAr || euPin.length < 4) continue;
          const euNameEn = String(eu.name_en || euNameAr).trim();
          const euRole = validRoles.includes(eu.role) ? eu.role : 'cashier';
          store.run(
            `INSERT INTO users (name_ar, name_en, role, pin, pin_hash, phone, monthly_salary, is_active)
             VALUES (?, ?, ?, '***', ?, ?, ?, 1)`,
            [euNameAr, euNameEn, euRole, hashPin(euPin), String(eu.phone || ''), Number(eu.monthly_salary || 0)],
          );
        }
      });

      const settings = getSettings(store);
      const adminRow = store.get<Record<string, any>>(
        'SELECT id, name_ar, name_en, role, phone, monthly_salary, is_active, created_at FROM users WHERE id = 1',
      );
      const sess = adminRow
        ? createSession(store, {
            id: Number(adminRow.id),
            name_ar: String(adminRow.name_ar),
            name_en: String(adminRow.name_en),
            role: adminRow.role,
            phone: String(adminRow.phone || ''),
            monthly_salary: Number(adminRow.monthly_salary || 0),
            is_active: Number(adminRow.is_active || 1),
          })
        : null;
      const users = store.all(
        'SELECT id, name_ar, name_en, role, phone, monthly_salary, is_active, created_at FROM users ORDER BY id ASC',
      );
      res.json({ ok: true, settings, adminUser: adminRow, token: sess?.token || '', users });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/setup/reset-wizard', (_req, res) => {
    store.run('UPDATE settings SET setup_completed = 0 WHERE id = 1');
    res.json({ ok: true, settings: getSettings(store) });
  });

  // ============================================================
  // CLIENT-SERVER LAN NETWORK INFO
  // ============================================================
  app.get('/api/network/info', async (_req, res) => {
    const port = Number(app.locals.serverPort || process.env.PORT || 3456);
    const ifaces = os.networkInterfaces();
    const lanIps: string[] = [];
    for (const entries of Object.values(ifaces)) {
      for (const info of entries || []) {
        if (info.family === 'IPv4' && !info.internal) {
          lanIps.push(info.address);
        }
      }
    }
    const lanUrls = lanIps.map((ip) => `http://${ip}:${port}`);
    const primaryUrl = lanUrls[0] || `http://127.0.0.1:${port}`;
    const qrSvg = await generateQrSvg(primaryUrl);
    res.json({
      hostname: os.hostname(),
      port,
      lanIps,
      lanUrls,
      primaryUrl,
      qrSvg,
    });
  });

  // ============================================================
  // DATA CLEANUP / RESET (ADMIN PIN PROTECTED)
  // ============================================================
  app.post('/api/settings/clean-data', (req: Request, res: Response) => {
    try {
      const adminPin = String(req.body?.admin_pin || '').trim();
      const scope = String(req.body?.scope || 'transactions');
      const admin = findUserByPin(store, adminPin, 'admin');
      if (!admin) {
        res.status(403).json({ error: 'Invalid Master Admin PIN / الرقم السري للمدير غير صحيح' });
        return;
      }

      store.transaction(() => {
        // Always wipe operational & financial transactions
        store.run('DELETE FROM order_items');
        store.run('DELETE FROM orders');
        store.run('DELETE FROM purchase_items');
        store.run('DELETE FROM purchases');
        store.run('DELETE FROM expenses');
        store.run('DELETE FROM custodies');
        store.run('DELETE FROM shifts');
        store.run('DELETE FROM stock_movements');
        store.run('DELETE FROM journal_lines');
        store.run('DELETE FROM journal_entries');
        store.run("UPDATE dining_tables SET status = 'available', active_order_id = NULL");

        if (scope === 'transactions') {
          store.run('UPDATE inventory_items SET quantity = 0');
          store.run('UPDATE customers SET orders_count = 0, total_spent = 0, last_order_at = NULL');
        } else if (scope === 'full_clean' || scope === 'factory_reset') {
          store.run('DELETE FROM recipes');
          store.run('DELETE FROM menu_items');
          store.run('DELETE FROM inventory_items');
          store.run('DELETE FROM suppliers');
          store.run('DELETE FROM drivers');
          store.run('DELETE FROM customers');
          store.run('DELETE FROM users WHERE id > 1');
          if (scope === 'factory_reset') {
            store.run('UPDATE settings SET setup_completed = 0 WHERE id = 1');
          }
        }
      });

      res.json({ ok: true, scope, settings: getSettings(store) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // ============================================================
  // PERIODIC PROFIT REPORTS (DAILY / MONTHLY / YEARLY / CUSTOM)
  // ============================================================
  app.get('/api/reports/profits', (req: Request, res: Response) => {
    const period = String(req.query.period || 'monthly');
    const today = todayIso();
    let fromDate = today;
    let toDate = today;

    if (period === 'daily') {
      const d = String(req.query.date || today).slice(0, 10);
      fromDate = d;
      toDate = d;
    } else if (period === 'monthly') {
      const ym = String(req.query.month || today.slice(0, 7)).slice(0, 7);
      const [y, m] = ym.split('-').map(Number);
      const lastDay = new Date(y, m, 0).getDate();
      fromDate = `${ym}-01`;
      toDate = `${ym}-${String(lastDay).padStart(2, '0')}`;
    } else if (period === 'yearly') {
      const y = String(req.query.year || today.slice(0, 4)).slice(0, 4);
      fromDate = `${y}-01-01`;
      toDate = `${y}-12-31`;
    } else {
      fromDate = String(req.query.from || today.slice(0, 7) + '-01').slice(0, 10);
      toDate = String(req.query.to || today).slice(0, 10);
    }

    const pnl = getIncomeStatement(store, fromDate, toDate);

    const salesAgg = store.get<{
      gross_inc_tax: number;
      subtotal_net: number;
      discounts: number;
      vat_collected: number;
      cogs: number;
      orders_count: number;
      cash_total: number;
      card_total: number;
      delivery_total: number;
    }>(
      `SELECT COALESCE(SUM(total_amount),0) AS gross_inc_tax,
              COALESCE(SUM(subtotal),0) AS subtotal_net,
              COALESCE(SUM(discount_amount),0) AS discounts,
              COALESCE(SUM(tax_amount),0) AS vat_collected,
              COALESCE(SUM(cogs_amount),0) AS cogs,
              COUNT(*) AS orders_count,
              COALESCE(SUM(cash_paid),0) AS cash_total,
              COALESCE(SUM(card_paid),0) AS card_total,
              COALESCE(SUM(delivery_paid),0) AS delivery_total
       FROM orders
       WHERE status = 'paid' AND date(created_at) >= ? AND date(created_at) <= ?`,
      [fromDate, toDate],
    );

    const grossSalesIncTax = round2(Number(salesAgg?.gross_inc_tax ?? 0));
    const ordersCount = Number(salesAgg?.orders_count ?? 0);
    const avgOrderValue = ordersCount > 0 ? round2(grossSalesIncTax / ordersCount) : 0;

    // Buckets: hourly for daily, monthly (YYYY-MM) for yearly, daily (YYYY-MM-DD) for monthly/custom
    const bucketExprOrder =
      period === 'daily'
        ? "substr(created_at, 12, 2) || ':00'"
        : period === 'yearly'
          ? 'substr(date(created_at), 1, 7)'
          : 'date(created_at)';
    const bucketExprExp =
      period === 'yearly' ? 'substr(expense_date, 1, 7)' : 'expense_date';

    const orderBuckets = store.all<{
      bucket: string;
      sales: number;
      net_revenue: number;
      discounts: number;
      vat: number;
      cogs: number;
      orders_count: number;
    }>(
      `SELECT ${bucketExprOrder} AS bucket,
              ROUND(COALESCE(SUM(total_amount),0), 2) AS sales,
              ROUND(COALESCE(SUM(subtotal - discount_amount),0), 2) AS net_revenue,
              ROUND(COALESCE(SUM(discount_amount),0), 2) AS discounts,
              ROUND(COALESCE(SUM(tax_amount),0), 2) AS vat,
              ROUND(COALESCE(SUM(cogs_amount),0), 2) AS cogs,
              COUNT(*) AS orders_count
       FROM orders
       WHERE status = 'paid' AND date(created_at) >= ? AND date(created_at) <= ?
       GROUP BY bucket
       ORDER BY bucket ASC`,
      [fromDate, toDate],
    );

    const expenseBuckets =
      period === 'daily'
        ? []
        : store.all<{ bucket: string; expenses: number }>(
            `SELECT ${bucketExprExp} AS bucket,
                    ROUND(COALESCE(SUM(amount),0), 2) AS expenses
             FROM expenses
             WHERE expense_date >= ? AND expense_date <= ?
             GROUP BY bucket`,
            [fromDate, toDate],
          );

    const expMap = new Map<string, number>();
    for (const eb of expenseBuckets) expMap.set(eb.bucket, Number(eb.expenses || 0));

    const allKeys = Array.from(new Set([...orderBuckets.map((b) => b.bucket), ...expenseBuckets.map((e) => e.bucket)])).sort();
    const orderMap = new Map(orderBuckets.map((b) => [b.bucket, b]));

    const buckets = allKeys.map((key) => {
      const ob = orderMap.get(key);
      const sales = round2(Number(ob?.sales ?? 0));
      const netRevenue = round2(Number(ob?.net_revenue ?? 0));
      const cogs = round2(Number(ob?.cogs ?? 0));
      const expenses = round2(Number(expMap.get(key) ?? 0));
      const grossProfit = round2(netRevenue - cogs);
      const netProfit = round2(grossProfit - expenses);
      return {
        label: key,
        ordersCount: Number(ob?.orders_count ?? 0),
        sales,
        discounts: round2(Number(ob?.discounts ?? 0)),
        vat: round2(Number(ob?.vat ?? 0)),
        netRevenue,
        cogs,
        expenses,
        grossProfit,
        netProfit,
      };
    });

    const byChannel = store.all<{ order_type: string; total: number; count: number }>(
      `SELECT order_type, ROUND(COALESCE(SUM(total_amount),0), 2) AS total, COUNT(*) AS count
       FROM orders
       WHERE status = 'paid' AND date(created_at) >= ? AND date(created_at) <= ?
       GROUP BY order_type`,
      [fromDate, toDate],
    );

    const topProducts = store.all<{
      menu_item_id: number;
      item_name_ar: string;
      item_name_en: string;
      qty_sold: number;
      revenue: number;
      cost: number;
    }>(
      `SELECT oi.menu_item_id, oi.item_name_ar, oi.item_name_en,
              SUM(oi.quantity) AS qty_sold,
              ROUND(SUM(oi.line_total), 2) AS revenue,
              ROUND(SUM(oi.unit_cost * oi.quantity), 2) AS cost
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       WHERE o.status = 'paid' AND date(o.created_at) >= ? AND date(o.created_at) <= ?
       GROUP BY oi.menu_item_id
       ORDER BY revenue DESC
       LIMIT 15`,
      [fromDate, toDate],
    ).map((p) => {
      const profit = round2(Number(p.revenue) - Number(p.cost));
      const marginPct = Number(p.revenue) > 0 ? round2((profit / Number(p.revenue)) * 100) : 0;
      return { ...p, profit, marginPct };
    });

    res.json({
      period,
      fromDate,
      toDate,
      summary: {
        grossSalesIncTax,
        ordersCount,
        avgOrderValue,
        discounts: pnl.discounts,
        vatCollected: round2(Number(salesAgg?.vat_collected ?? 0)),
        netRevenue: pnl.netRevenue,
        totalCogs: pnl.totalCogs,
        foodCostPct: pnl.netRevenue > 0 ? round2((pnl.totalCogs / pnl.netRevenue) * 100) : 0,
        grossProfit: pnl.grossProfit,
        grossMarginPct: pnl.grossMarginPct,
        operatingExpenses: pnl.totalOperatingExpenses,
        netProfit: pnl.netIncome,
        netMarginPct: pnl.netMarginPct,
      },
      byPayment: {
        cash: round2(Number(salesAgg?.cash_total ?? 0)),
        card: round2(Number(salesAgg?.card_total ?? 0)),
        delivery: round2(Number(salesAgg?.delivery_total ?? 0)),
      },
      byChannel,
      buckets,
      topProducts,
      expenseBreakdown: pnl.operatingExpenses.filter((e) => Math.abs(e.net_balance) > 0.001),
    });
  });

  // ============================================================
  // DELIVERY DRIVERS & DEDICATED DELIVERY REPORTS
  // ============================================================
  app.get('/api/drivers', (_req, res) => {
    const drivers = store.all(
      `SELECT d.*,
              COUNT(o.id) AS deliveries_count,
              ROUND(COALESCE(SUM(CASE WHEN o.status = 'paid' THEN o.total_amount ELSE 0 END), 0), 2) AS total_delivered_sales
       FROM drivers d
       LEFT JOIN orders o ON o.driver_id = d.id AND o.status = 'paid'
       GROUP BY d.id
       ORDER BY d.id ASC`,
    );
    res.json(drivers);
  });

  app.post('/api/drivers', (req: Request, res: Response) => {
    const b = req.body || {};
    const nameAr = String(b.name_ar || '').trim();
    if (!nameAr) {
      res.status(400).json({ error: 'Driver name is required / اسم السائق مطلوب' });
      return;
    }
    const nameEn = String(b.name_en || nameAr).trim();
    const r = store.run(
      'INSERT INTO drivers (name_ar, name_en, phone, vehicle_info, is_active) VALUES (?, ?, ?, ?, 1)',
      [nameAr, nameEn, String(b.phone || '').trim(), String(b.vehicle_info || '').trim()],
    );
    res.status(201).json(store.get('SELECT * FROM drivers WHERE id = ?', [r.lastInsertRowid]));
  });

  app.patch('/api/drivers/:id', (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const cur = store.get<Record<string, unknown>>('SELECT * FROM drivers WHERE id = ?', [id]);
    if (!cur) {
      res.status(404).json({ error: 'Driver not found' });
      return;
    }
    const b = req.body || {};
    store.run(
      'UPDATE drivers SET name_ar = ?, name_en = ?, phone = ?, vehicle_info = ?, is_active = ? WHERE id = ?',
      [
        b.name_ar ?? cur.name_ar,
        b.name_en ?? cur.name_en,
        b.phone ?? cur.phone,
        b.vehicle_info ?? cur.vehicle_info,
        b.is_active !== undefined ? (b.is_active ? 1 : 0) : cur.is_active,
        id,
      ],
    );
    res.json(store.get('SELECT * FROM drivers WHERE id = ?', [id]));
  });

  app.get('/api/reports/delivery', (req: Request, res: Response) => {
    const period = String(req.query.period || 'monthly');
    const today = todayIso();
    let fromDate = today;
    let toDate = today;

    if (period === 'daily') {
      const d = String(req.query.date || today).slice(0, 10);
      fromDate = d;
      toDate = d;
    } else if (period === 'monthly') {
      const ym = String(req.query.month || today.slice(0, 7)).slice(0, 7);
      const [y, m] = ym.split('-').map(Number);
      const lastDay = new Date(y, m, 0).getDate();
      fromDate = `${ym}-01`;
      toDate = `${ym}-${String(lastDay).padStart(2, '0')}`;
    } else if (period === 'yearly') {
      const y = String(req.query.year || today.slice(0, 4)).slice(0, 4);
      fromDate = `${y}-01-01`;
      toDate = `${y}-12-31`;
    } else {
      fromDate = String(req.query.from || today.slice(0, 7) + '-01').slice(0, 10);
      toDate = String(req.query.to || today).slice(0, 10);
    }

    const driverFilterId = req.query.driver_id ? Number(req.query.driver_id) : null;
    const filters = ["(o.order_type = 'delivery' OR o.payment_method = 'delivery')", 'date(o.created_at) >= ?', 'date(o.created_at) <= ?'];
    const params: (string | number)[] = [fromDate, toDate];
    if (driverFilterId) {
      filters.push('o.driver_id = ?');
      params.push(driverFilterId);
    }
    const whereClause = filters.join(' AND ');

    const orders = store.all(
      `SELECT o.*,
              d.name_ar AS driver_ref_name_ar, d.name_en AS driver_ref_name_en, d.phone AS driver_phone, d.vehicle_info
       FROM orders o
       LEFT JOIN drivers d ON d.id = o.driver_id
       WHERE ${whereClause}
       ORDER BY o.id DESC
       LIMIT 300`,
      params,
    );

    const paidOrders = orders.filter((o: any) => o.status === 'paid');
    const totalSales = round2(paidOrders.reduce((s: number, o: any) => s + Number(o.total_amount || 0), 0));
    const totalDiscounts = round2(paidOrders.reduce((s: number, o: any) => s + Number(o.discount_amount || 0), 0));
    const ordersCount = paidOrders.length;
    const avgOrder = ordersCount > 0 ? round2(totalSales / ordersCount) : 0;

    const byDriverMap = new Map<string, {
      driver_id: number | null;
      driver_name: string;
      driver_phone: string;
      orders_count: number;
      total_sales: number;
      discounts: number;
    }>();

    for (const o of paidOrders as any[]) {
      const key = o.driver_id ? `id:${o.driver_id}` : o.driver_name ? `name:${o.driver_name}` : 'unassigned';
      const label = o.driver_ref_name_ar || o.driver_name || 'غير محدد / Unassigned';
      const cur = byDriverMap.get(key) || {
        driver_id: o.driver_id ? Number(o.driver_id) : null,
        driver_name: label,
        driver_phone: o.driver_phone || '',
        orders_count: 0,
        total_sales: 0,
        discounts: 0,
      };
      cur.orders_count += 1;
      cur.total_sales = round2(cur.total_sales + Number(o.total_amount || 0));
      cur.discounts = round2(cur.discounts + Number(o.discount_amount || 0));
      byDriverMap.set(key, cur);
    }

    const byProviderMap = new Map<string, { provider: string; orders_count: number; total_sales: number }>();
    for (const o of paidOrders as any[]) {
      const p = o.delivery_provider || 'In-House Delivery';
      const cur = byProviderMap.get(p) || { provider: p, orders_count: 0, total_sales: 0 };
      cur.orders_count += 1;
      cur.total_sales = round2(cur.total_sales + Number(o.total_amount || 0));
      byProviderMap.set(p, cur);
    }

    const activeDriversCount = Number(
      store.get<{ cnt: number }>('SELECT COUNT(*) as cnt FROM drivers WHERE is_active = 1')?.cnt ?? 0,
    );

    res.json({
      period,
      fromDate,
      toDate,
      summary: {
        totalSales,
        ordersCount,
        avgOrder,
        totalDiscounts,
        activeDriversCount,
      },
      byDriver: Array.from(byDriverMap.values()).sort((a, b) => b.total_sales - a.total_sales),
      byProvider: Array.from(byProviderMap.values()).sort((a, b) => b.total_sales - a.total_sales),
      orders,
    });
  });

  // ============================================================
  // SETTINGS, PRESETS & BACKUP/RESTORE
  // ============================================================
  app.get('/api/settings', (_req, res) => {
    const s = getSettings(store);
    const { zatca_private_key, ...safe } = s as any;
    res.json({ ...safe, has_zatca_private_key: Boolean(zatca_private_key) });
  });

  app.put('/api/settings', (req: Request, res: Response) => {
    const cur = getSettings(store);
    const b = req.body || {};
    const taxEnabled = b.tax_enabled !== undefined ? (b.tax_enabled ? 1 : 0) : (cur.tax_enabled ?? 1);
    store.run(
      `UPDATE settings SET
        restaurant_name_ar = ?, restaurant_name_en = ?, vat_number = ?, cr_number = ?,
        address_ar = ?, address_en = ?, phone = ?, currency_code = ?,
        currency_symbol_ar = ?, currency_symbol_en = ?, tax_name_ar = ?, tax_name_en = ?,
        tax_rate = ?, tax_inclusive = ?, enable_zatca_qr = ?, receipt_footer_ar = ?,
        receipt_footer_en = ?, preset_key = ?, business_type = ?, require_pin_on_startup = ?,
        tax_enabled = ?, printer_name = ?, kitchen_printer_name = ?, invoice_format = ?,
        default_delivery_fee = ?, auto_print_receipt = ?, auto_print_kitchen = ?,
        open_cash_drawer = ?, loyalty_enabled = ?, loyalty_points_per_currency = ?, loyalty_point_value = ?,
        enforce_api_auth = ?, cloud_sync_path = ?, cloud_sync_enabled = ?,
        owner_whatsapp = ?, owner_email = ?, owner_webhook_url = ?,
        zatca_phase = ?, zatca_env = ?, zatca_crn = ?, zatca_street = ?, zatca_building = ?,
        zatca_district = ?, zatca_city = ?, zatca_postal_code = ?, zatca_csid = ?,
        zatca_private_key = ?, active_branch_id = ?
      WHERE id = 1`,
      [
        b.restaurant_name_ar ?? cur.restaurant_name_ar,
        b.restaurant_name_en ?? cur.restaurant_name_en,
        b.vat_number ?? cur.vat_number,
        b.cr_number ?? cur.cr_number,
        b.address_ar ?? cur.address_ar,
        b.address_en ?? cur.address_en,
        b.phone ?? cur.phone,
        b.currency_code ?? cur.currency_code,
        b.currency_symbol_ar ?? cur.currency_symbol_ar,
        b.currency_symbol_en ?? cur.currency_symbol_en,
        b.tax_name_ar ?? cur.tax_name_ar,
        b.tax_name_en ?? cur.tax_name_en,
        Number(b.tax_rate ?? cur.tax_rate),
        b.tax_inclusive !== undefined ? (b.tax_inclusive ? 1 : 0) : cur.tax_inclusive,
        b.enable_zatca_qr !== undefined ? (b.enable_zatca_qr ? 1 : 0) : cur.enable_zatca_qr,
        b.receipt_footer_ar ?? cur.receipt_footer_ar,
        b.receipt_footer_en ?? cur.receipt_footer_en,
        b.preset_key ?? cur.preset_key,
        b.business_type ?? cur.business_type ?? 'full_restaurant',
        b.require_pin_on_startup !== undefined
          ? b.require_pin_on_startup ? 1 : 0
          : (cur.require_pin_on_startup ?? 1),
        taxEnabled,
        b.printer_name !== undefined ? String(b.printer_name) : (cur.printer_name ?? ''),
        b.kitchen_printer_name !== undefined ? String(b.kitchen_printer_name) : (cur.kitchen_printer_name ?? ''),
        b.invoice_format === 'a4' ? 'a4' : (b.invoice_format === '80mm' ? '80mm' : (cur.invoice_format ?? '80mm')),
        round2(Math.max(0, Number(b.default_delivery_fee ?? cur.default_delivery_fee ?? 0))),
        b.auto_print_receipt !== undefined ? (b.auto_print_receipt ? 1 : 0) : Number(cur.auto_print_receipt ?? 0),
        b.auto_print_kitchen !== undefined ? (b.auto_print_kitchen ? 1 : 0) : Number(cur.auto_print_kitchen ?? 0),
        b.open_cash_drawer !== undefined ? (b.open_cash_drawer ? 1 : 0) : Number(cur.open_cash_drawer ?? 0),
        b.loyalty_enabled !== undefined ? (b.loyalty_enabled ? 1 : 0) : Number(cur.loyalty_enabled ?? 1),
        Number(b.loyalty_points_per_currency ?? cur.loyalty_points_per_currency ?? 0.1),
        Number(b.loyalty_point_value ?? cur.loyalty_point_value ?? 0.5),
        b.enforce_api_auth !== undefined ? (b.enforce_api_auth ? 1 : 0) : Number(cur.enforce_api_auth ?? 1),
        b.cloud_sync_path !== undefined ? String(b.cloud_sync_path).trim() : String(cur.cloud_sync_path ?? ''),
        b.cloud_sync_enabled !== undefined ? (b.cloud_sync_enabled ? 1 : 0) : Number(cur.cloud_sync_enabled ?? 0),
        b.owner_whatsapp !== undefined ? String(b.owner_whatsapp).trim() : String(cur.owner_whatsapp ?? ''),
        b.owner_email !== undefined ? String(b.owner_email).trim() : String(cur.owner_email ?? ''),
        b.owner_webhook_url !== undefined ? String(b.owner_webhook_url).trim() : String(cur.owner_webhook_url ?? ''),
        b.zatca_phase !== undefined ? (Number(b.zatca_phase) === 2 ? 2 : 1) : Number(cur.zatca_phase ?? 1),
        b.zatca_env !== undefined && ['sandbox', 'simulation', 'production'].includes(String(b.zatca_env))
          ? String(b.zatca_env)
          : String(cur.zatca_env ?? 'sandbox'),
        b.zatca_crn !== undefined ? String(b.zatca_crn).trim() : String(cur.zatca_crn ?? ''),
        b.zatca_street !== undefined ? String(b.zatca_street).trim() : String(cur.zatca_street ?? ''),
        b.zatca_building !== undefined ? String(b.zatca_building).trim() : String(cur.zatca_building ?? ''),
        b.zatca_district !== undefined ? String(b.zatca_district).trim() : String(cur.zatca_district ?? ''),
        b.zatca_city !== undefined ? String(b.zatca_city).trim() : String(cur.zatca_city ?? 'الرياض'),
        b.zatca_postal_code !== undefined ? String(b.zatca_postal_code).trim() : String(cur.zatca_postal_code ?? ''),
        b.zatca_csid !== undefined ? String(b.zatca_csid).trim() : String(cur.zatca_csid ?? ''),
        b.zatca_private_key !== undefined && String(b.zatca_private_key).trim()
          ? String(b.zatca_private_key).trim()
          : String(cur.zatca_private_key ?? ''),
        b.active_branch_id !== undefined ? Math.max(1, Number(b.active_branch_id || 1)) : Number(cur.active_branch_id ?? 1),
      ],
    );
    const updated = getSettings(store);
    const { zatca_private_key, ...safe } = updated as any;
    res.json({ ...safe, has_zatca_private_key: Boolean(zatca_private_key) });
  });

  app.post('/api/settings/preset', (req: Request, res: Response) => {
    const key = String(req.body?.preset_key || '');
    const preset = REGIONAL_PRESETS[key];
    if (!preset) {
      res.status(400).json({ error: 'Unknown preset' });
      return;
    }
    const cur = getSettings(store);
    const merged = { ...cur, ...preset };
    store.run(
      `UPDATE settings SET
        currency_code = ?, currency_symbol_ar = ?, currency_symbol_en = ?,
        tax_name_ar = ?, tax_name_en = ?, tax_rate = ?, tax_inclusive = ?,
        enable_zatca_qr = ?, preset_key = ?
      WHERE id = 1`,
      [
        merged.currency_code,
        merged.currency_symbol_ar,
        merged.currency_symbol_en,
        merged.tax_name_ar,
        merged.tax_name_en,
        merged.tax_rate,
        merged.tax_inclusive ? 1 : 0,
        merged.enable_zatca_qr ? 1 : 0,
        merged.preset_key,
      ],
    );
    res.json(getSettings(store));
  });

  app.get('/api/backup', (_req, res) => {
    const buf = store.exportBuffer();
    const filename = `mahmoud-restaurant-backup-${todayIso()}.db`;
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buf);
  });

  app.post('/api/restore', async (req: Request, res: Response) => {
    try {
      const base64 = String(req.body?.base64 || '');
      if (!base64) {
        res.status(400).json({ error: 'Missing backup data' });
        return;
      }
      const buf = Buffer.from(base64, 'base64');
      await store.restoreBuffer(buf);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Database location & Daily Automatic Backup endpoints
  const buildStorageSnapshot = () => {
    const settings = getSettings(store);
    const dbPath = store.getDbPath() || '';
    const dbDir = dbPath ? path.dirname(dbPath) : '';
    const backupDir = String(settings.auto_backup_dir || '').trim();
    let recentBackups: Array<{ name: string; path: string; size_bytes: number; updated_at: string }> = [];
    if (backupDir && fs.existsSync(backupDir)) {
      try {
        recentBackups = fs
          .readdirSync(backupDir)
          .filter((f) => f.endsWith('.db'))
          .map((f) => {
            const full = path.join(backupDir, f);
            const stat = fs.statSync(full);
            return { name: f, path: full, size_bytes: stat.size, updated_at: stat.mtime.toISOString() };
          })
          .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
          .slice(0, 15);
      } catch {
        recentBackups = [];
      }
    }
    return {
      db_path: dbPath,
      db_dir: dbDir,
      auto_backup_enabled: Number(settings.auto_backup_enabled || 0) === 1,
      auto_backup_dir: backupDir,
      last_auto_backup_date: String(settings.last_auto_backup_date || ''),
      last_auto_backup_file: String(settings.last_auto_backup_file || ''),
      backup_keep_days: Number(settings.backup_keep_days || 30),
      recent_backups: recentBackups,
    };
  };

  app.get('/api/storage/config', (_req, res) => {
    res.json(buildStorageSnapshot());
  });

  app.put('/api/storage/config', (req: Request, res: Response) => {
    try {
      const b = req.body || {};
      const cur = getSettings(store);
      const enabled = b.auto_backup_enabled !== undefined ? (b.auto_backup_enabled ? 1 : 0) : Number(cur.auto_backup_enabled || 0);
      const dir = b.auto_backup_dir !== undefined ? String(b.auto_backup_dir).trim() : String(cur.auto_backup_dir || '');
      const keepDays = b.backup_keep_days !== undefined
        ? Math.max(1, Math.min(365, Number(b.backup_keep_days) || 30))
        : Number(cur.backup_keep_days || 30);

      if (enabled && dir) {
        fs.mkdirSync(path.resolve(dir), { recursive: true });
      }
      store.run(
        'UPDATE settings SET auto_backup_enabled = ?, auto_backup_dir = ?, backup_keep_days = ? WHERE id = 1',
        [enabled, dir, keepDays],
      );
      if (enabled && dir) {
        try {
          runDailyBackupIfDue(store, { force: false });
        } catch {
          // do not fail config save if immediate backup write had issue
        }
      }
      res.json(buildStorageSnapshot());
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/storage/backup-now', (req: Request, res: Response) => {
    try {
      const dirOverride = req.body?.dir ? String(req.body.dir).trim() : undefined;
      if (dirOverride) {
        store.run('UPDATE settings SET auto_backup_dir = ? WHERE id = 1', [dirOverride]);
      }
      const result = runDailyBackupIfDue(store, { force: true, dirOverride });
      if (!result.ran) {
        res.status(400).json({ error: 'يرجى تحديد مجلد النسخ الاحتياطي أولاً / Please select a backup folder first' });
        return;
      }
      res.json({ ok: true, ...result, config: buildStorageSnapshot() });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/storage/move-db', (req: Request, res: Response) => {
    try {
      const targetDir = String(req.body?.target_dir || '').trim();
      if (!targetDir) {
        res.status(400).json({ error: 'يرجى تحديد مجلد قاعدة البيانات / Target folder is required' });
        return;
      }
      const newDbPath = path.join(path.resolve(targetDir), 'mahmoud-restaurant.db');
      const movedPath = store.moveDatabaseTo(newDbPath);
      res.json({ ok: true, db_path: movedPath, db_dir: path.dirname(movedPath), config: buildStorageSnapshot() });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // ============================================================
  // DASHBOARD EXECUTIVE ANALYTICS
  // ============================================================
  app.get('/api/dashboard', (_req, res) => {
    const today = todayIso();
    const todayOrders = store.get<{ sales: number; orders_count: number; cogs: number; vat: number }>(
      `SELECT COALESCE(SUM(total_amount),0) AS sales,
              COUNT(*) AS orders_count,
              COALESCE(SUM(cogs_amount),0) AS cogs,
              COALESCE(SUM(tax_amount),0) AS vat
       FROM orders WHERE status = 'paid' AND date(created_at) = ?`,
      [today],
    );

    const pnl = getIncomeStatement(store);
    const vat = getVatReport(store);
    const bs = getBalanceSheet(store);
    const openShift = getOpenShift(store);
    if (openShift) {
      recalculateShiftLive(store, Number(openShift.id));
    }
    const refreshedShift = getOpenShift(store);

    const tablesSummary = store.get<{ total: number; occupied: number; available: number }>(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN status = 'occupied' THEN 1 ELSE 0 END) AS occupied,
              SUM(CASE WHEN status = 'available' THEN 1 ELSE 0 END) AS available
       FROM dining_tables`,
    );

    const kdsCountRow = store.get<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM orders
       WHERE status IN ('open', 'paid')
         AND COALESCE(kitchen_status, 'pending') IN ('pending', 'preparing', 'ready')
         AND (status = 'open' OR date(created_at) = ?)`,
      [today],
    );

    const customersCountRow = store.get<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM customers');

    const lowStock = store.all(
      `SELECT id, sku, name_ar, name_en, unit, quantity, reorder_level, avg_cost
       FROM inventory_items
       WHERE quantity <= reorder_level
       ORDER BY (quantity - reorder_level) ASC
       LIMIT 8`,
    );

    const dailyTrend = store.all<{ day: string; sales: number; cogs: number; orders_count: number }>(
      `SELECT date(created_at) AS day,
              ROUND(COALESCE(SUM(total_amount),0), 2) AS sales,
              ROUND(COALESCE(SUM(cogs_amount),0), 2) AS cogs,
              COUNT(*) AS orders_count
       FROM orders
       WHERE status = 'paid'
       GROUP BY date(created_at)
       ORDER BY day DESC
       LIMIT 7`,
    ).reverse();

    const byOrderType = store.all<{ order_type: string; total: number; count: number }>(
      `SELECT order_type, ROUND(COALESCE(SUM(total_amount),0), 2) AS total, COUNT(*) AS count
       FROM orders WHERE status = 'paid'
       GROUP BY order_type`,
    );

    const topDishes = store.all<{
      menu_item_id: number;
      item_name_ar: string;
      item_name_en: string;
      qty_sold: number;
      revenue: number;
      cost: number;
    }>(
      `SELECT oi.menu_item_id, oi.item_name_ar, oi.item_name_en,
              SUM(oi.quantity) AS qty_sold,
              ROUND(SUM(oi.line_total), 2) AS revenue,
              ROUND(SUM(oi.unit_cost * oi.quantity), 2) AS cost
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       WHERE o.status = 'paid'
       GROUP BY oi.menu_item_id
       ORDER BY revenue DESC
       LIMIT 6`,
    );

    const cashAcct = bs.assets.find((a) => a.code === '1101')?.net_balance ?? 0;
    const bankAcct = bs.assets.find((a) => a.code === '1102')?.net_balance ?? 0;

    res.json({
      today: {
        sales: round2(Number(todayOrders?.sales ?? 0)),
        ordersCount: Number(todayOrders?.orders_count ?? 0),
        cogs: round2(Number(todayOrders?.cogs ?? 0)),
        vat: round2(Number(todayOrders?.vat ?? 0)),
      },
      financials: {
        netRevenue: pnl.netRevenue,
        totalCogs: pnl.totalCogs,
        foodCostPct: pnl.netRevenue > 0 ? round2((pnl.totalCogs / pnl.netRevenue) * 100) : 0,
        grossProfit: pnl.grossProfit,
        grossMarginPct: pnl.grossMarginPct,
        totalExpenses: pnl.totalOperatingExpenses,
        netIncome: pnl.netIncome,
        netMarginPct: pnl.netMarginPct,
        netVatPayable: vat.netVatPayable,
        cashBalance: cashAcct,
        bankBalance: bankAcct,
        isBalanced: bs.isBalanced,
      },
      tables: tablesSummary,
      kdsActiveCount: Number(kdsCountRow?.cnt ?? 0),
      customersCount: Number(customersCountRow?.cnt ?? 0),
      openShift: refreshedShift || null,
      lowStock,
      dailyTrend,
      byOrderType,
      topDishes,
    });
  });

  // ============================================================
  // CUSTOMERS CRM & INSTANT PHONE AUTO-COMPLETE
  // ============================================================
  app.get('/api/customers', (req: Request, res: Response) => {
    const q = String(req.query.search || '').trim();
    if (q) {
      const like = `%${q}%`;
      res.json(
        store.all(
          `SELECT * FROM customers
           WHERE name LIKE ? OR phone LIKE ? OR address LIKE ?
           ORDER BY total_spent DESC, id DESC LIMIT 200`,
          [like, like, like],
        ),
      );
      return;
    }
    res.json(store.all('SELECT * FROM customers ORDER BY total_spent DESC, id DESC LIMIT 200'));
  });

  app.get('/api/customers/lookup', (req: Request, res: Response) => {
    const phone = String(req.query.phone || '').trim();
    if (!phone) {
      res.json({ exact: null, matches: [] });
      return;
    }
    const exact = store.get('SELECT * FROM customers WHERE phone = ?', [phone]) || null;
    const matches = store.all(
      'SELECT * FROM customers WHERE phone LIKE ? OR name LIKE ? ORDER BY orders_count DESC, id DESC LIMIT 6',
      [`%${phone}%`, `%${phone}%`],
    );
    res.json({ exact, matches });
  });

  app.post('/api/customers', (req: Request, res: Response) => {
    const b = req.body || {};
    const phone = String(b.phone || '').trim();
    const name = String(b.name || '').trim();
    if (!phone || !name) {
      res.status(400).json({ error: 'Customer name and phone are required / اسم العميل ورقم الجوال مطلوبان' });
      return;
    }
    const existing = store.get<{ id: number }>('SELECT id FROM customers WHERE phone = ?', [phone]);
    if (existing) {
      store.run(
        'UPDATE customers SET name = ?, address = ?, notes = ?, company_name = ?, vat_number = ?, cr_number = ? WHERE id = ?',
        [
          name,
          String(b.address || '').trim(),
          String(b.notes || '').trim(),
          String(b.company_name || '').trim(),
          String(b.vat_number || '').trim(),
          String(b.cr_number || '').trim(),
          existing.id,
        ],
      );
      res.json(store.get('SELECT * FROM customers WHERE id = ?', [existing.id]));
      return;
    }
    const r = store.run(
      'INSERT INTO customers (name, phone, address, notes, company_name, vat_number, cr_number) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [
        name,
        phone,
        String(b.address || '').trim(),
        String(b.notes || '').trim(),
        String(b.company_name || '').trim(),
        String(b.vat_number || '').trim(),
        String(b.cr_number || '').trim(),
      ],
    );
    res.status(201).json(store.get('SELECT * FROM customers WHERE id = ?', [r.lastInsertRowid]));
  });

  app.patch('/api/customers/:id', (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const cur = store.get<Record<string, unknown>>('SELECT * FROM customers WHERE id = ?', [id]);
    if (!cur) {
      res.status(404).json({ error: 'Customer not found' });
      return;
    }
    const b = req.body || {};
    const nextPhone = b.phone !== undefined ? String(b.phone).trim() : String(cur.phone);
    if (!nextPhone) {
      res.status(400).json({ error: 'Phone is required / رقم الجوال مطلوب' });
      return;
    }
    store.run(
      'UPDATE customers SET name = ?, phone = ?, address = ?, notes = ?, company_name = ?, vat_number = ?, cr_number = ? WHERE id = ?',
      [
        b.name !== undefined ? String(b.name).trim() : String(cur.name || ''),
        nextPhone,
        b.address !== undefined ? String(b.address).trim() : String(cur.address || ''),
        b.notes !== undefined ? String(b.notes).trim() : String(cur.notes || ''),
        b.company_name !== undefined ? String(b.company_name).trim() : String(cur.company_name || ''),
        b.vat_number !== undefined ? String(b.vat_number).trim() : String(cur.vat_number || ''),
        b.cr_number !== undefined ? String(b.cr_number).trim() : String(cur.cr_number || ''),
        id,
      ],
    );
    res.json(store.get('SELECT * FROM customers WHERE id = ?', [id]));
  });

  app.delete('/api/customers/:id', (req: Request, res: Response) => {
    const id = Number(req.params.id);
    store.run('DELETE FROM customers WHERE id = ?', [id]);
    res.json({ ok: true, id });
  });

  // ============================================================
  // USERS / EMPLOYEES & PAYROLL
  // ============================================================
  app.get('/api/users', (_req, res) => {
    const users = store.all(
      `SELECT id, name_ar, name_en, role, phone, monthly_salary, is_active, created_at
       FROM users ORDER BY id ASC`,
    );
    res.json(users);
  });

  app.post('/api/users', (req: Request, res: Response) => {
    const b = req.body || {};
    if (!b.name_ar || !b.name_en || !b.role || !b.pin) {
      res.status(400).json({ error: 'Missing required fields' });
      return;
    }
    const r = store.run(
      `INSERT INTO users (name_ar, name_en, role, pin, pin_hash, phone, monthly_salary) VALUES (?, ?, ?, '***', ?, ?, ?)`,
      [b.name_ar, b.name_en, b.role, hashPin(String(b.pin)), b.phone || '', Number(b.monthly_salary || 0)],
    );
    res.status(201).json(sanitizeUser(store.get<Record<string, any>>('SELECT * FROM users WHERE id = ?', [r.lastInsertRowid])));
  });

  app.patch('/api/users/:id', (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const cur = store.get<Record<string, unknown>>('SELECT * FROM users WHERE id = ?', [id]);
    if (!cur) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    const b = req.body || {};
    const nextPinHash =
      b.pin !== undefined && String(b.pin).trim() && String(b.pin).trim() !== '***'
        ? hashPin(String(b.pin))
        : String(cur.pin_hash || '');
    store.run(
      `UPDATE users SET name_ar = ?, name_en = ?, role = ?, pin = '***', pin_hash = ?, phone = ?, monthly_salary = ?, is_active = ?
       WHERE id = ?`,
      [
        b.name_ar ?? cur.name_ar,
        b.name_en ?? cur.name_en,
        b.role ?? cur.role,
        nextPinHash,
        b.phone ?? cur.phone,
        b.monthly_salary !== undefined ? Number(b.monthly_salary) : cur.monthly_salary,
        b.is_active !== undefined ? (b.is_active ? 1 : 0) : cur.is_active,
        id,
      ],
    );
    res.json(sanitizeUser(store.get<Record<string, any>>('SELECT * FROM users WHERE id = ?', [id])));
  });

  app.post('/api/users/verify-pin', (req: Request, res: Response) => {
    const pin = String(req.body?.pin || '');
    const user = findUserByPin(store, pin);
    if (!user) {
      res.status(401).json({ error: 'Invalid PIN' });
      return;
    }
    const sess = createSession(store, user);
    res.json({ ...user, token: sess.token, expires_at: sess.expires_at });
  });

  app.post('/api/users/post-payroll', (req: Request, res: Response) => {
    const paymentSource = req.body?.payment_source === 'cash' ? 'cash' : 'bank';
    const monthLabel = String(req.body?.month || todayIso().slice(0, 7));
    const activeStaff = store.all<{ id: number; name_ar: string; monthly_salary: number }>(
      'SELECT id, name_ar, monthly_salary FROM users WHERE is_active = 1 AND monthly_salary > 0',
    );
    const totalPayroll = round2(activeStaff.reduce((s, u) => s + Number(u.monthly_salary), 0));
    if (totalPayroll <= 0) {
      res.status(400).json({ error: 'No active salaries to post' });
      return;
    }

    const result = store.transaction(() => {
      const expNo = generateSeqNo(store, 'expenses', 'expense_no', 'EXP');
      const expRes = store.run(
        `INSERT INTO expenses (expense_no, expense_date, category_account_code, description_ar, description_en, amount, tax_amount, total_amount, payment_source, notes)
         VALUES (?, ?, '5203', ?, ?, ?, 0, ?, ?, ?)`,
        [
          expNo,
          todayIso(),
          `مسير رواتب الموظفين — ${monthLabel} (${activeStaff.length} موظف)`,
          `Monthly Staff Payroll — ${monthLabel} (${activeStaff.length} staff)`,
          totalPayroll,
          totalPayroll,
          paymentSource,
          'Payroll batch posting',
        ],
      );

      const creditAcct = paymentSource === 'cash' ? '1101' : '1102';
      const entryId = postJournalEntry(store, {
        entry_date: todayIso(),
        description_ar: `صرف رواتب الموظفين لشهر ${monthLabel}`,
        description_en: `Staff Payroll Disbursement ${monthLabel}`,
        reference_type: 'payroll',
        reference_id: expRes.lastInsertRowid,
        lines: [
          { account_code: '5203', debit: totalPayroll, credit: 0, memo: `رواتب ${monthLabel}` },
          { account_code: creditAcct, debit: 0, credit: totalPayroll, memo: paymentSource === 'cash' ? 'صرف نقدي' : 'تحويل بنكي' },
        ],
      });
      return { expense_no: expNo, totalPayroll, staffCount: activeStaff.length, journalEntryId: entryId };
    });

    res.status(201).json(result);
  });

  // ============================================================
  // MENU & DINING TABLES & POS ORDERS
  // ============================================================
  app.get('/api/menu', (_req, res) => {
    const categories = store.all('SELECT * FROM menu_categories ORDER BY sort_order ASC, id ASC');
    const items = store.all<{
      id: number;
      category_id: number;
      sku: string;
      name_ar: string;
      name_en: string;
      price: number;
      is_available: number;
    }>('SELECT * FROM menu_items ORDER BY category_id ASC, id ASC');

    const enriched = items.map((item) => {
      const recipe = store.all<{
        inventory_item_id: number;
        name_ar: string;
        name_en: string;
        unit: string;
        quantity_required: number;
        avg_cost: number;
        stock_qty: number;
      }>(
        `SELECT r.inventory_item_id, i.name_ar, i.name_en, i.unit, r.quantity_required, i.avg_cost, i.quantity AS stock_qty
         FROM recipes r
         JOIN inventory_items i ON i.id = r.inventory_item_id
         WHERE r.menu_item_id = ?`,
        [item.id],
      );
      const recipeCost = round2(recipe.reduce((s, r) => s + r.quantity_required * r.avg_cost, 0));
      const foodCostPct = item.price > 0 ? round2((recipeCost / item.price) * 100) : 0;
      const inStock = recipe.every((r) => r.stock_qty >= r.quantity_required);
      const modifiers = store.all(
        'SELECT * FROM menu_item_modifiers WHERE menu_item_id = ? ORDER BY is_size DESC, id ASC',
        [item.id],
      );
      return { ...item, recipeCost, foodCostPct, margin: round2(item.price - recipeCost), inStock, recipe, modifiers };
    });

    res.json({ categories, items: enriched });
  });

  app.post('/api/menu/categories', (req: Request, res: Response) => {
    const b = req.body || {};
    const nameAr = String(b.name_ar || '').trim();
    if (!nameAr) {
      res.status(400).json({ error: 'Category name is required / اسم القسم مطلوب' });
      return;
    }
    const nameEn = String(b.name_en || nameAr).trim();
    const kpId = b.kitchen_printer_id ? Number(b.kitchen_printer_id) : null;
    let printerName = String(b.printer_name || '').trim();
    if (kpId && !printerName) {
      const kp = store.get<{ device_name: string }>('SELECT device_name FROM kitchen_printers WHERE id = ?', [kpId]);
      if (kp) printerName = String(kp.device_name || '');
    }
    const r = store.run(
      'INSERT INTO menu_categories (name_ar, name_en, sort_order, color, printer_name, kitchen_printer_id) VALUES (?, ?, ?, ?, ?, ?)',
      [nameAr, nameEn, Number(b.sort_order ?? 10), String(b.color || '#b45309'), printerName, kpId],
    );
    res.status(201).json(store.get('SELECT * FROM menu_categories WHERE id = ?', [r.lastInsertRowid]));
  });

  app.patch('/api/menu/categories/:id', (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const cur = store.get<Record<string, unknown>>('SELECT * FROM menu_categories WHERE id = ?', [id]);
    if (!cur) {
      res.status(404).json({ error: 'Category not found / القسم غير موجود' });
      return;
    }
    const b = req.body || {};
    const nameAr = b.name_ar !== undefined ? String(b.name_ar).trim() : String(cur.name_ar);
    const nameEn = b.name_en !== undefined ? (String(b.name_en).trim() || nameAr) : String(cur.name_en);
    if (!nameAr) {
      res.status(400).json({ error: 'Category name is required / اسم القسم مطلوب' });
      return;
    }
    const kpId =
      b.kitchen_printer_id !== undefined
        ? b.kitchen_printer_id
          ? Number(b.kitchen_printer_id)
          : null
        : cur.kitchen_printer_id !== undefined && cur.kitchen_printer_id !== null
          ? Number(cur.kitchen_printer_id)
          : null;
    let printerName =
      b.printer_name !== undefined ? String(b.printer_name).trim() : String(cur.printer_name || '');
    if (b.kitchen_printer_id !== undefined && kpId) {
      const kp = store.get<{ device_name: string }>('SELECT device_name FROM kitchen_printers WHERE id = ?', [kpId]);
      if (kp) printerName = String(kp.device_name || '');
    }
    store.run(
      'UPDATE menu_categories SET name_ar = ?, name_en = ?, sort_order = ?, color = ?, printer_name = ?, kitchen_printer_id = ? WHERE id = ?',
      [
        nameAr,
        nameEn,
        b.sort_order !== undefined ? Number(b.sort_order) : Number(cur.sort_order),
        b.color !== undefined ? String(b.color) : String(cur.color),
        printerName,
        kpId,
        id,
      ],
    );
    res.json(store.get('SELECT * FROM menu_categories WHERE id = ?', [id]));
  });

  app.delete('/api/menu/categories/:id', (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const cur = store.get<Record<string, unknown>>('SELECT * FROM menu_categories WHERE id = ?', [id]);
    if (!cur) {
      res.status(404).json({ error: 'Category not found / القسم غير موجود' });
      return;
    }
    const cnt = Number(
      store.get<{ c: number }>('SELECT COUNT(*) as c FROM menu_items WHERE category_id = ?', [id])?.c ?? 0,
    );
    if (cnt > 0) {
      res.status(400).json({
        error: `لا يمكن حذف القسم لوجود ${cnt} منتج مرتبط به — انقل المنتجات لقسم آخر أو احذفها أولاً / Cannot delete category with ${cnt} product(s)`,
      });
      return;
    }
    store.run('DELETE FROM menu_categories WHERE id = ?', [id]);
    res.json({ ok: true, id });
  });

  app.post('/api/menu/items', (req: Request, res: Response) => {
    const b = req.body || {};
    if (!b.category_id || !b.name_ar || b.price === undefined) {
      res.status(400).json({ error: 'Missing required menu item fields / يرجى إدخال القسم واسم المنتج والسعر' });
      return;
    }
    const sku = String(b.sku || '').trim() || generateSeqNo(store, 'menu_items', 'sku', 'MN');
    const nameAr = String(b.name_ar).trim();
    const nameEn = String(b.name_en || nameAr).trim();
    const imageUrl = String(b.image_url || '').trim();
    const isAvailable = b.is_available !== undefined ? (b.is_available ? 1 : 0) : 1;
    const kpId = b.kitchen_printer_id ? Number(b.kitchen_printer_id) : null;
    const r = store.run(
      'INSERT INTO menu_items (category_id, sku, name_ar, name_en, price, image_url, is_available, kitchen_printer_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [Number(b.category_id), sku, nameAr, nameEn, round2(Number(b.price)), imageUrl, isAvailable, kpId],
    );
    res.status(201).json(store.get('SELECT * FROM menu_items WHERE id = ?', [r.lastInsertRowid]));
  });

  app.patch('/api/menu/items/:id', (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const cur = store.get<Record<string, unknown>>('SELECT * FROM menu_items WHERE id = ?', [id]);
    if (!cur) {
      res.status(404).json({ error: 'Menu item not found / المنتج غير موجود' });
      return;
    }
    const b = req.body || {};
    const kpId =
      b.kitchen_printer_id !== undefined
        ? b.kitchen_printer_id
          ? Number(b.kitchen_printer_id)
          : null
        : cur.kitchen_printer_id !== undefined && cur.kitchen_printer_id !== null
          ? Number(cur.kitchen_printer_id)
          : null;
    store.run(
      'UPDATE menu_items SET category_id = ?, sku = ?, name_ar = ?, name_en = ?, price = ?, image_url = ?, is_available = ?, kitchen_printer_id = ? WHERE id = ?',
      [
        b.category_id !== undefined ? Number(b.category_id) : Number(cur.category_id),
        b.sku !== undefined && String(b.sku).trim() ? String(b.sku).trim() : String(cur.sku),
        b.name_ar !== undefined ? String(b.name_ar).trim() : String(cur.name_ar),
        b.name_en !== undefined ? (String(b.name_en).trim() || String(b.name_ar || cur.name_ar)) : String(cur.name_en),
        b.price !== undefined ? round2(Number(b.price)) : Number(cur.price),
        b.image_url !== undefined ? String(b.image_url) : String(cur.image_url || ''),
        b.is_available !== undefined ? (b.is_available ? 1 : 0) : Number(cur.is_available),
        kpId,
        id,
      ],
    );
    res.json(store.get('SELECT * FROM menu_items WHERE id = ?', [id]));
  });

  app.delete('/api/menu/items/:id', (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const cur = store.get<Record<string, unknown>>('SELECT * FROM menu_items WHERE id = ?', [id]);
    if (!cur) {
      res.status(404).json({ error: 'Menu item not found / المنتج غير موجود' });
      return;
    }
    const usedCount = Number(
      store.get<{ c: number }>('SELECT COUNT(*) as c FROM order_items WHERE menu_item_id = ?', [id])?.c ?? 0,
    );
    if (usedCount > 0) {
      // Preserve invoice history integrity by archiving/disabling instead of breaking FK
      store.run('UPDATE menu_items SET is_available = 0 WHERE id = ?', [id]);
      res.json({ ok: true, id, archived: true, usedCount });
      return;
    }
    store.transaction(() => {
      store.run('DELETE FROM recipes WHERE menu_item_id = ?', [id]);
      store.run('DELETE FROM menu_items WHERE id = ?', [id]);
    });
    res.json({ ok: true, id, deleted: true });
  });

  // Excel Export / Template / Import for Menu Products
  app.get('/api/menu/export-excel', (_req: Request, res: Response) => {
    try {
      const rows = store.all<{
        sku: string;
        name_ar: string;
        name_en: string;
        category_ar: string;
        category_en: string;
        price: number;
        is_available: number;
        image_url: string;
      }>(
        `SELECT m.sku, m.name_ar, m.name_en,
                COALESCE(c.name_ar, 'عام') AS category_ar,
                COALESCE(c.name_en, 'General') AS category_en,
                m.price, m.is_available, COALESCE(m.image_url, '') AS image_url
         FROM menu_items m
         LEFT JOIN menu_categories c ON c.id = m.category_id
         ORDER BY c.sort_order ASC, m.id ASC`,
      );
      const sheetRows = rows.map((r) => ({
        'الكود (SKU)': r.sku,
        'اسم المنتج (عربي)': r.name_ar,
        'اسم المنتج (إنجليزي)': r.name_en,
        'القسم (عربي)': r.category_ar,
        'القسم (إنجليزي)': r.category_en,
        'السعر': Number(r.price),
        'متاح بالبيع': r.is_available !== 0 ? 'نعم' : 'لا',
        'رابط الصورة': r.image_url || '',
      }));
      const ws = XLSX.utils.json_to_sheet(
        sheetRows.length
          ? sheetRows
          : [
              {
                'الكود (SKU)': '',
                'اسم المنتج (عربي)': '',
                'اسم المنتج (إنجليزي)': '',
                'القسم (عربي)': '',
                'القسم (إنجليزي)': '',
                'السعر': '',
                'متاح بالبيع': 'نعم',
                'رابط الصورة': '',
              },
            ],
      );
      ws['!cols'] = [
        { wch: 14 },
        { wch: 28 },
        { wch: 24 },
        { wch: 18 },
        { wch: 18 },
        { wch: 12 },
        { wch: 12 },
        { wch: 30 },
      ];
      const wb = XLSX.utils.book_new();
      wb.Workbook = { Views: [{ RTL: true }] };
      XLSX.utils.book_append_sheet(wb, ws, 'المنتجات');
      const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
      const filename = `mahmoud-restaurant-products-${todayIso()}.xlsx`;
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(buf);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/menu/excel-template', (_req: Request, res: Response) => {
    try {
      const sample = [
        {
          'الكود (SKU)': 'MN-101',
          'اسم المنتج (عربي)': 'شاورما عربي دجاج',
          'اسم المنتج (إنجليزي)': 'Arabic Chicken Shawarma',
          'القسم (عربي)': 'الشاورما والسندويتشات',
          'القسم (إنجليزي)': 'Shawarma & Sandwiches',
          'السعر': 28,
          'متاح بالبيع': 'نعم',
          'رابط الصورة': '',
        },
        {
          'الكود (SKU)': 'MN-102',
          'اسم المنتج (عربي)': 'عصير برتقال طازج',
          'اسم المنتج (إنجليزي)': 'Fresh Orange Juice',
          'القسم (عربي)': 'المشروبات والعصائر',
          'القسم (إنجليزي)': 'Drinks & Juices',
          'السعر': 15,
          'متاح بالبيع': 'نعم',
          'رابط الصورة': '',
        },
      ];
      const ws = XLSX.utils.json_to_sheet(sample);
      ws['!cols'] = [
        { wch: 14 },
        { wch: 28 },
        { wch: 24 },
        { wch: 22 },
        { wch: 22 },
        { wch: 12 },
        { wch: 12 },
        { wch: 26 },
      ];
      const wb = XLSX.utils.book_new();
      wb.Workbook = { Views: [{ RTL: true }] };
      XLSX.utils.book_append_sheet(wb, ws, 'نموذج المنتجات');
      const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename="products-import-template.xlsx"');
      res.send(buf);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/menu/import-excel', (req: Request, res: Response) => {
    try {
      const b = req.body || {};
      let rawRows: Array<Record<string, unknown>> = [];

      if (Array.isArray(b.rows)) {
        rawRows = b.rows;
      } else if (typeof b.file_base64 === 'string' && b.file_base64.trim()) {
        const cleanB64 = b.file_base64.includes(',') ? b.file_base64.split(',').pop() || '' : b.file_base64;
        const buf = Buffer.from(cleanB64, 'base64');
        const wb = XLSX.read(buf, { type: 'buffer' });
        const firstSheet = wb.SheetNames[0];
        if (!firstSheet) {
          res.status(400).json({ error: 'ملف إكسل فارغ / Excel workbook has no sheets' });
          return;
        }
        rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[firstSheet], { defval: '' });
      } else {
        res.status(400).json({ error: 'يرجى اختيار ملف إكسل للاستيراد / Excel file is required' });
        return;
      }

      if (!rawRows.length) {
        res.status(400).json({ error: 'لا توجد صفوف منتجات في الملف / No product rows found in Excel file' });
        return;
      }

      const pickField = (row: Record<string, unknown>, aliases: string[]): string => {
        const entries = Object.entries(row);
        for (const alias of aliases) {
          const target = alias.trim().toLowerCase();
          for (const [k, v] of entries) {
            if (k.trim().toLowerCase() === target && v !== undefined && v !== null && String(v).trim() !== '') {
              return String(v).trim();
            }
          }
        }
        return '';
      };

      const parseAvailable = (val: string): number => {
        if (!val) return 1;
        const low = val.trim().toLowerCase();
        if (['0', 'false', 'no', 'لا', 'مخفي', 'غير متاح', 'hidden', 'inactive'].includes(low)) return 0;
        return 1;
      };

      const CAT_COLORS = ['#b45309', '#dc2626', '#15803d', '#1d4ed8', '#7c3aed', '#0f766e', '#c2410c', '#44403c'];

      let imported = 0;
      let updated = 0;
      let createdCategories = 0;
      let skipped = 0;
      const errors: string[] = [];

      store.transaction(() => {
        const findOrCreateCategory = (catArRaw: string, catEnRaw: string): number => {
          const catAr = catArRaw || catEnRaw || 'عام';
          const catEn = catEnRaw || catAr;
          const existing = store.get<{ id: number }>(
            'SELECT id FROM menu_categories WHERE LOWER(TRIM(name_ar)) = LOWER(?) OR LOWER(TRIM(name_en)) = LOWER(?) LIMIT 1',
            [catAr, catEn],
          );
          if (existing) return Number(existing.id);
          const count = Number(store.get<{ c: number }>('SELECT COUNT(*) AS c FROM menu_categories')?.c || 0);
          const color = CAT_COLORS[count % CAT_COLORS.length];
          const r = store.run(
            'INSERT INTO menu_categories (name_ar, name_en, sort_order, color) VALUES (?, ?, ?, ?)',
            [catAr, catEn, (count + 1) * 10, color],
          );
          createdCategories++;
          return Number(r.lastInsertRowid);
        };

        rawRows.forEach((row, idx) => {
          const rowNum = idx + 2;
          const nameAr = pickField(row, [
            'اسم المنتج (عربي)',
            'اسم المنتج',
            'الاسم بالعربي',
            'الاسم',
            'المنتج',
            'الصنف',
            'name_ar',
            'name',
            'product',
            'product_name',
            'item',
          ]);
          const nameEn =
            pickField(row, ['اسم المنتج (إنجليزي)', 'الاسم بالإنجليزي', 'name_en', 'english_name']) || nameAr;
          const priceStr = pickField(row, ['السعر', 'سعر البيع', 'سعر', 'price', 'unit_price', 'selling_price']);
          const catAr = pickField(row, ['القسم (عربي)', 'القسم', 'التصنيف', 'category', 'category_ar', 'category_name', 'department']);
          const catEn = pickField(row, ['القسم (إنجليزي)', 'category_en']);
          const skuInput = pickField(row, ['الكود (sku)', 'الكود', 'الباركود', 'كود', 'sku', 'code', 'barcode']);
          const availStr = pickField(row, ['متاح بالبيع', 'متاح', 'الحالة', 'is_available', 'available', 'active']);
          const imageUrl = pickField(row, ['رابط الصورة', 'الصورة', 'image_url', 'image', 'photo']);

          if (!nameAr && !priceStr) {
            skipped++;
            return;
          }
          if (!nameAr) {
            skipped++;
            errors.push(`صف ${rowNum}: اسم المنتج فارغ`);
            return;
          }
          const price = Number(priceStr.replace(/[^\d.-]/g, ''));
          if (!Number.isFinite(price) || price < 0) {
            skipped++;
            errors.push(`صف ${rowNum} (${nameAr}): السعر غير صالح "${priceStr}"`);
            return;
          }

          const categoryId = findOrCreateCategory(catAr, catEn);
          const isAvailable = parseAvailable(availStr);

          // Upsert by SKU first, otherwise by exact Arabic name inside same category
          let existingItem: { id: number; image_url: string; sku: string } | undefined;
          if (skuInput) {
            existingItem = store.get<{ id: number; image_url: string; sku: string }>(
              'SELECT id, COALESCE(image_url, \'\') AS image_url, sku FROM menu_items WHERE LOWER(TRIM(sku)) = LOWER(?) LIMIT 1',
              [skuInput],
            );
          }
          if (!existingItem) {
            existingItem = store.get<{ id: number; image_url: string; sku: string }>(
              'SELECT id, COALESCE(image_url, \'\') AS image_url, sku FROM menu_items WHERE category_id = ? AND LOWER(TRIM(name_ar)) = LOWER(?) LIMIT 1',
              [categoryId, nameAr],
            );
          }

          if (existingItem) {
            store.run(
              'UPDATE menu_items SET category_id = ?, name_ar = ?, name_en = ?, price = ?, image_url = ?, is_available = ? WHERE id = ?',
              [
                categoryId,
                nameAr,
                nameEn,
                round2(price),
                imageUrl || existingItem.image_url || '',
                isAvailable,
                existingItem.id,
              ],
            );
            updated++;
          } else {
            const sku = skuInput || generateSeqNo(store, 'menu_items', 'sku', 'MN');
            store.run(
              'INSERT INTO menu_items (category_id, sku, name_ar, name_en, price, image_url, is_available) VALUES (?, ?, ?, ?, ?, ?, ?)',
              [categoryId, sku, nameAr, nameEn, round2(price), imageUrl, isAvailable],
            );
            imported++;
          }
        });
      });

      res.json({
        ok: true,
        imported,
        updated,
        created_categories: createdCategories,
        skipped,
        total_rows: rawRows.length,
        errors: errors.slice(0, 20),
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/tables', (_req, res) => {
    const tables = store.all(
      `SELECT t.*,
              o.order_no AS active_order_no,
              o.total_amount AS active_order_total,
              o.created_at AS active_order_since
       FROM dining_tables t
       LEFT JOIN orders o ON o.id = t.active_order_id AND o.status = 'open'
       ORDER BY t.id ASC`,
    );
    res.json(tables);
  });

  app.post('/api/tables', (req: Request, res: Response) => {
    const b = req.body || {};
    const nameAr = String(b.name_ar || '').trim();
    if (!nameAr) {
      res.status(400).json({ error: 'Table name is required / اسم الطاولة مطلوب' });
      return;
    }
    const count = Number(store.get<{ cnt: number }>('SELECT COUNT(*) as cnt FROM dining_tables')?.cnt ?? 0);
    const code = String(b.code || '').trim() || `T-${String(count + 1).padStart(2, '0')}`;
    const dup = store.get('SELECT id FROM dining_tables WHERE code = ?', [code]);
    if (dup) {
      res.status(400).json({ error: `كود الطاولة (${code}) مستخدم بالفعل / Table code already exists` });
      return;
    }
    const nameEn = String(b.name_en || nameAr).trim();
    const seats = Math.max(1, Number(b.seats || 4));
    const r = store.run(
      `INSERT INTO dining_tables (code, name_ar, name_en, seats, status) VALUES (?, ?, ?, ?, 'available')`,
      [code, nameAr, nameEn, seats],
    );
    res.status(201).json(store.get('SELECT * FROM dining_tables WHERE id = ?', [r.lastInsertRowid]));
  });

  app.patch('/api/tables/:id', (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const cur = store.get<Record<string, unknown>>('SELECT * FROM dining_tables WHERE id = ?', [id]);
    if (!cur) {
      res.status(404).json({ error: 'Table not found' });
      return;
    }
    const b = req.body || {};
    store.run(
      'UPDATE dining_tables SET code = ?, name_ar = ?, name_en = ?, status = ?, seats = ? WHERE id = ?',
      [
        b.code !== undefined && String(b.code).trim() ? String(b.code).trim() : cur.code,
        b.name_ar !== undefined && String(b.name_ar).trim() ? String(b.name_ar).trim() : cur.name_ar,
        b.name_en !== undefined && String(b.name_en).trim() ? String(b.name_en).trim() : cur.name_en,
        b.status ?? cur.status,
        b.seats !== undefined ? Math.max(1, Number(b.seats)) : cur.seats,
        id,
      ],
    );
    res.json(store.get('SELECT * FROM dining_tables WHERE id = ?', [id]));
  });

  app.delete('/api/tables/:id', (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const cur = store.get<Record<string, unknown>>('SELECT * FROM dining_tables WHERE id = ?', [id]);
    if (!cur) {
      res.status(404).json({ error: 'Table not found' });
      return;
    }
    if (cur.status === 'occupied' || cur.active_order_id) {
      res.status(400).json({
        error: 'لا يمكن حذف طاولة مشغولة بطلب مفتوح — حصّل الطاولة أولاً / Cannot delete an occupied table',
      });
      return;
    }
    store.transaction(() => {
      store.run('UPDATE orders SET table_id = NULL WHERE table_id = ?', [id]);
      store.run('DELETE FROM dining_tables WHERE id = ?', [id]);
    });
    res.json({ ok: true, id });
  });

  // ============================================================
  // LIVE KITCHEN DISPLAY SYSTEM (KDS)
  // ============================================================
  app.get('/api/kds/orders', (req: Request, res: Response) => {
    const includeServed = req.query.include_served === '1';
    const today = todayIso();
    const statusFilter = includeServed
      ? "COALESCE(o.kitchen_status, 'pending') IN ('pending', 'preparing', 'ready', 'served')"
      : "COALESCE(o.kitchen_status, 'pending') IN ('pending', 'preparing', 'ready')";

    const orders = store.all<Record<string, unknown>>(
      `SELECT o.*,
              t.code AS table_code, t.name_ar AS table_name_ar, t.name_en AS table_name_en,
              d.name_ar AS driver_ref_name_ar, d.name_en AS driver_ref_name_en
       FROM orders o
       LEFT JOIN dining_tables t ON t.id = o.table_id
       LEFT JOIN drivers d ON d.id = o.driver_id
       WHERE o.status IN ('open', 'paid')
         AND (o.status = 'open' OR date(o.created_at) = ?)
         AND ${statusFilter}
       ORDER BY
         CASE COALESCE(o.kitchen_status, 'pending')
           WHEN 'pending' THEN 1
           WHEN 'preparing' THEN 2
           WHEN 'ready' THEN 3
           ELSE 4
         END ASC,
         o.id ASC
       LIMIT 100`,
      [today],
    );

    const fetchEnrichedOrderItems = (orderId: number) =>
      attachComboComponents(
        store,
        store.all(
          `${ORDER_ITEM_STATION_SELECT} WHERE oi.order_id = ? ORDER BY oi.id ASC`,
          [orderId],
        ),
      );

    const enriched = orders.map((o) => {
      const items = fetchEnrichedOrderItems(Number(o.id));
      return { ...o, kitchen_status: o.kitchen_status || 'pending', items };
    });

    res.json(enriched);
  });

  // Bulk update category -> kitchen printer routing table from Settings
  app.put('/api/menu/categories/printers', (req: Request, res: Response) => {
    try {
      const mappings: Array<{ id: number; printer_name: string }> = Array.isArray(req.body?.mappings)
        ? req.body.mappings
        : [];
      store.transaction(() => {
        for (const m of mappings) {
          if (!m.id) continue;
          store.run('UPDATE menu_categories SET printer_name = ? WHERE id = ?', [
            String(m.printer_name || '').trim(),
            Number(m.id),
          ]);
        }
      });
      res.json(store.all('SELECT * FROM menu_categories ORDER BY sort_order ASC, id ASC'));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/orders/:id/kitchen-status', (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const nextStatus = String(req.body?.kitchen_status || '');
    if (!['pending', 'preparing', 'ready', 'served'].includes(nextStatus)) {
      res.status(400).json({ error: 'Invalid kitchen_status' });
      return;
    }
    const cur = store.get('SELECT id FROM orders WHERE id = ?', [id]);
    if (!cur) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    store.run('UPDATE orders SET kitchen_status = ? WHERE id = ?', [nextStatus, id]);
    const updated = store.get<Record<string, unknown>>('SELECT * FROM orders WHERE id = ?', [id]);
    const items = attachComboComponents(
      store,
      store.all(`${ORDER_ITEM_STATION_SELECT} WHERE oi.order_id = ? ORDER BY oi.id ASC`, [id]),
    );
    res.json({ ...updated, items });
  });

  app.get('/api/orders', (req: Request, res: Response) => {
    const status = req.query.status ? String(req.query.status) : null;
    const orderType = req.query.order_type ? String(req.query.order_type) : null;
    const search = req.query.search ? String(req.query.search).trim() : null;
    const from = req.query.from ? String(req.query.from).slice(0, 10) : null;
    const to = req.query.to ? String(req.query.to).slice(0, 10) : null;
    const limit = Math.min(Number(req.query.limit || 150), 500);

    const clauses: string[] = [];
    const params: (string | number)[] = [];
    if (status && status !== 'all') {
      clauses.push('o.status = ?');
      params.push(status);
    }
    if (orderType && orderType !== 'all') {
      clauses.push('o.order_type = ?');
      params.push(orderType);
    }
    if (from) {
      clauses.push('date(o.created_at) >= ?');
      params.push(from);
    }
    if (to) {
      clauses.push('date(o.created_at) <= ?');
      params.push(to);
    }
    if (search) {
      clauses.push('(o.order_no LIKE ? OR o.customer_name LIKE ? OR o.customer_phone LIKE ? OR o.driver_name LIKE ?)');
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    params.push(limit);

    const orders = store.all(
      `SELECT o.*,
              t.code AS table_code, t.name_ar AS table_name_ar, t.name_en AS table_name_en,
              u.name_ar AS cashier_name_ar, u.name_en AS cashier_name_en,
              d.name_ar AS driver_ref_name_ar, d.name_en AS driver_ref_name_en, d.phone AS driver_phone
       FROM orders o
       LEFT JOIN dining_tables t ON t.id = o.table_id
       LEFT JOIN users u ON u.id = o.cashier_id
       LEFT JOIN drivers d ON d.id = o.driver_id
       ${where}
       ORDER BY o.id DESC
       LIMIT ?`,
      params,
    );
    res.json(orders);
  });

  app.get('/api/orders/:id', async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const order = store.get<Record<string, unknown>>(
      `SELECT o.*,
              t.code AS table_code, t.name_ar AS table_name_ar, t.name_en AS table_name_en,
              u.name_ar AS cashier_name_ar, u.name_en AS cashier_name_en,
              d.name_ar AS driver_ref_name_ar, d.name_en AS driver_ref_name_en, d.phone AS driver_phone
       FROM orders o
       LEFT JOIN dining_tables t ON t.id = o.table_id
       LEFT JOIN users u ON u.id = o.cashier_id
       LEFT JOIN drivers d ON d.id = o.driver_id
       WHERE o.id = ?`,
      [id],
    );
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    const items = attachComboComponents(
      store,
      store.all(`${ORDER_ITEM_STATION_SELECT} WHERE oi.order_id = ? ORDER BY oi.id ASC`, [id]),
    );
    let qrSvg = '';
    if (order.zatca_qr_tlv) {
      qrSvg = await generateQrSvg(String(order.zatca_qr_tlv));
    }
    res.json({ ...order, items, qr_svg: qrSvg });
  });

  /**
   * Create POS Order (either 'open' for dining table OR 'paid' immediate checkout).
   */
  app.post('/api/orders', async (req: Request, res: Response) => {
    try {
      const b = req.body || {};
      const itemsInput: Array<{ menu_item_id: number; quantity: number; notes?: string }> = b.items || [];
      if (!itemsInput.length) {
        res.status(400).json({ error: 'Order must contain at least one item' });
        return;
      }

      const settings = getSettings(store);
      const orderType: 'dine_in' | 'takeaway' | 'delivery' = b.order_type || 'dine_in';
      const settleNow = b.settle_now !== false;
      const tableId = b.table_id ? Number(b.table_id) : null;
      const cashierId = resolveUserId(store, b.cashier_id);
      const openShift = getOpenShift(store);
      if (!openShift) {
        res.status(400).json({ error: NO_SHIFT_ERROR, code: 'NO_OPEN_SHIFT' });
        return;
      }
      const shiftId = openShift ? Number(openShift.id) : null;

      // Resolve assigned delivery driver if provided
      let driverId: number | null = b.driver_id ? Number(b.driver_id) : null;
      let driverName = String(b.driver_name || '').trim();
      if (driverId) {
        const drv = store.get<{ id: number; name_ar: string }>('SELECT id, name_ar FROM drivers WHERE id = ?', [driverId]);
        if (drv) {
          driverName = driverName || drv.name_ar;
        } else {
          driverId = null;
        }
      }

      const createdOrderId = store.transaction(() => {
        // Compute item totals
        const resolvedItems: Array<{
          menu_item_id: number;
          name_ar: string;
          name_en: string;
          quantity: number;
          unit_price: number;
          unit_cost: number;
          line_total: number;
          notes: string;
        }> = [];

        let rawItemsSum = 0;
        for (const it of itemsInput as Array<{ menu_item_id: number; quantity: number; notes?: string; unit_price?: number; price_delta?: number }>) {
          const mi = store.get<{ id: number; name_ar: string; name_en: string; price: number }>(
            'SELECT id, name_ar, name_en, price FROM menu_items WHERE id = ?',
            [Number(it.menu_item_id)],
          );
          if (!mi) throw new Error(`Menu item ${it.menu_item_id} not found`);
          const qty = Number(it.quantity || 1);
          const unitPrice =
            it.unit_price !== undefined && Number.isFinite(Number(it.unit_price)) && Number(it.unit_price) >= 0
              ? round2(Number(it.unit_price))
              : round2(mi.price + Number(it.price_delta || 0));
          const unitCost = getMenuItemRecipeCost(store, mi.id);
          const lineTotal = round2(unitPrice * qty);
          rawItemsSum = round2(rawItemsSum + lineTotal);
          resolvedItems.push({
            menu_item_id: mi.id,
            name_ar: mi.name_ar,
            name_en: mi.name_en,
            quantity: qty,
            unit_price: unitPrice,
            unit_cost: unitCost,
            line_total: lineTotal,
            notes: String(it.notes || '').trim(),
          });
        }

        const taxEnabled = settings.tax_enabled !== 0;
        const taxRate = taxEnabled ? Number(settings.tax_rate || 0) : 0;
        const discountInput = round2(Number(b.discount_amount || 0));
        const discountPct = Number(b.discount_percent || 0);
        const discountGross = discountPct > 0 ? round2((rawItemsSum * discountPct) / 100) : discountInput;
        const deliveryFeeInput = round2(Math.max(0, Number(b.delivery_fee || 0)));

        let subtotalNet = 0;
        let discountNet = 0;
        let deliveryFeeNet = 0;
        let taxAmount = 0;
        let totalAmount = 0;

        if (!taxEnabled || taxRate <= 0) {
          subtotalNet = rawItemsSum;
          discountNet = Math.min(subtotalNet, discountGross);
          deliveryFeeNet = deliveryFeeInput;
          taxAmount = 0;
          totalAmount = round2(subtotalNet - discountNet + deliveryFeeNet);
        } else if (settings.tax_inclusive) {
          // Prices (and delivery fee) include tax
          const afterDiscountInc = Math.max(0, round2(rawItemsSum - discountGross));
          totalAmount = round2(afterDiscountInc + deliveryFeeInput);
          subtotalNet = round2(rawItemsSum / (1 + taxRate / 100));
          const netItemsAfterDiscount = round2(afterDiscountInc / (1 + taxRate / 100));
          discountNet = round2(Math.max(0, subtotalNet - netItemsAfterDiscount));
          deliveryFeeNet = round2(deliveryFeeInput / (1 + taxRate / 100));
          taxAmount = round2(totalAmount - netItemsAfterDiscount - deliveryFeeNet);
        } else {
          // Prices exclude tax
          subtotalNet = rawItemsSum;
          discountNet = Math.min(subtotalNet, discountGross);
          deliveryFeeNet = deliveryFeeInput;
          const taxableBase = round2(subtotalNet - discountNet + deliveryFeeNet);
          taxAmount = round2((taxableBase * taxRate) / 100);
          totalAmount = round2(taxableBase + taxAmount);
        }

        const now = nowIso();
        const orderNo = generateSeqNo(store, 'orders', 'order_no', 'INV');
        const reqMethod = String(b.payment_method || (orderType === 'delivery' ? 'delivery' : 'cash'));
        const isCreditSale = reqMethod === 'credit' ? 1 : 0;
        const isWalletPay = reqMethod === 'wallet';
        const isGiftCardPay = reqMethod === 'gift_card';
        const giftCardCode = String(b.gift_card_code || '').trim().toUpperCase();
        const happyHourName = String(b.happy_hour_name || '').trim();
        // Keep payment_method inside ('cash','card','delivery','split') for 100% compatibility with upgraded SQLite DBs
        const paymentMethod: 'cash' | 'card' | 'delivery' | 'split' =
          isCreditSale || isWalletPay || isGiftCardPay
            ? 'split'
            : (reqMethod as 'cash' | 'card' | 'delivery' | 'split');

        let cashPaid = 0;
        let cardPaid = 0;
        let deliveryPaid = 0;
        let creditPaid = 0;
        let walletPaid = 0;
        let giftCardPaid = 0;
        let changeGiven = 0;

        if (settleNow) {
          if (isCreditSale) {
            creditPaid = totalAmount;
          } else if (isWalletPay) {
            walletPaid = totalAmount;
          } else if (isGiftCardPay) {
            if (!giftCardCode) {
              throw new Error('يرجى إدخال كود بطاقة الهدية / Gift card code required');
            }
            const gc = store.get<{ id: number; remaining_amount: number; is_active: number; expires_at: string }>(
              'SELECT id, remaining_amount, is_active, expires_at FROM gift_cards WHERE UPPER(code) = ?',
              [giftCardCode],
            );
            if (!gc || !gc.is_active || Number(gc.remaining_amount) <= 0) {
              throw new Error('بطاقة الهدية غير صالحة أو رصيدها صفر / Invalid or empty gift card');
            }
            if (gc.expires_at && gc.expires_at < todayIso()) {
              throw new Error('بطاقة الهدية منتهية الصلاحية / Gift card expired');
            }
            giftCardPaid = round2(Math.min(totalAmount, Number(gc.remaining_amount)));
            const remainder = round2(totalAmount - giftCardPaid);
            if (remainder > 0) {
              // Remainder paid in cash automatically (hybrid gift card + cash!)
              cashPaid = remainder;
            }
            store.run(
              'UPDATE gift_cards SET remaining_amount = MAX(0, ROUND(remaining_amount - ?, 2)) WHERE id = ?',
              [giftCardPaid, gc.id],
            );
          } else if (paymentMethod === 'cash') {
            const tendered = Number(b.cash_tendered ?? totalAmount);
            cashPaid = totalAmount;
            changeGiven = round2(Math.max(0, tendered - totalAmount));
          } else if (paymentMethod === 'card') {
            cardPaid = totalAmount;
          } else if (paymentMethod === 'delivery') {
            deliveryPaid = totalAmount;
          } else if (paymentMethod === 'split') {
            cashPaid = round2(Number(b.cash_paid || 0));
            cardPaid = round2(Number(b.card_paid || 0));
            deliveryPaid = round2(Number(b.delivery_paid || 0));
            const sumPaid = round2(cashPaid + cardPaid + deliveryPaid);
            if (Math.abs(sumPaid - totalAmount) > 0.05) {
              cardPaid = round2(Math.max(0, totalAmount - cashPaid - deliveryPaid));
            }
          }
        }

        const zatcaQr =
          settleNow && taxEnabled && settings.enable_zatca_qr
            ? generateZatcaTlvBase64({
                sellerName: settings.restaurant_name_ar,
                vatNumber: settings.vat_number,
                timestamp: now,
                invoiceTotal: totalAmount,
                vatTotal: taxAmount,
              })
            : '';

        const custName = String(b.customer_name || '').trim();
        const custPhone = String(b.customer_phone || '').trim();
        const custAddr = String(b.customer_address || '').trim();
        const isB2bInvoice = b.is_b2b_invoice ? 1 : 0;
        const buyerCompanyName = String(b.buyer_company_name || '').trim();
        const buyerVatNumber = String(b.buyer_vat_number || '').trim();
        const buyerCrNumber = String(b.buyer_cr_number || '').trim();
        const buyerAddress = String(b.buyer_address || '').trim();
        const couponCode = String(b.coupon_code || '').trim().toUpperCase();
        const loyaltyRedeemed = Math.max(0, Math.floor(Number(b.loyalty_points_redeemed || 0)));

        // Resolve customer_id (explicit or by phone)
        let customerId: number | null = b.customer_id ? Number(b.customer_id) : null;
        if (!customerId && custPhone) {
          upsertCustomerFromOrder(store, {
            name: custName || buyerCompanyName || custPhone,
            phone: custPhone,
            address: custAddr || buyerAddress,
            amountDelta: settleNow ? totalAmount : 0,
            countDelta: settleNow ? 1 : 0,
            orderTime: now,
          });
          const foundCust = store.get<{ id: number }>('SELECT id FROM customers WHERE phone = ?', [custPhone]);
          if (foundCust) customerId = Number(foundCust.id);
        } else if (customerId && settleNow) {
          store.run(
            `UPDATE customers SET orders_count = orders_count + 1, total_spent = ROUND(total_spent + ?, 2), last_order_at = ? WHERE id = ?`,
            [totalAmount, now, customerId],
          );
        }

        if (isCreditSale && settleNow && !customerId) {
          throw new Error('يرجى اختيار عميل أو إدخال رقم جواله للبيع الآجل / Customer is required for Credit Sales');
        }
        if (isWalletPay && settleNow) {
          if (!customerId) {
            throw new Error('يرجى اختيار العميل أو إدخال رقم جواله للدفع من المحفظة / Customer required for Wallet payment');
          }
          const cw = store.get<{ wallet_balance: number }>('SELECT wallet_balance FROM customers WHERE id = ?', [customerId]);
          const avail = round2(Number(cw?.wallet_balance || 0));
          if (avail < totalAmount) {
            throw new Error(`رصيد محفظة العميل غير كافٍ (${avail}) / Insufficient wallet balance (${avail})`);
          }
          const nextBal = round2(avail - totalAmount);
          store.run('UPDATE customers SET wallet_balance = ? WHERE id = ?', [nextBal, customerId]);
        }

        // Loyalty points earn & redeem
        const loyaltyEnabled = Number(settings.loyalty_enabled ?? 1) === 1;
        const ptsPerUnit = Number(settings.loyalty_points_per_currency ?? 0.1);
        const loyaltyEarned =
          settleNow && loyaltyEnabled && customerId ? Math.max(0, Math.floor(totalAmount * ptsPerUnit)) : 0;

        if (settleNow && customerId) {
          if (isCreditSale && creditPaid > 0) {
            store.run('UPDATE customers SET credit_balance = ROUND(credit_balance + ?, 2) WHERE id = ?', [
              creditPaid,
              customerId,
            ]);
          }
          if (loyaltyEarned > 0 || loyaltyRedeemed > 0) {
            store.run(
              'UPDATE customers SET loyalty_points = MAX(0, loyalty_points + ? - ?) WHERE id = ?',
              [loyaltyEarned, loyaltyRedeemed, customerId],
            );
          }
          if (isB2bInvoice && buyerCompanyName) {
            store.run(
              `UPDATE customers
               SET company_name = COALESCE(NULLIF(?, ''), company_name),
                   vat_number = COALESCE(NULLIF(?, ''), vat_number),
                   cr_number = COALESCE(NULLIF(?, ''), cr_number)
               WHERE id = ?`,
              [buyerCompanyName, buyerVatNumber, buyerCrNumber, customerId],
            );
          }
        }

        if (couponCode) {
          store.run('UPDATE coupons SET usage_count = usage_count + 1 WHERE UPPER(code) = ?', [couponCode]);
        }

        const branchId = Math.max(1, Number(b.branch_id || settings.active_branch_id || 1));
        const deliveryProviderStr = String(b.delivery_provider || '').trim();
        let deliveryPlatformId: number | null = b.delivery_platform_id ? Number(b.delivery_platform_id) : null;
        if (!deliveryPlatformId && orderType === 'delivery' && deliveryProviderStr) {
          const dp = store.get<{ id: number }>(
            'SELECT id FROM delivery_platforms WHERE name_en = ? OR name_ar = ? LIMIT 1',
            [deliveryProviderStr, deliveryProviderStr],
          );
          if (dp) deliveryPlatformId = Number(dp.id);
        }

        let totalCogs = 0;
        const ordRes = store.run(
          `INSERT INTO orders (
            order_no, order_type, table_id, shift_id, cashier_id, customer_id, branch_id,
            customer_name, customer_phone, customer_address,
            delivery_provider, delivery_platform_id, driver_id, driver_name,
            status, kitchen_status, subtotal, discount_amount, delivery_fee, tax_rate, tax_amount, total_amount, cogs_amount,
            payment_method, cash_paid, card_paid, delivery_paid, credit_paid, is_credit_sale,
            wallet_paid, gift_card_paid, gift_card_code, happy_hour_name,
            coupon_code, loyalty_points_earned, loyalty_points_redeemed,
            is_b2b_invoice, buyer_company_name, buyer_vat_number, buyer_cr_number, buyer_address,
            change_given, zatca_qr_tlv, notes, created_at, paid_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            orderNo,
            orderType,
            tableId,
            shiftId,
            cashierId,
            customerId,
            branchId,
            custName,
            custPhone,
            custAddr,
            deliveryProviderStr,
            deliveryPlatformId,
            driverId,
            driverName,
            settleNow ? 'paid' : 'open',
            subtotalNet,
            discountNet,
            deliveryFeeNet,
            taxRate,
            taxAmount,
            totalAmount,
            paymentMethod,
            cashPaid,
            cardPaid,
            deliveryPaid,
            creditPaid,
            isCreditSale,
            walletPaid,
            giftCardPaid,
            giftCardCode,
            happyHourName,
            couponCode,
            loyaltyEarned,
            loyaltyRedeemed,
            isB2bInvoice,
            buyerCompanyName,
            buyerVatNumber,
            buyerCrNumber,
            buyerAddress,
            changeGiven,
            zatcaQr,
            b.notes || '',
            now,
            settleNow ? now : null,
          ],
        );

        const orderId = ordRes.lastInsertRowid;

        if (isWalletPay && settleNow && customerId && walletPaid > 0) {
          const cwAfter = store.get<{ wallet_balance: number }>('SELECT wallet_balance FROM customers WHERE id = ?', [customerId]);
          store.run(
            `INSERT INTO wallet_transactions (customer_id, type, amount, balance_after, payment_method, order_id, notes)
             VALUES (?, 'spend', ?, ?, 'wallet', ?, ?)`,
            [customerId, walletPaid, Number(cwAfter?.wallet_balance || 0), orderId, `سداد فاتورة ${orderNo}`],
          );
        }

        for (const item of resolvedItems) {
          store.run(
            `INSERT INTO order_items (order_id, menu_item_id, item_name_ar, item_name_en, quantity, unit_price, unit_cost, line_total, notes)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              orderId,
              item.menu_item_id,
              item.name_ar,
              item.name_en,
              item.quantity,
              item.unit_price,
              item.unit_cost,
              item.line_total,
              item.notes,
            ],
          );

          if (settleNow) {
            // Deduct recipe ingredients and accumulate real COGS (direct recipe + Combo components!)
            const recs = store.all<{ inventory_item_id: number; quantity_required: number; avg_cost: number }>(
              `SELECT r.inventory_item_id, r.quantity_required, i.avg_cost
               FROM recipes r JOIN inventory_items i ON i.id = r.inventory_item_id
               WHERE r.menu_item_id = ?`,
              [item.menu_item_id],
            );
            for (const rc of recs) {
              const qtyUsed = round2(rc.quantity_required * item.quantity);
              const costUsed = round2(qtyUsed * rc.avg_cost);
              totalCogs = round2(totalCogs + costUsed);
              store.run(
                `UPDATE inventory_items SET quantity = MAX(0, ROUND(quantity - ?, 4)), updated_at = datetime('now') WHERE id = ?`,
                [qtyUsed, rc.inventory_item_id],
              );
              store.run(
                `INSERT INTO stock_movements (inventory_item_id, movement_type, quantity_delta, unit_cost, total_cost, reference_type, reference_id, notes)
                 VALUES (?, 'sale', ?, ?, ?, 'order', ?, ?)`,
                [rc.inventory_item_id, -qtyUsed, rc.avg_cost, costUsed, String(orderId), `بيع فاتورة ${orderNo}`],
              );
            }
            totalCogs = round2(totalCogs + deductComboRecipes(store, item.menu_item_id, item.quantity, orderId, orderNo));
          }
        }

        if (settleNow) {
          store.run('UPDATE orders SET cogs_amount = ? WHERE id = ?', [totalCogs, orderId]);

          // Post balanced double-entry journal entry
          const revAcct = orderType === 'dine_in' ? '4101' : orderType === 'takeaway' ? '4102' : '4103';
          const lines: Array<{ account_code: string; debit: number; credit: number; memo: string }> = [];
          if (cashPaid > 0) lines.push({ account_code: '1101', debit: cashPaid, credit: 0, memo: `تحصيل نقدي ${orderNo}` });
          if (cardPaid > 0) lines.push({ account_code: '1102', debit: cardPaid, credit: 0, memo: `تحصيل بطاقة ${orderNo}` });
          if (deliveryPaid > 0) lines.push({ account_code: '1103', debit: deliveryPaid, credit: 0, memo: `ذمة توصيل ${orderNo}` });
          if (creditPaid > 0) lines.push({ account_code: '1105', debit: creditPaid, credit: 0, memo: `مبيعات آجلة ${orderNo}` });
          if (walletPaid > 0) lines.push({ account_code: '2105', debit: walletPaid, credit: 0, memo: `سداد من محفظة العميل ${orderNo}` });
          if (giftCardPaid > 0) lines.push({ account_code: '2105', debit: giftCardPaid, credit: 0, memo: `استخدام بطاقة هدية ${giftCardCode} (${orderNo})` });
          if (discountNet > 0) lines.push({ account_code: '4190', debit: discountNet, credit: 0, memo: `خصم مبيعات ${orderNo}` });
          if (subtotalNet > 0) lines.push({ account_code: revAcct, debit: 0, credit: subtotalNet, memo: `إيراد مبيعات ${orderNo}` });
          if (deliveryFeeNet > 0) lines.push({ account_code: '4104', debit: 0, credit: deliveryFeeNet, memo: `رسوم توصيل ${orderNo}` });
          if (taxAmount > 0) lines.push({ account_code: '2102', debit: 0, credit: taxAmount, memo: `ضريبة مخرجات ${taxRate}%` });
          if (totalCogs > 0) {
            lines.push({ account_code: '5101', debit: totalCogs, credit: 0, memo: `تكلفة المبيعات COGS ${orderNo}` });
            lines.push({ account_code: '1201', debit: 0, credit: totalCogs, memo: `صرف مخزون ${orderNo}` });
          }

          if (lines.length >= 2) {
            postJournalEntry(store, {
              entry_date: todayIso(),
              description_ar: isB2bInvoice ? `فاتورة ضريبية للشركات ${orderNo}` : `مبيعات فاتورة ${orderNo}`,
              description_en: isB2bInvoice ? `B2B Tax Invoice ${orderNo}` : `POS Sales Invoice ${orderNo}`,
              reference_type: 'order',
              reference_id: orderId,
              created_by: cashierId,
              lines,
            });
          }

          if (discountNet > 0) {
            logAudit(store, {
              user_id: cashierId,
              action: 'order_discount',
              entity_type: 'order',
              entity_id: orderNo,
              amount: discountNet,
              details: `خصم على الفاتورة ${orderNo}${couponCode ? ` (كوبون: ${couponCode})` : happyHourName ? ` (عرض: ${happyHourName})` : ''}`,
            });
          }

          if (tableId) {
            store.run("UPDATE dining_tables SET status = 'available', active_order_id = NULL WHERE id = ?", [tableId]);
          }
          if (shiftId) {
            recalculateShiftLive(store, shiftId);
          }
        } else if (tableId) {
          store.run("UPDATE dining_tables SET status = 'occupied', active_order_id = ? WHERE id = ?", [orderId, tableId]);
        }

        return orderId;
      });

      if (settleNow && Number(settings.zatca_phase || 1) === 2) {
        try {
          generateAndStoreZatcaPhase2ForOrder(store, createdOrderId);
        } catch {
          // Non-fatal
        }
      }

      const order = store.get<Record<string, unknown>>('SELECT * FROM orders WHERE id = ?', [createdOrderId]);
      const items = attachComboComponents(
        store,
        store.all(`${ORDER_ITEM_STATION_SELECT} WHERE oi.order_id = ? ORDER BY oi.id ASC`, [createdOrderId]),
      );
      const qrSvg = order?.zatca_qr_tlv ? await generateQrSvg(String(order.zatca_qr_tlv)) : '';
      res.status(201).json({ ...order, items, qr_svg: qrSvg });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Append new items to an existing OPEN (unsettled) table order
  app.post('/api/orders/:id/items', async (req: Request, res: Response) => {
    try {
      const orderId = Number(req.params.id);
      const order = store.get<Record<string, unknown>>('SELECT * FROM orders WHERE id = ?', [orderId]);
      if (!order) {
        res.status(404).json({ error: 'Order not found' });
        return;
      }
      if (order.status !== 'open') {
        res.status(400).json({ error: 'لا يمكن الإضافة — الفاتورة مغلقة / Order is already closed' });
        return;
      }
      if (!getOpenShift(store)) {
        res.status(400).json({ error: NO_SHIFT_ERROR, code: 'NO_OPEN_SHIFT' });
        return;
      }
      const itemsInput: Array<{ menu_item_id: number; quantity: number; notes?: string }> = req.body?.items || [];
      if (!itemsInput.length) {
        res.status(400).json({ error: 'Order must contain at least one item' });
        return;
      }
      const settings = getSettings(store);

      const addedItems: Array<Record<string, unknown>> = [];

      store.transaction(() => {
        for (const it of itemsInput as Array<{ menu_item_id: number; quantity: number; notes?: string; unit_price?: number; price_delta?: number }>) {
          const mi = store.get<Record<string, any>>(
            `SELECT mi.id, mi.category_id, mi.name_ar, mi.name_en, mi.price,
                    COALESCE(mc.name_ar, '') AS category_name_ar,
                    COALESCE(mc.name_en, '') AS category_name_en,
                    COALESCE(kp.device_name, mc.printer_name, '') AS category_printer_name,
                    kp.id AS station_id,
                    COALESCE(kp.name_ar, '') AS station_name_ar,
                    COALESCE(kp.name_en, '') AS station_name_en,
                    COALESCE(kp.header_title_ar, kp.name_ar, '') AS station_header_ar,
                    COALESCE(kp.header_title_en, kp.name_en, '') AS station_header_en,
                    COALESCE(kp.device_name, '') AS station_device_name,
                    COALESCE(kp.copies, 1) AS station_copies,
                    COALESCE(kp.paper_width, '80mm') AS station_paper_width,
                    COALESCE(kp.auto_print, 1) AS station_auto_print,
                    COALESCE(kp.color, mc.color, '#b45309') AS station_color
             FROM menu_items mi
             LEFT JOIN menu_categories mc ON mc.id = mi.category_id
             LEFT JOIN kitchen_printers kp ON kp.id = COALESCE(mi.kitchen_printer_id, mc.kitchen_printer_id) AND kp.is_active = 1
             WHERE mi.id = ?`,
            [Number(it.menu_item_id)],
          );
          if (!mi) throw new Error(`Menu item ${it.menu_item_id} not found`);
          const qty = Math.max(1, Number(it.quantity || 1));
          const unitPrice =
            it.unit_price !== undefined && Number.isFinite(Number(it.unit_price)) && Number(it.unit_price) >= 0
              ? round2(Number(it.unit_price))
              : round2(Number(mi.price) + Number(it.price_delta || 0));
          const notes = String(it.notes || '').trim();
          addedItems.push({
            menu_item_id: mi.id,
            item_name_ar: mi.name_ar,
            item_name_en: mi.name_en,
            quantity: qty,
            notes,
            category_id: mi.category_id,
            category_name_ar: mi.category_name_ar,
            category_name_en: mi.category_name_en,
            category_printer_name: mi.category_printer_name,
            station_id: mi.station_id ? Number(mi.station_id) : null,
            station_name_ar: mi.station_name_ar,
            station_name_en: mi.station_name_en,
            station_header_ar: mi.station_header_ar,
            station_header_en: mi.station_header_en,
            station_device_name: mi.station_device_name,
            station_copies: Number(mi.station_copies || 1),
            station_paper_width: mi.station_paper_width || '80mm',
            station_auto_print: Number(mi.station_auto_print ?? 1),
            station_color: mi.station_color,
          });
          const existing = store.get<{ id: number; quantity: number }>(
            "SELECT id, quantity FROM order_items WHERE order_id = ? AND menu_item_id = ? AND unit_price = ? AND COALESCE(notes, '') = ?",
            [orderId, mi.id, unitPrice, notes],
          );
          if (existing) {
            const newQty = Number(existing.quantity) + qty;
            store.run('UPDATE order_items SET quantity = ?, line_total = ? WHERE id = ?', [
              newQty,
              round2(unitPrice * newQty),
              existing.id,
            ]);
          } else {
            store.run(
              `INSERT INTO order_items (order_id, menu_item_id, item_name_ar, item_name_en, quantity, unit_price, unit_cost, line_total, notes)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [orderId, mi.id, mi.name_ar, mi.name_en, qty, unitPrice, getMenuItemRecipeCost(store, mi.id), round2(unitPrice * qty), notes],
            );
          }
        }

        // Recompute totals for the whole open order
        const rawItemsSum = round2(
          Number(
            store.get<{ s: number }>('SELECT COALESCE(SUM(line_total), 0) AS s FROM order_items WHERE order_id = ?', [orderId])?.s || 0,
          ),
        );
        const taxRate = settings.tax_enabled !== 0 ? Number(settings.tax_rate || 0) : 0;
        const prevTaxRate = Number(order.tax_rate || 0);
        const inclusive = !!settings.tax_inclusive && taxRate > 0;
        // Keep the previously granted discount (stored net) as a gross amount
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
          `UPDATE orders SET subtotal = ?, discount_amount = ?, delivery_fee = ?, tax_rate = ?, tax_amount = ?, total_amount = ?,
             kitchen_status = 'pending' WHERE id = ?`,
          [subtotalNet, discountNet, deliveryFeeNet, taxRate, taxAmount, totalAmount, orderId],
        );
      });

      const updated = store.get<Record<string, unknown>>('SELECT * FROM orders WHERE id = ?', [orderId]);
      const items = attachComboComponents(
        store,
        store.all(`${ORDER_ITEM_STATION_SELECT} WHERE oi.order_id = ? ORDER BY oi.id ASC`, [orderId]),
      );
      res.json({ ...updated, items, added_items: attachComboComponents(store, addedItems), qr_svg: '' });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Settle an existing open table order
  app.post('/api/orders/:id/pay', async (req: Request, res: Response) => {
    try {
      const orderId = Number(req.params.id);
      const order = store.get<Record<string, unknown>>('SELECT * FROM orders WHERE id = ?', [orderId]);
      if (!order) {
        res.status(404).json({ error: 'Order not found' });
        return;
      }
      if (order.status !== 'open') {
        res.status(400).json({ error: 'Order is already closed' });
        return;
      }
      if (!getOpenShift(store)) {
        res.status(400).json({ error: NO_SHIFT_ERROR, code: 'NO_OPEN_SHIFT' });
        return;
      }

      const settings = getSettings(store);
      const b = req.body || {};
      const reqPayMethod = String(b.payment_method || 'cash');
      const isCreditSale = reqPayMethod === 'credit' ? 1 : 0;
      const isWalletPay = reqPayMethod === 'wallet';
      const isGiftCardPay = reqPayMethod === 'gift_card';
      const paymentMethod: 'cash' | 'card' | 'delivery' | 'split' =
        reqPayMethod === 'credit' || isWalletPay || isGiftCardPay
          ? 'split'
          : (reqPayMethod as 'cash' | 'card' | 'delivery' | 'split');
      const totalAmount = Number(order.total_amount);
      const subtotalNet = Number(order.subtotal);
      const discountNet = Number(order.discount_amount);
      const deliveryFeeNet = Number(order.delivery_fee || 0);
      const taxAmount = Number(order.tax_amount);
      const openShift = getOpenShift(store);
      const shiftId = openShift ? Number(openShift.id) : (order.shift_id ? Number(order.shift_id) : null);

      store.transaction(() => {
        let cashPaid = 0;
        let cardPaid = 0;
        let deliveryPaid = 0;
        let creditPaid = 0;
        let walletPaid = 0;
        let giftCardPaid = 0;
        let giftCardCode = '';
        let changeGiven = 0;

        const now = nowIso();
        const finalName = String(b.customer_name || order.customer_name || '').trim();
        const finalPhone = String(b.customer_phone || order.customer_phone || '').trim();
        const finalAddr = String(b.customer_address || order.customer_address || '').trim();
        const isB2b = b.is_b2b_invoice !== undefined ? (b.is_b2b_invoice ? 1 : 0) : Number(order.is_b2b_invoice || 0);
        const buyerCompany = String(b.buyer_company_name || order.buyer_company_name || '').trim();
        const buyerVat = String(b.buyer_vat_number || order.buyer_vat_number || '').trim();
        const buyerCr = String(b.buyer_cr_number || order.buyer_cr_number || '').trim();
        const buyerAddr = String(b.buyer_address || order.buyer_address || '').trim();

        let customerId: number | null = b.customer_id ? Number(b.customer_id) : (order.customer_id ? Number(order.customer_id) : null);
        if (!customerId && finalPhone) {
          upsertCustomerFromOrder(store, {
            name: finalName || buyerCompany || finalPhone,
            phone: finalPhone,
            address: finalAddr || buyerAddr,
            amountDelta: totalAmount,
            countDelta: 1,
            orderTime: now,
          });
          const fc = store.get<{ id: number }>('SELECT id FROM customers WHERE phone = ?', [finalPhone]);
          if (fc) customerId = Number(fc.id);
        }

        if (isCreditSale) {
          if (!customerId) {
            throw new Error('يرجى اختيار عميل أو إدخال رقم جواله للبيع الآجل / Customer is required for Credit Sales');
          }
          creditPaid = totalAmount;
        } else if (isWalletPay) {
          if (!customerId) {
            throw new Error('يرجى اختيار عميل للدفع من المحفظة / Customer required for Wallet payment');
          }
          const cust = store.get<{ wallet_balance: number }>('SELECT wallet_balance FROM customers WHERE id = ?', [customerId]);
          const bal = round2(Number(cust?.wallet_balance || 0));
          if (bal < totalAmount) {
            throw new Error(`رصيد محفظة العميل (${bal}) غير كافٍ لسداد (${totalAmount})`);
          }
          walletPaid = totalAmount;
          store.run('UPDATE customers SET wallet_balance = ROUND(wallet_balance - ?, 2) WHERE id = ?', [walletPaid, customerId]);
          store.run(
            `INSERT INTO wallet_transactions (customer_id, type, amount, balance_after, payment_method, order_id, notes)
             VALUES (?, 'spend', ?, ?, 'wallet', ?, ?)`,
            [customerId, walletPaid, round2(bal - walletPaid), orderId, `سداد طاولة ${order.order_no}`],
          );
        } else if (isGiftCardPay) {
          giftCardCode = String(b.gift_card_code || '').trim().toUpperCase();
          if (!giftCardCode) {
            throw new Error('يرجى إدخال كود بطاقة الهدية / Gift card code required');
          }
          const gc = store.get<{ id: number; remaining_amount: number; is_active: number }>(
            'SELECT id, remaining_amount, is_active FROM gift_cards WHERE UPPER(code) = ?',
            [giftCardCode],
          );
          if (!gc || !gc.is_active || Number(gc.remaining_amount) <= 0) {
            throw new Error('بطاقة الهدية غير صالحة أو رصيدها صفر / Invalid or empty gift card');
          }
          giftCardPaid = round2(Math.min(Number(gc.remaining_amount), totalAmount));
          const rem = round2(totalAmount - giftCardPaid);
          if (rem > 0) cashPaid = rem;
          store.run('UPDATE gift_cards SET remaining_amount = ROUND(remaining_amount - ?, 2) WHERE id = ?', [giftCardPaid, gc.id]);
        } else if (paymentMethod === 'cash') {
          const tendered = Number(b.cash_tendered ?? totalAmount);
          cashPaid = totalAmount;
          changeGiven = round2(Math.max(0, tendered - totalAmount));
        } else if (paymentMethod === 'card') {
          cardPaid = totalAmount;
        } else if (paymentMethod === 'delivery') {
          deliveryPaid = totalAmount;
        } else {
          cashPaid = round2(Number(b.cash_paid || 0));
          cardPaid = round2(Number(b.card_paid || Math.max(0, totalAmount - cashPaid)));
        }

        const taxEnabled = settings.tax_enabled !== 0;
        const zatcaQr =
          taxEnabled && settings.enable_zatca_qr
            ? generateZatcaTlvBase64({
                sellerName: settings.restaurant_name_ar,
                vatNumber: settings.vat_number,
                timestamp: now,
                invoiceTotal: totalAmount,
                vatTotal: taxAmount,
              })
            : '';

        const items = store.all<{ menu_item_id: number; quantity: number }>(
          'SELECT menu_item_id, quantity FROM order_items WHERE order_id = ?',
          [orderId],
        );

        let totalCogs = 0;
        for (const item of items) {
          const recs = store.all<{ inventory_item_id: number; quantity_required: number; avg_cost: number }>(
            `SELECT r.inventory_item_id, r.quantity_required, i.avg_cost
             FROM recipes r JOIN inventory_items i ON i.id = r.inventory_item_id
             WHERE r.menu_item_id = ?`,
            [item.menu_item_id],
          );
          for (const rc of recs) {
            const qtyUsed = round2(rc.quantity_required * item.quantity);
            const costUsed = round2(qtyUsed * rc.avg_cost);
            totalCogs = round2(totalCogs + costUsed);
            store.run(
              `UPDATE inventory_items SET quantity = MAX(0, ROUND(quantity - ?, 4)), updated_at = datetime('now') WHERE id = ?`,
              [qtyUsed, rc.inventory_item_id],
            );
            store.run(
              `INSERT INTO stock_movements (inventory_item_id, movement_type, quantity_delta, unit_cost, total_cost, reference_type, reference_id, notes)
               VALUES (?, 'sale', ?, ?, ?, 'order', ?, ?)`,
              [rc.inventory_item_id, -qtyUsed, rc.avg_cost, costUsed, String(orderId), `بيع فاتورة ${order.order_no}`],
            );
          }
          const comboCogs = deductComboRecipes(store, item.menu_item_id, item.quantity, orderId, String(order.order_no));
          totalCogs = round2(totalCogs + comboCogs);
        }

        let driverId: number | null = b.driver_id ? Number(b.driver_id) : null;
        let driverName = String(b.driver_name || '').trim();
        if (driverId) {
          const drv = store.get<{ id: number; name_ar: string }>('SELECT id, name_ar FROM drivers WHERE id = ?', [driverId]);
          if (drv) driverName = driverName || drv.name_ar;
          else driverId = null;
        }

        if (customerId && isCreditSale && creditPaid > 0) {
          store.run('UPDATE customers SET credit_balance = ROUND(credit_balance + ?, 2) WHERE id = ?', [creditPaid, customerId]);
        }

        store.run(
          `UPDATE orders
           SET status = 'paid', shift_id = ?, payment_method = ?, cash_paid = ?, card_paid = ?,
               delivery_paid = ?, credit_paid = ?, is_credit_sale = ?,
               wallet_paid = ?, gift_card_paid = ?, gift_card_code = ?,
               customer_id = COALESCE(?, customer_id),
               change_given = ?, cogs_amount = ?, zatca_qr_tlv = ?,
               customer_name = COALESCE(NULLIF(?, ''), customer_name),
               customer_phone = COALESCE(NULLIF(?, ''), customer_phone),
               customer_address = COALESCE(NULLIF(?, ''), customer_address),
               delivery_provider = COALESCE(NULLIF(?, ''), delivery_provider),
               driver_id = COALESCE(?, driver_id),
               driver_name = COALESCE(NULLIF(?, ''), driver_name),
               is_b2b_invoice = ?, buyer_company_name = ?, buyer_vat_number = ?, buyer_cr_number = ?, buyer_address = ?,
               paid_at = ?
           WHERE id = ?`,
          [
            shiftId,
            paymentMethod,
            cashPaid,
            cardPaid,
            deliveryPaid,
            creditPaid,
            isCreditSale,
            walletPaid,
            giftCardPaid,
            giftCardCode,
            customerId,
            changeGiven,
            totalCogs,
            zatcaQr,
            finalName,
            finalPhone,
            finalAddr,
            String(b.delivery_provider || '').trim(),
            driverId,
            driverName,
            isB2b,
            buyerCompany,
            buyerVat,
            buyerCr,
            buyerAddr,
            now,
            orderId,
          ],
        );

        const orderType = String(order.order_type);
        const revAcct = orderType === 'dine_in' ? '4101' : orderType === 'takeaway' ? '4102' : '4103';
        const lines: Array<{ account_code: string; debit: number; credit: number; memo: string }> = [];
        if (cashPaid > 0) lines.push({ account_code: '1101', debit: cashPaid, credit: 0, memo: `تحصيل نقدي ${order.order_no}` });
        if (cardPaid > 0) lines.push({ account_code: '1102', debit: cardPaid, credit: 0, memo: `تحصيل بطاقة ${order.order_no}` });
        if (deliveryPaid > 0) lines.push({ account_code: '1103', debit: deliveryPaid, credit: 0, memo: `ذمة توصيل ${order.order_no}` });
        if (creditPaid > 0) lines.push({ account_code: '1105', debit: creditPaid, credit: 0, memo: `مبيعات آجلة ${order.order_no}` });
        if (walletPaid > 0) lines.push({ account_code: '2105', debit: walletPaid, credit: 0, memo: `سداد من محفظة عميل ${order.order_no}` });
        if (giftCardPaid > 0) lines.push({ account_code: '2105', debit: giftCardPaid, credit: 0, memo: `سداد ببطاقة هدية ${giftCardCode}` });
        if (discountNet > 0) lines.push({ account_code: '4190', debit: discountNet, credit: 0, memo: `خصم مبيعات` });
        if (subtotalNet > 0) lines.push({ account_code: revAcct, debit: 0, credit: subtotalNet, memo: `إيراد مبيعات` });
        if (deliveryFeeNet > 0) lines.push({ account_code: '4104', debit: 0, credit: deliveryFeeNet, memo: `رسوم توصيل` });
        if (taxAmount > 0) lines.push({ account_code: '2102', debit: 0, credit: taxAmount, memo: `ضريبة مخرجات` });
        if (totalCogs > 0) {
          lines.push({ account_code: '5101', debit: totalCogs, credit: 0, memo: `تكلفة المبيعات COGS` });
          lines.push({ account_code: '1201', debit: 0, credit: totalCogs, memo: `خصم المخزون` });
        }

        postJournalEntry(store, {
          entry_date: todayIso(),
          description_ar: `تحصيل طاولة — فاتورة ${order.order_no}`,
          description_en: `Table Settlement — Invoice ${order.order_no}`,
          reference_type: 'order',
          reference_id: orderId,
          lines,
        });

        if (order.table_id) {
          store.run("UPDATE dining_tables SET status = 'available', active_order_id = NULL WHERE id = ?", [Number(order.table_id)]);
        }
        if (shiftId) recalculateShiftLive(store, shiftId);
      });

      if (Number(settings.zatca_phase || 1) === 2) {
        try {
          generateAndStoreZatcaPhase2ForOrder(store, orderId);
        } catch {
          // Non-fatal
        }
      }

      const updated = store.get<Record<string, unknown>>('SELECT * FROM orders WHERE id = ?', [orderId]);
      const items = attachComboComponents(
        store,
        store.all(`${ORDER_ITEM_STATION_SELECT} WHERE oi.order_id = ? ORDER BY oi.id ASC`, [orderId]),
      );
      const qrSvg = updated?.zatca_qr_tlv ? await generateQrSvg(String(updated.zatca_qr_tlv)) : '';
      res.json({ ...updated, items, qr_svg: qrSvg });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Refund a paid order (reverses journal entries & optionally restocks)
  app.post('/api/orders/:id/refund', (req: Request, res: Response) => {
    try {
      const orderId = Number(req.params.id);
      const order = store.get<Record<string, unknown>>('SELECT * FROM orders WHERE id = ?', [orderId]);
      if (!order) {
        res.status(404).json({ error: 'Order not found' });
        return;
      }
      if (order.status !== 'paid') {
        res.status(400).json({ error: 'Only paid orders can be refunded' });
        return;
      }

      const restock = req.body?.restock === true;
      store.transaction(() => {
        store.run("UPDATE orders SET status = 'refunded', kitchen_status = 'served' WHERE id = ?", [orderId]);

        const revAcct =
          order.order_type === 'dine_in' ? '4101' : order.order_type === 'takeaway' ? '4102' : '4103';
        const lines: Array<{ account_code: string; debit: number; credit: number; memo: string }> = [];
        if (Number(order.subtotal) > 0) lines.push({ account_code: revAcct, debit: Number(order.subtotal), credit: 0, memo: `مرتجع مبيعات ${order.order_no}` });
        if (Number(order.delivery_fee || 0) > 0) lines.push({ account_code: '4104', debit: Number(order.delivery_fee), credit: 0, memo: `عكس رسوم توصيل` });
        if (Number(order.tax_amount) > 0) lines.push({ account_code: '2102', debit: Number(order.tax_amount), credit: 0, memo: `عكس ضريبة مخرجات` });
        if (Number(order.discount_amount) > 0) lines.push({ account_code: '4190', debit: 0, credit: Number(order.discount_amount), memo: `عكس خصم` });
        if (Number(order.cash_paid) > 0) lines.push({ account_code: '1101', debit: 0, credit: Number(order.cash_paid), memo: `رد نقدي للعميل` });
        if (Number(order.card_paid) > 0) lines.push({ account_code: '1102', debit: 0, credit: Number(order.card_paid), memo: `رد للبطاقة` });
        if (Number(order.delivery_paid) > 0) lines.push({ account_code: '1103', debit: 0, credit: Number(order.delivery_paid), memo: `عكس ذمة التوصيل` });
        if (Number(order.credit_paid || 0) > 0) {
          lines.push({ account_code: '1105', debit: 0, credit: Number(order.credit_paid), memo: `عكس ذمة عميل آجل` });
          if (order.customer_id) {
            store.run('UPDATE customers SET credit_balance = MAX(0, ROUND(credit_balance - ?, 2)) WHERE id = ?', [
              Number(order.credit_paid),
              Number(order.customer_id),
            ]);
          }
        }
        if (Number(order.wallet_paid || 0) > 0) {
          lines.push({ account_code: '2105', debit: 0, credit: Number(order.wallet_paid), memo: `رد رصيد لمحفظة العميل` });
          if (order.customer_id) {
            store.run('UPDATE customers SET wallet_balance = ROUND(wallet_balance + ?, 2) WHERE id = ?', [
              Number(order.wallet_paid),
              Number(order.customer_id),
            ]);
          }
        }
        if (Number(order.gift_card_paid || 0) > 0) {
          lines.push({ account_code: '2105', debit: 0, credit: Number(order.gift_card_paid), memo: `رد رصيد بطاقة هدية` });
          if (order.gift_card_code) {
            store.run('UPDATE gift_cards SET remaining_amount = ROUND(remaining_amount + ?, 2) WHERE UPPER(code) = ?', [
              Number(order.gift_card_paid),
              String(order.gift_card_code).toUpperCase(),
            ]);
          }
        }

        logAudit(store, {
          user_id: req.body?.user_id ? Number(req.body.user_id) : null,
          action: 'order_refund',
          entity_type: 'order',
          entity_id: String(order.order_no),
          amount: Number(order.total_amount || 0),
          details: `مرتجع فاتورة ${order.order_no}${restock ? ' (مع إعادة المخزون)' : ''}`,
        });

        if (order.customer_phone) {
          upsertCustomerFromOrder(store, {
            phone: String(order.customer_phone),
            amountDelta: -Number(order.total_amount || 0),
            countDelta: -1,
          });
        }

        if (restock && Number(order.cogs_amount) > 0) {
          lines.push({ account_code: '1201', debit: Number(order.cogs_amount), credit: 0, memo: `إعادة مخزون` });
          lines.push({ account_code: '5101', debit: 0, credit: Number(order.cogs_amount), memo: `عكس COGS` });
          const movs = store.all<{ inventory_item_id: number; quantity_delta: number; unit_cost: number; total_cost: number }>(
            "SELECT inventory_item_id, quantity_delta, unit_cost, total_cost FROM stock_movements WHERE reference_type = 'order' AND reference_id = ?",
            [String(orderId)],
          );
          for (const mv of movs) {
            const restoreQty = Math.abs(mv.quantity_delta);
            store.run('UPDATE inventory_items SET quantity = ROUND(quantity + ?, 4) WHERE id = ?', [
              restoreQty,
              mv.inventory_item_id,
            ]);
            store.run(
              `INSERT INTO stock_movements (inventory_item_id, movement_type, quantity_delta, unit_cost, total_cost, reference_type, reference_id, notes)
               VALUES (?, 'refund', ?, ?, ?, 'order_refund', ?, ?)`,
              [mv.inventory_item_id, restoreQty, mv.unit_cost, mv.total_cost, String(orderId), `مرتجع ${order.order_no}`],
            );
          }
        }

        postJournalEntry(store, {
          entry_date: todayIso(),
          description_ar: `إشعار دائن / مرتجع فاتورة ${order.order_no}`,
          description_en: `Credit Note / Refund Invoice ${order.order_no}`,
          reference_type: 'refund',
          reference_id: orderId,
          lines,
        });

        if (order.shift_id) recalculateShiftLive(store, Number(order.shift_id));
      });

      res.json(store.get('SELECT * FROM orders WHERE id = ?', [orderId]));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // ============================================================
  // GENERAL ACCOUNTING (COA, JOURNALS, TRIAL BALANCE, P&L, BS, VAT)
  // ============================================================
  app.get('/api/accounting/accounts', (_req, res) => {
    const tb = getTrialBalance(store);
    res.json(tb.items);
  });

  app.post('/api/accounting/accounts', (req: Request, res: Response) => {
    try {
      const b = req.body || {};
      if (!b.code || !b.name_ar || !b.name_en || !b.type) {
        res.status(400).json({ error: 'code, name_ar, name_en, and type are required' });
        return;
      }
      store.run(
        `INSERT INTO accounts (code, name_ar, name_en, type, subtype, is_system) VALUES (?, ?, ?, ?, ?, 0)`,
        [String(b.code).trim(), b.name_ar, b.name_en, b.type, b.subtype || 'general'],
      );
      res.status(201).json(store.get('SELECT * FROM accounts WHERE code = ?', [String(b.code).trim()]));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/accounting/journals', (req: Request, res: Response) => {
    const from = req.query.from ? String(req.query.from) : null;
    const to = req.query.to ? String(req.query.to) : null;
    const filters: string[] = [];
    const params: string[] = [];
    if (from) {
      filters.push('entry_date >= ?');
      params.push(from);
    }
    if (to) {
      filters.push('entry_date <= ?');
      params.push(to);
    }
    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    const entries = store.all<Record<string, unknown>>(
      `SELECT * FROM journal_entries ${where} ORDER BY entry_date DESC, id DESC LIMIT 200`,
      params,
    );
    const enriched = entries.map((e) => {
      const lines = store.all(
        `SELECT jl.*, a.name_ar AS account_name_ar, a.name_en AS account_name_en, a.type AS account_type
         FROM journal_lines jl
         JOIN accounts a ON a.code = jl.account_code
         WHERE jl.journal_entry_id = ?
         ORDER BY jl.id ASC`,
        [Number(e.id)],
      );
      return { ...e, lines };
    });
    res.json(enriched);
  });

  app.post('/api/accounting/journals', (req: Request, res: Response) => {
    try {
      const b = req.body || {};
      const entryId = postJournalEntry(store, {
        entry_date: b.entry_date || todayIso(),
        description_ar: b.description_ar || b.description_en || 'قيد يومي يدوي',
        description_en: b.description_en || b.description_ar || 'Manual Journal Entry',
        reference_type: 'manual',
        created_by: resolveUserId(store, b.created_by),
        lines: b.lines || [],
      });
      const entry = store.get('SELECT * FROM journal_entries WHERE id = ?', [entryId]);
      const lines = store.all('SELECT * FROM journal_lines WHERE journal_entry_id = ?', [entryId]);
      res.status(201).json({ ...entry, lines });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/accounting/trial-balance', (req: Request, res: Response) => {
    const from = req.query.from ? String(req.query.from) : undefined;
    const to = req.query.to ? String(req.query.to) : undefined;
    res.json(getTrialBalance(store, from, to));
  });

  app.get('/api/accounting/income-statement', (req: Request, res: Response) => {
    const from = req.query.from ? String(req.query.from) : undefined;
    const to = req.query.to ? String(req.query.to) : undefined;
    res.json(getIncomeStatement(store, from, to));
  });

  app.get('/api/accounting/balance-sheet', (req: Request, res: Response) => {
    const asOf = req.query.asOf ? String(req.query.asOf) : undefined;
    res.json(getBalanceSheet(store, asOf));
  });

  app.get('/api/accounting/vat-report', (req: Request, res: Response) => {
    const from = req.query.from ? String(req.query.from) : undefined;
    const to = req.query.to ? String(req.query.to) : undefined;
    res.json(getVatReport(store, from, to));
  });

  // ============================================================
  // INVENTORY, RECIPES (BOM) & WASTE / SPOILAGE
  // ============================================================
  app.get('/api/inventory', (_req, res) => {
    const items = store.all(
      `SELECT *, ROUND(quantity * avg_cost, 2) AS total_value
       FROM inventory_items
       ORDER BY id ASC`,
    );
    res.json(items);
  });

  app.post('/api/inventory', (req: Request, res: Response) => {
    try {
      const b = req.body || {};
      if (!b.name_ar || !b.name_en) {
        res.status(400).json({ error: 'name_ar and name_en required' });
        return;
      }
      const sku = b.sku || generateSeqNo(store, 'inventory_items', 'sku', 'ING');
      const qty = round2(Number(b.quantity || 0));
      const avgCost = round2(Number(b.avg_cost || 0));
      const id = store.transaction(() => {
        const r = store.run(
          `INSERT INTO inventory_items (sku, name_ar, name_en, unit, quantity, avg_cost, reorder_level, expiry_date)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            sku,
            b.name_ar,
            b.name_en,
            b.unit || 'kg',
            qty,
            avgCost,
            round2(Number(b.reorder_level || 5)),
            String(b.expiry_date || '').trim(),
          ],
        );
        if (qty > 0 && avgCost > 0) {
          const val = round2(qty * avgCost);
          store.run(
            `INSERT INTO stock_movements (inventory_item_id, movement_type, quantity_delta, unit_cost, total_cost, reference_type, notes)
             VALUES (?, 'opening', ?, ?, ?, 'opening', 'رصيد مبدئي')`,
            [r.lastInsertRowid, qty, avgCost, val],
          );
          postJournalEntry(store, {
            entry_date: todayIso(),
            description_ar: `إضافة رصيد مخزون افتتاحي — ${b.name_ar}`,
            description_en: `Initial Inventory Stock — ${b.name_en}`,
            reference_type: 'inventory',
            reference_id: r.lastInsertRowid,
            lines: [
              { account_code: '1201', debit: val, credit: 0, memo: b.name_ar },
              { account_code: '3101', debit: 0, credit: val, memo: 'تسوية رأس مال / رصيد افتتاحي' },
            ],
          });
        }
        return r.lastInsertRowid;
      });
      res.status(201).json(store.get('SELECT * FROM inventory_items WHERE id = ?', [id]));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/inventory/:id', (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const cur = store.get<Record<string, unknown>>('SELECT * FROM inventory_items WHERE id = ?', [id]);
    if (!cur) {
      res.status(404).json({ error: 'Inventory item not found' });
      return;
    }
    const b = req.body || {};
    store.run(
      `UPDATE inventory_items
       SET name_ar = ?, name_en = ?, unit = ?, reorder_level = ?, expiry_date = ?, updated_at = datetime('now')
       WHERE id = ?`,
      [
        b.name_ar !== undefined ? String(b.name_ar).trim() : String(cur.name_ar),
        b.name_en !== undefined ? String(b.name_en).trim() : String(cur.name_en),
        b.unit !== undefined ? String(b.unit).trim() : String(cur.unit),
        b.reorder_level !== undefined ? round2(Number(b.reorder_level)) : Number(cur.reorder_level),
        b.expiry_date !== undefined ? String(b.expiry_date).trim() : String(cur.expiry_date || ''),
        id,
      ],
    );
    res.json(store.get('SELECT * FROM inventory_items WHERE id = ?', [id]));
  });

  app.get('/api/inventory/movements', (_req, res) => {
    const movs = store.all(
      `SELECT m.*, i.sku, i.name_ar, i.name_en, i.unit
       FROM stock_movements m
       JOIN inventory_items i ON i.id = m.inventory_item_id
       ORDER BY m.id DESC
       LIMIT 150`,
    );
    res.json(movs);
  });

  app.put('/api/recipes/:menuItemId', (req: Request, res: Response) => {
    try {
      const menuItemId = Number(req.params.menuItemId);
      const lines: Array<{ inventory_item_id: number; quantity_required: number }> = req.body?.lines || [];
      store.transaction(() => {
        store.run('DELETE FROM recipes WHERE menu_item_id = ?', [menuItemId]);
        for (const l of lines) {
          if (Number(l.quantity_required) > 0) {
            store.run(
              'INSERT INTO recipes (menu_item_id, inventory_item_id, quantity_required) VALUES (?, ?, ?)',
              [menuItemId, Number(l.inventory_item_id), Number(l.quantity_required)],
            );
          }
        }
      });
      res.json({ menuItemId, recipeCost: getMenuItemRecipeCost(store, menuItemId) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/inventory/waste', (req: Request, res: Response) => {
    try {
      const b = req.body || {};
      const itemId = Number(b.inventory_item_id);
      const qty = Number(b.quantity || 0);
      const reason = String(b.notes || 'تالف / هالك مطبخ');
      if (!itemId || qty <= 0) {
        res.status(400).json({ error: 'Valid inventory_item_id and quantity > 0 required' });
        return;
      }
      const item = store.get<{ id: number; name_ar: string; name_en: string; quantity: number; avg_cost: number }>(
        'SELECT id, name_ar, name_en, quantity, avg_cost FROM inventory_items WHERE id = ?',
        [itemId],
      );
      if (!item) {
        res.status(404).json({ error: 'Inventory item not found' });
        return;
      }

      const wasteCost = round2(qty * item.avg_cost);
      store.transaction(() => {
        store.run(
          `UPDATE inventory_items SET quantity = MAX(0, ROUND(quantity - ?, 4)), updated_at = datetime('now') WHERE id = ?`,
          [qty, itemId],
        );
        const mv = store.run(
          `INSERT INTO stock_movements (inventory_item_id, movement_type, quantity_delta, unit_cost, total_cost, reference_type, notes)
           VALUES (?, 'waste', ?, ?, ?, 'waste', ?)`,
          [itemId, -qty, item.avg_cost, wasteCost, reason],
        );
        if (wasteCost > 0) {
          postJournalEntry(store, {
            entry_date: todayIso(),
            description_ar: `تسجيل هالك مخزون — ${item.name_ar} (${qty})`,
            description_en: `Inventory Waste / Spoilage — ${item.name_en} (${qty})`,
            reference_type: 'waste',
            reference_id: mv.lastInsertRowid,
            lines: [
              { account_code: '5102', debit: wasteCost, credit: 0, memo: reason },
              { account_code: '1201', debit: 0, credit: wasteCost, memo: item.name_ar },
            ],
          });
        }
      });

      res.status(201).json({
        item: store.get('SELECT * FROM inventory_items WHERE id = ?', [itemId]),
        wasteCost,
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // ============================================================
  // SUPPLIERS, PURCHASES, EXPENSES & CUSTODIES
  // ============================================================
  app.get('/api/suppliers', (_req, res) => {
    const suppliers = store.all(
      `SELECT s.*,
              COALESCE(SUM(p.total_amount), 0) AS total_purchased,
              COALESCE(SUM(p.total_amount - p.paid_amount), 0) AS balance_due
       FROM suppliers s
       LEFT JOIN purchases p ON p.supplier_id = s.id
       GROUP BY s.id
       ORDER BY s.id ASC`,
    );
    res.json(suppliers);
  });

  app.post('/api/suppliers', (req: Request, res: Response) => {
    const b = req.body || {};
    if (!b.name_ar || !b.name_en) {
      res.status(400).json({ error: 'Supplier name_ar and name_en required' });
      return;
    }
    const r = store.run(
      'INSERT INTO suppliers (name_ar, name_en, vat_number, phone, email, notes) VALUES (?, ?, ?, ?, ?, ?)',
      [b.name_ar, b.name_en, b.vat_number || '', b.phone || '', b.email || '', b.notes || ''],
    );
    res.status(201).json(store.get('SELECT * FROM suppliers WHERE id = ?', [r.lastInsertRowid]));
  });

  app.post('/api/suppliers/:id/pay', (req: Request, res: Response) => {
    try {
      const supplierId = Number(req.params.id);
      const amount = round2(Number(req.body?.amount || 0));
      const paymentSource = req.body?.payment_source === 'cash' ? 'cash' : 'bank';
      if (amount <= 0) {
        res.status(400).json({ error: 'Payment amount must be > 0' });
        return;
      }
      const supplier = store.get<{ id: number; name_ar: string; name_en: string }>(
        'SELECT id, name_ar, name_en FROM suppliers WHERE id = ?',
        [supplierId],
      );
      if (!supplier) {
        res.status(404).json({ error: 'Supplier not found' });
        return;
      }

      store.transaction(() => {
        // Apply payment FIFO against unpaid credit purchases
        let remaining = amount;
        const unpaid = store.all<{ id: number; total_amount: number; paid_amount: number }>(
          `SELECT id, total_amount, paid_amount FROM purchases
           WHERE supplier_id = ? AND total_amount > paid_amount
           ORDER BY invoice_date ASC, id ASC`,
          [supplierId],
        );
        for (const inv of unpaid) {
          if (remaining <= 0) break;
          const due = round2(inv.total_amount - inv.paid_amount);
          const apply = Math.min(due, remaining);
          store.run('UPDATE purchases SET paid_amount = ROUND(paid_amount + ?, 2) WHERE id = ?', [apply, inv.id]);
          remaining = round2(remaining - apply);
        }

        postJournalEntry(store, {
          entry_date: todayIso(),
          description_ar: `سند صرف سداد مورد — ${supplier.name_ar}`,
          description_en: `Supplier Payment — ${supplier.name_en}`,
          reference_type: 'supplier_payment',
          reference_id: supplierId,
          lines: [
            { account_code: '2101', debit: amount, credit: 0, memo: `سداد ذمة ${supplier.name_ar}` },
            { account_code: paymentSource === 'cash' ? '1101' : '1102', debit: 0, credit: amount, memo: paymentSource === 'cash' ? 'نقدي' : 'تحويل بنكي' },
          ],
        });
      });

      res.json({ ok: true, amount });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/purchases', (_req, res) => {
    const purchases = store.all(
      `SELECT p.*, s.name_ar AS supplier_name_ar, s.name_en AS supplier_name_en
       FROM purchases p
       JOIN suppliers s ON s.id = p.supplier_id
       ORDER BY p.id DESC LIMIT 100`,
    );
    res.json(purchases);
  });

  app.post('/api/purchases', (req: Request, res: Response) => {
    try {
      const b = req.body || {};
      const supplierId = Number(b.supplier_id);
      const items: Array<{ inventory_item_id: number; quantity: number; unit_cost: number }> = b.items || [];
      if (!supplierId || !items.length) {
        res.status(400).json({ error: 'Supplier and purchase items are required' });
        return;
      }
      const supplier = store.get<{ id: number; name_ar: string; name_en: string }>(
        'SELECT id, name_ar, name_en FROM suppliers WHERE id = ?',
        [supplierId],
      );
      if (!supplier) {
        res.status(404).json({ error: 'Supplier not found' });
        return;
      }

      const settings = getSettings(store);
      const includeVat = b.apply_vat !== false;
      const taxRate = includeVat ? Number(settings.tax_rate || 0) : 0;
      const paymentStatus: 'paid_cash' | 'paid_bank' | 'credit' = b.payment_status || 'credit';
      const invoiceDate = b.invoice_date || todayIso();

      const purchaseId = store.transaction(() => {
        let subtotal = 0;
        const resolved = items.map((it) => {
          const qty = Number(it.quantity);
          const uc = round2(Number(it.unit_cost));
          const lt = round2(qty * uc);
          subtotal = round2(subtotal + lt);
          return { inventory_item_id: Number(it.inventory_item_id), quantity: qty, unit_cost: uc, line_total: lt };
        });

        const taxAmount = round2((subtotal * taxRate) / 100);
        const totalAmount = round2(subtotal + taxAmount);
        const paidAmount = paymentStatus === 'credit' ? 0 : totalAmount;
        const invoiceNo = generateSeqNo(store, 'purchases', 'invoice_no', 'PUR');

        const pRes = store.run(
          `INSERT INTO purchases (invoice_no, supplier_id, invoice_date, payment_status, subtotal, tax_amount, total_amount, paid_amount, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [invoiceNo, supplierId, invoiceDate, paymentStatus, subtotal, taxAmount, totalAmount, paidAmount, b.notes || ''],
        );
        const pid = pRes.lastInsertRowid;

        for (const r of resolved) {
          store.run(
            `INSERT INTO purchase_items (purchase_id, inventory_item_id, quantity, unit_cost, line_total)
             VALUES (?, ?, ?, ?, ?)`,
            [pid, r.inventory_item_id, r.quantity, r.unit_cost, r.line_total],
          );

          // Update weighted average cost and stock quantity
          const curItem = store.get<{ quantity: number; avg_cost: number }>(
            'SELECT quantity, avg_cost FROM inventory_items WHERE id = ?',
            [r.inventory_item_id],
          );
          if (curItem) {
            const oldQty = Number(curItem.quantity);
            const oldAvg = Number(curItem.avg_cost);
            const oldVal = oldQty * oldAvg;
            const newQty = round2(oldQty + r.quantity);
            const newAvg = newQty > 0 ? round2((oldVal + r.line_total) / newQty) : r.unit_cost;
            store.run(
              `UPDATE inventory_items SET quantity = ?, avg_cost = ?, updated_at = datetime('now') WHERE id = ?`,
              [newQty, newAvg, r.inventory_item_id],
            );
            if (newAvg > oldAvg) {
              recordIngredientCostSpike(store, r.inventory_item_id, oldAvg, newAvg);
            }
          }

          store.run(
            `INSERT INTO stock_movements (inventory_item_id, movement_type, quantity_delta, unit_cost, total_cost, reference_type, reference_id, notes)
             VALUES (?, 'purchase', ?, ?, ?, 'purchase', ?, ?)`,
            [r.inventory_item_id, r.quantity, r.unit_cost, r.line_total, String(pid), `مشتريات ${invoiceNo}`],
          );
        }

        const creditAcct =
          paymentStatus === 'paid_cash' ? '1101' : paymentStatus === 'paid_bank' ? '1102' : '2101';
        const lines: Array<{ account_code: string; debit: number; credit: number; memo: string }> = [
          { account_code: '1201', debit: subtotal, credit: 0, memo: `مشتريات مخزون ${invoiceNo}` },
        ];
        if (taxAmount > 0) {
          lines.push({ account_code: '2103', debit: taxAmount, credit: 0, memo: `ضريبة مدخلات ${taxRate}%` });
        }
        lines.push({ account_code: creditAcct, debit: 0, credit: totalAmount, memo: supplier.name_ar });

        postJournalEntry(store, {
          entry_date: invoiceDate,
          description_ar: `فاتورة مشتريات ${invoiceNo} — ${supplier.name_ar}`,
          description_en: `Purchase Invoice ${invoiceNo} — ${supplier.name_en}`,
          reference_type: 'purchase',
          reference_id: pid,
          lines,
        });

        return pid;
      });

      res.status(201).json(store.get('SELECT * FROM purchases WHERE id = ?', [purchaseId]));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/expenses', (_req, res) => {
    const expenses = store.all(
      `SELECT e.*, a.name_ar AS category_name_ar, a.name_en AS category_name_en,
              u.name_ar AS employee_name_ar, u.name_en AS employee_name_en
       FROM expenses e
       JOIN accounts a ON a.code = e.category_account_code
       LEFT JOIN users u ON u.id = e.employee_id
       ORDER BY e.id DESC LIMIT 150`,
    );
    res.json(expenses);
  });

  app.post('/api/expenses', (req: Request, res: Response) => {
    try {
      const b = req.body || {};
      const amount = round2(Number(b.amount || 0));
      if (!b.category_account_code || amount <= 0) {
        res.status(400).json({ error: 'category_account_code and amount > 0 required' });
        return;
      }
      const settings = getSettings(store);
      const applyVat = b.apply_vat === true;
      const taxAmount = applyVat ? round2((amount * Number(settings.tax_rate || 0)) / 100) : 0;
      const totalAmount = round2(amount + taxAmount);
      const paymentSource: 'cash' | 'bank' | 'petty_cash' = b.payment_source || 'cash';
      const expenseDate = b.expense_date || todayIso();
      const openShift = paymentSource === 'cash' ? getOpenShift(store) : null;
      const shiftId = openShift ? Number(openShift.id) : null;

      const expId = store.transaction(() => {
        const expNo = generateSeqNo(store, 'expenses', 'expense_no', 'EXP');
        const r = store.run(
          `INSERT INTO expenses (expense_no, expense_date, category_account_code, description_ar, description_en, amount, tax_amount, total_amount, payment_source, employee_id, shift_id, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            expNo,
            expenseDate,
            b.category_account_code,
            b.description_ar || b.description_en || 'مصروف تشغيلي',
            b.description_en || b.description_ar || 'Operating Expense',
            amount,
            taxAmount,
            totalAmount,
            paymentSource,
            b.employee_id ? Number(b.employee_id) : null,
            shiftId,
            b.notes || '',
          ],
        );

        const creditAcct =
          paymentSource === 'cash' ? '1101' : paymentSource === 'bank' ? '1102' : '1104';
        const lines: Array<{ account_code: string; debit: number; credit: number; memo: string }> = [
          { account_code: b.category_account_code, debit: amount, credit: 0, memo: b.description_ar || expNo },
        ];
        if (taxAmount > 0) {
          lines.push({ account_code: '2103', debit: taxAmount, credit: 0, memo: 'ضريبة مدخلات مصروف' });
        }
        lines.push({ account_code: creditAcct, debit: 0, credit: totalAmount, memo: `سداد ${expNo}` });

        postJournalEntry(store, {
          entry_date: expenseDate,
          description_ar: `مصروف ${expNo} — ${b.description_ar || ''}`,
          description_en: `Expense ${expNo} — ${b.description_en || b.description_ar || ''}`,
          reference_type: 'expense',
          reference_id: r.lastInsertRowid,
          lines,
        });

        if (shiftId) recalculateShiftLive(store, shiftId);
        return r.lastInsertRowid;
      });

      res.status(201).json(store.get('SELECT * FROM expenses WHERE id = ?', [expId]));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/custodies', (_req, res) => {
    const list = store.all(
      `SELECT c.*, u.name_ar AS employee_name_ar, u.name_en AS employee_name_en
       FROM custodies c
       JOIN users u ON u.id = c.employee_id
       ORDER BY c.id DESC`,
    );
    res.json(list);
  });

  app.post('/api/custodies', (req: Request, res: Response) => {
    try {
      const b = req.body || {};
      const amount = round2(Number(b.amount || 0));
      const empId = Number(b.employee_id);
      if (!empId || amount <= 0) {
        res.status(400).json({ error: 'employee_id and amount > 0 required' });
        return;
      }
      const emp = store.get<{ name_ar: string; name_en: string }>('SELECT name_ar, name_en FROM users WHERE id = ?', [empId]);
      if (!emp) {
        res.status(404).json({ error: 'Employee not found' });
        return;
      }
      const issuedFrom: 'cash' | 'bank' = b.issued_from === 'bank' ? 'bank' : 'cash';

      const id = store.transaction(() => {
        const custodyNo = generateSeqNo(store, 'custodies', 'custody_no', 'CUS');
        const r = store.run(
          `INSERT INTO custodies (custody_no, employee_id, amount, issued_from, purpose)
           VALUES (?, ?, ?, ?, ?)`,
          [custodyNo, empId, amount, issuedFrom, b.purpose || 'عهدة تشغيلية'],
        );
        postJournalEntry(store, {
          entry_date: todayIso(),
          description_ar: `صرف عهدة نقدية ${custodyNo} — ${emp.name_ar}`,
          description_en: `Petty Cash Custody ${custodyNo} — ${emp.name_en}`,
          reference_type: 'custody',
          reference_id: r.lastInsertRowid,
          lines: [
            { account_code: '1104', debit: amount, credit: 0, memo: b.purpose || custodyNo },
            { account_code: issuedFrom === 'cash' ? '1101' : '1102', debit: 0, credit: amount, memo: emp.name_ar },
          ],
        });
        return r.lastInsertRowid;
      });

      res.status(201).json(store.get('SELECT * FROM custodies WHERE id = ?', [id]));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/custodies/:id/settle', (req: Request, res: Response) => {
    try {
      const id = Number(req.params.id);
      const c = store.get<{ id: number; custody_no: string; amount: number; status: string; employee_id: number }>(
        'SELECT * FROM custodies WHERE id = ?',
        [id],
      );
      if (!c) {
        res.status(404).json({ error: 'Custody not found' });
        return;
      }
      if (c.status === 'settled') {
        res.status(400).json({ error: 'Custody already settled' });
        return;
      }
      const spent = round2(Number(req.body?.spent_amount ?? 0));
      const expenseAcct = String(req.body?.expense_account_code || '5204');
      const returnedCash = round2(Math.max(0, c.amount - spent));

      store.transaction(() => {
        store.run(
          `UPDATE custodies SET status = 'settled', settled_amount = ?, settled_at = datetime('now') WHERE id = ?`,
          [c.amount, id],
        );
        const lines: Array<{ account_code: string; debit: number; credit: number; memo: string }> = [];
        if (spent > 0) lines.push({ account_code: expenseAcct, debit: spent, credit: 0, memo: `تسوية مصروف عهدة ${c.custody_no}` });
        if (returnedCash > 0) lines.push({ account_code: '1101', debit: returnedCash, credit: 0, memo: `توريد متبقي عهدة ${c.custody_no}` });
        lines.push({ account_code: '1104', debit: 0, credit: c.amount, memo: `إقفال عهدة ${c.custody_no}` });

        postJournalEntry(store, {
          entry_date: todayIso(),
          description_ar: `تسوية وإقفال عهدة ${c.custody_no}`,
          description_en: `Petty Cash Custody Settlement ${c.custody_no}`,
          reference_type: 'custody_settlement',
          reference_id: id,
          lines,
        });
      });

      res.json(store.get('SELECT * FROM custodies WHERE id = ?', [id]));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // ============================================================
  // SHIFTS & Z-REPORT (DAILY CASHIER CLOSING)
  // ============================================================
  app.get('/api/shifts', (_req, res) => {
    const open = getOpenShift(store);
    if (open) recalculateShiftLive(store, Number(open.id));
    const shifts = store.all<Record<string, any>>(
      `SELECT s.*, u.name_ar AS cashier_name_ar, u.name_en AS cashier_name_en
       FROM shifts s
       JOIN users u ON u.id = s.cashier_id
       ORDER BY s.id DESC LIMIT 50`,
    );
    res.json(shifts.map((s) => enrichShiftWithExtendedPayments(store, s)));
  });

  app.get('/api/shifts/current', (_req, res) => {
    const open = getOpenShift(store);
    if (!open) {
      res.json(null);
      return;
    }
    recalculateShiftLive(store, Number(open.id));
    const enriched = store.get<Record<string, any>>(
      `SELECT s.*, u.name_ar AS cashier_name_ar, u.name_en AS cashier_name_en
       FROM shifts s JOIN users u ON u.id = s.cashier_id WHERE s.id = ?`,
      [Number(open.id)],
    );
    res.json(enrichShiftWithExtendedPayments(store, enriched));
  });

  app.post('/api/shifts/open', (req: Request, res: Response) => {
    const existing = getOpenShift(store);
    if (existing) {
      res.status(400).json({ error: 'A shift is already open. Please close it first.' });
      return;
    }
    const b = req.body || {};
    const cashierId = resolveUserId(store, b.cashier_id) ?? 1;
    const openingCash = round2(Number(b.opening_cash || 0));
    const shiftNo = generateSeqNo(store, 'shifts', 'shift_no', 'SH');
    const r = store.run(
      `INSERT INTO shifts (shift_no, cashier_id, opened_at, status, opening_cash, expected_cash, notes)
       VALUES (?, ?, ?, 'open', ?, ?, ?)`,
      [shiftNo, cashierId, nowIso(), openingCash, openingCash, b.notes || ''],
    );
    res.status(201).json(store.get('SELECT * FROM shifts WHERE id = ?', [r.lastInsertRowid]));
  });

  app.post('/api/shifts/:id/close', (req: Request, res: Response) => {
    try {
      const id = Number(req.params.id);
      const shift = store.get<Record<string, unknown>>('SELECT * FROM shifts WHERE id = ?', [id]);
      if (!shift) {
        res.status(404).json({ error: 'Shift not found' });
        return;
      }
      if (shift.status === 'closed') {
        res.status(400).json({ error: 'Shift already closed' });
        return;
      }

      const actualCash = round2(Number(req.body?.actual_cash ?? 0));
      const notes = String(req.body?.notes || '');

      const closed = store.transaction(() => {
        const refreshed = recalculateShiftLive(store, id) as Record<string, unknown>;
        const expectedCash = round2(Number(refreshed.expected_cash || 0));
        const variance = round2(actualCash - expectedCash);

        store.run(
          `UPDATE shifts
           SET status = 'closed', closed_at = ?, actual_cash = ?, variance = ?, notes = ?
           WHERE id = ?`,
          [nowIso(), actualCash, variance, notes, id],
        );

        // Auto-post Cash Over/Short variance entry if non-zero
        if (Math.abs(variance) >= 0.01) {
          const absVar = round2(Math.abs(variance));
          const isShortage = variance < 0;
          postJournalEntry(store, {
            entry_date: todayIso(),
            description_ar: isShortage
              ? `عجز صندوق عند إغلاق وردية ${shift.shift_no}`
              : `زيادة صندوق عند إغلاق وردية ${shift.shift_no}`,
            description_en: isShortage
              ? `Cash Drawer Shortage on Shift ${shift.shift_no} Close`
              : `Cash Drawer Overage on Shift ${shift.shift_no} Close`,
            reference_type: 'shift_close',
            reference_id: id,
            lines: isShortage
              ? [
                  { account_code: '5299', debit: absVar, credit: 0, memo: 'عجز صندوق' },
                  { account_code: '1101', debit: 0, credit: absVar, memo: `تسوية وردية ${shift.shift_no}` },
                ]
              : [
                  { account_code: '1101', debit: absVar, credit: 0, memo: `زيادة وردية ${shift.shift_no}` },
                  { account_code: '5299', debit: 0, credit: absVar, memo: 'زيادة صندوق' },
                ],
          });
        }

        logAudit(store, {
          user_id: Number(shift.cashier_id || 0) || null,
          action: 'shift_close',
          entity_type: 'shift',
          entity_id: String(shift.shift_no),
          amount: variance,
          details: `إغلاق وردية ${shift.shift_no} — الفعلي: ${actualCash} / المتوقع: ${expectedCash} / الفارق: ${variance}`,
        });

        return store.get(
          `SELECT s.*, u.name_ar AS cashier_name_ar, u.name_en AS cashier_name_en
           FROM shifts s JOIN users u ON u.id = s.cashier_id WHERE s.id = ?`,
          [id],
        );
      });

      res.json(closed);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Serve built frontend in Electron / production mode
  if (staticDistDir && fs.existsSync(staticDistDir)) {
    app.use(express.static(staticDistDir));
    app.get(/^(?!\/api).*/, (_req, res) => {
      res.sendFile(path.join(staticDistDir, 'index.html'));
    });
  }

  return app;
}
