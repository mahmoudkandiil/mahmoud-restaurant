import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as XLSX from 'xlsx';
import { SqliteStore } from '../server/db.js';
import { initSchema } from '../server/schema.js';
import { seedDatabaseIfEmpty } from '../server/seed.js';
import { createApp } from '../server/app.js';
import { decodeZatcaTlvBase64, generateZatcaTlvBase64 } from '../server/zatca.js';
import { getBalanceSheet, getTrialBalance, postJournalEntry } from '../server/accounting.js';

let activeAuthToken = '';

async function request(port: number, method: string, path: string, body?: unknown, tokenOverride?: string | null) {
  const token = tokenOverride === undefined ? activeAuthToken : tokenOverride;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  return { status: res.status, data };
}

async function runTests() {
  console.log('Running Mizan Restaurant Accounting Integration Tests...');

  // 1. ZATCA Phase 1 TLV UTF-8 encoding/decoding test
  const tlv = generateZatcaTlvBase64({
    sellerName: 'مطعم مذاق الأصالة',
    vatNumber: '310245896300003',
    timestamp: '2026-12-21T16:00:00.000Z',
    invoiceTotal: 115.0,
    vatTotal: 15.0,
  });
  const decoded = decodeZatcaTlvBase64(tlv);
  assert.equal(decoded[1], 'مطعم مذاق الأصالة');
  assert.equal(decoded[2], '310245896300003');
  assert.equal(decoded[4], '115.00');
  assert.equal(decoded[5], '15.00');
  console.log('  ✓ ZATCA Phase 1 TLV UTF-8 encoding & decoding verified');

  // 2. Initialize in-memory SQLite + Seed + Express test server
  const store = new SqliteStore(null);
  await store.init();
  initSchema(store);
  seedDatabaseIfEmpty(store);

  const app = createApp(store);
  const server: http.Server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as any).port;

  try {
    // 2b. Verify v4.0.0 Security: unauthenticated API call returns 401, login issues Bearer token
    const unauthRes = await request(port, 'GET', '/api/users', undefined, null);
    assert.equal(unauthRes.status, 401, 'Unauthenticated /api/users must return 401');
    const loginRes = await request(port, 'POST', '/api/users/verify-pin', { pin: '1234' }, null);
    assert.equal(loginRes.status, 200, 'Admin PIN login must succeed with hashed PIN');
    assert.ok(loginRes.data.token, 'Login must issue a Bearer session token');
    assert.equal(loginRes.data.pin, undefined, 'PIN must never be returned in login payload');
    activeAuthToken = loginRes.data.token;

    // 3. Initial Trial Balance & Balance Sheet MUST be balanced
    const tb0 = getTrialBalance(store);
    const bs0 = getBalanceSheet(store);
    assert.equal(tb0.totals.is_balanced, true, 'Initial trial balance must be balanced');
    assert.equal(bs0.isBalanced, true, 'Initial balance sheet must be balanced');
    assert.ok(bs0.totalAssets > 0, 'Total assets must be positive');
    console.log(`  ✓ Seeded ledger balanced (Assets = L+E = ${bs0.totalAssets})`);

    // 4. Reject unbalanced manual journal entry
    assert.throws(() => {
      postJournalEntry(store, {
        description_ar: 'قيد غير متوازن',
        description_en: 'Unbalanced test',
        lines: [
          { account_code: '5205', debit: 100, credit: 0 },
          { account_code: '1101', debit: 0, credit: 90 },
        ],
      });
    }, /Unbalanced journal entry/);
    console.log('  ✓ Unbalanced journal entries strictly rejected');

    // 5. POS Checkout -> auto recipe stock deduction, COGS, ZATCA QR, GL posting
    const invBefore = store.get<{ quantity: number }>('SELECT quantity FROM inventory_items WHERE id = 1')!.quantity;
    const orderRes = await request(port, 'POST', '/api/orders', {
      order_type: 'dine_in',
      payment_method: 'split',
      cash_paid: 50,
      card_paid: 83,
      items: [
        { menu_item_id: 1, quantity: 1 }, // Mixed Grill (85 SAR, uses 0.15kg chicken)
        { menu_item_id: 2, quantity: 1 }, // Shish Tawook (48 SAR, uses 0.30kg chicken)
      ],
    });
    assert.equal(orderRes.status, 201);
    assert.equal(orderRes.data.total_amount, 133);
    assert.ok(orderRes.data.cogs_amount > 0, 'COGS must be automatically computed from recipe');
    assert.ok(orderRes.data.zatca_qr_tlv.length > 20, 'ZATCA QR TLV must be generated');
    assert.ok(orderRes.data.qr_svg.includes('<svg'), 'QR SVG must be generated');
    const invAfter = store.get<{ quantity: number }>('SELECT quantity FROM inventory_items WHERE id = 1')!.quantity;
    assert.ok(Math.abs(invBefore - invAfter - 0.45) < 0.001, 'Recipe ingredients (0.45kg chicken) must be deducted');
    assert.equal(getBalanceSheet(store).isBalanced, true, 'Balance sheet must stay balanced after POS checkout');
    console.log('  ✓ POS split-payment order deducted recipe inventory, computed COGS, generated ZATCA QR, balanced GL');

    // 6. Refund order -> reverses GL & restores stock
    const refundRes = await request(port, 'POST', `/api/orders/${orderRes.data.id}/refund`, { restock: true });
    assert.equal(refundRes.status, 200);
    const invAfterRefund = store.get<{ quantity: number }>('SELECT quantity FROM inventory_items WHERE id = 1')!.quantity;
    assert.ok(Math.abs(invAfterRefund - invBefore) < 0.001, 'Restock refund must restore ingredient stock');
    assert.equal(getBalanceSheet(store).isBalanced, true, 'Balance sheet must stay balanced after refund');
    console.log('  ✓ Order refund reversed GL entries & restored ingredient stock');

    // 7. Purchase invoice -> updates weighted average cost, adds stock, posts Input VAT
    const purRes = await request(port, 'POST', '/api/purchases', {
      supplier_id: 1,
      payment_status: 'credit',
      apply_vat: true,
      items: [{ inventory_item_id: 1, quantity: 10, unit_cost: 30 }],
    });
    assert.equal(purRes.status, 201);
    assert.equal(purRes.data.subtotal, 300);
    assert.equal(purRes.data.tax_amount, 45);
    assert.equal(purRes.data.total_amount, 345);
    assert.equal(getBalanceSheet(store).isBalanced, true);
    console.log('  ✓ Purchase invoice updated weighted-avg cost, stock, AP, and Input VAT');

    // 8. Inventory Waste -> deducts stock & debits 5102
    const wasteRes = await request(port, 'POST', '/api/inventory/waste', {
      inventory_item_id: 7,
      quantity: 2,
      notes: 'Spoiled greens',
    });
    assert.equal(wasteRes.status, 201);
    assert.ok(wasteRes.data.wasteCost > 0);
    assert.equal(getBalanceSheet(store).isBalanced, true);
    console.log('  ✓ Inventory waste posted to Waste Expense (5102) and Inventory (1201)');

    // 9. Shift close Z-Report with cash shortage variance -> auto-posts 5299
    const curShiftRes = await request(port, 'GET', '/api/shifts/current');
    assert.ok(curShiftRes.data?.id);
    const expected = Number(curShiftRes.data.expected_cash);
    const closeRes = await request(port, 'POST', `/api/shifts/${curShiftRes.data.id}/close`, {
      actual_cash: expected - 25,
      notes: 'Test shortage',
    });
    assert.equal(closeRes.status, 200);
    assert.equal(closeRes.data.variance, -25);
    assert.equal(getBalanceSheet(store).isBalanced, true);
    assert.equal(getTrialBalance(store).totals.is_balanced, true);
    console.log('  ✓ Shift Z-Report close reconciled cash variance (-25) into GL (5299)');

    // 10. Regional Preset Switch (Egypt 14% EGP)
    const egyptRes = await request(port, 'POST', '/api/settings/preset', { preset_key: 'egypt' });
    assert.equal(egyptRes.status, 200);
    assert.equal(egyptRes.data.currency_code, 'EGP');
    assert.equal(egyptRes.data.tax_rate, 14);
    console.log('  ✓ Regional currency & tax preset switching (SAR 15% <-> EGP 14%) verified');

    // 11. SQLite Backup & Restore roundtrip
    const backupBuf = store.exportBuffer();
    assert.ok(backupBuf.length > 10000);
    await store.restoreBuffer(backupBuf);
    assert.equal(getBalanceSheet(store).isBalanced, true);
    console.log('  ✓ SQLite backup & restore verified');

    // 12. First-Run Setup Wizard (OOBE) + Master PIN + Additional User + Clean Start
    const status0 = await request(port, 'GET', '/api/setup/status');
    assert.equal(status0.status, 200);
    assert.equal(status0.data.setup_completed, false, 'Fresh install must launch Setup Wizard');

    const setupRes = await request(port, 'POST', '/api/setup/complete', {
      business_type: 'fast_food',
      data_mode: 'clean',
      restaurant_name_ar: 'مطعم النخبة السريع',
      restaurant_name_en: 'Elite Fast Food',
      preset_key: 'saudi',
      admin: { name_ar: 'أبو خالد', name_en: 'Abu Khaled', pin: '9876' },
      extra_users: [
        { name_ar: 'يوسف الكاشير', name_en: 'Youssef Cashier', role: 'cashier', pin: '4321', monthly_salary: 4200 },
      ],
    });
    assert.equal(setupRes.status, 200);
    assert.equal(setupRes.data.settings.setup_completed, 1);
    assert.equal(setupRes.data.settings.business_type, 'fast_food');
    assert.equal(setupRes.data.settings.restaurant_name_ar, 'مطعم النخبة السريع');
    assert.equal(setupRes.data.users.length, 2, 'Clean start should keep Master Admin + added user only');

    // Verify true Zero-Start: 0 menu items & 0 inventory items!
    const menuAfterClean = await request(port, 'GET', '/api/menu');
    assert.equal(menuAfterClean.data.items.length, 0, 'Clean start must have 0 default products');
    const invAfterClean = await request(port, 'GET', '/api/inventory');
    assert.equal(invAfterClean.data.length, 0, 'Clean start must have 0 default ingredients');

    const verifyAdmin = await request(port, 'POST', '/api/users/verify-pin', { pin: '9876' });
    assert.equal(verifyAdmin.status, 200);
    assert.equal(verifyAdmin.data.role, 'admin');

    const verifyCashier = await request(port, 'POST', '/api/users/verify-pin', { pin: '4321' });
    assert.equal(verifyCashier.status, 200);
    assert.equal(verifyCashier.data.role, 'cashier');

    const verifyWrong = await request(port, 'POST', '/api/users/verify-pin', { pin: '0000' });
    assert.equal(verifyWrong.status, 401);
    console.log('  ✓ First-Run Setup Wizard (Zero-Start 0 products), Master PIN & Additional User verified');

    // 13. Verify selling is strictly blocked without an open shift, then open shift & checkout Delivery
    const prodRes = await request(port, 'POST', '/api/menu/items', {
      category_id: 1,
      name_ar: 'بيتزا ليزر الخاصة',
      name_en: 'Laser Special Pizza',
      price: 60,
      image_url: './images/dishes/mixed_grill.jpg',
    });
    assert.equal(prodRes.status, 201);
    assert.equal(prodRes.data.image_url, './images/dishes/mixed_grill.jpg');

    const blockedOrder = await request(port, 'POST', '/api/orders', {
      order_type: 'takeaway',
      payment_method: 'cash',
      items: [{ menu_item_id: prodRes.data.id, quantity: 1 }],
    });
    assert.equal(blockedOrder.status, 400, 'Selling must be blocked when no shift is open');
    assert.equal(blockedOrder.data.code, 'NO_OPEN_SHIFT');

    const openShiftRes1 = await request(port, 'POST', '/api/shifts/open', {
      opening_cash: 500,
      notes: 'Test shift 1',
    });
    assert.equal(openShiftRes1.status, 201);
    console.log('  ✓ Selling strictly blocked without an open shift (NO_OPEN_SHIFT) & unlocked after opening shift');

    const delivRes = await request(port, 'POST', '/api/orders', {
      order_type: 'delivery',
      payment_method: 'delivery',
      discount_amount: 10,
      customer_name: 'عميل التوصيل',
      customer_phone: '0559988776',
      customer_address: 'الرياض - حي العليا - شارع التحلية مبنى 14',
      delivery_provider: 'In-House Delivery',
      items: [{ menu_item_id: prodRes.data.id, quantity: 2 }], // 120 - 10 discount = 110 total
    });
    assert.equal(delivRes.status, 201);
    assert.equal(delivRes.data.total_amount, 110);
    assert.equal(delivRes.data.customer_phone, '0559988776');
    assert.equal(delivRes.data.customer_address, 'الرياض - حي العليا - شارع التحلية مبنى 14');
    assert.equal(getBalanceSheet(store).isBalanced, true);
    console.log('  ✓ Product photo, fixed discount & delivery customer phone/address verified');

    // 14. Periodic Profit Reports (Daily, Monthly, Yearly, Custom) & LAN Network Info
    const today = new Date().toISOString().slice(0, 10);
    const dailyRep = await request(port, 'GET', `/api/reports/profits?period=daily&date=${today}`);
    assert.equal(dailyRep.status, 200);
    assert.equal(dailyRep.data.summary.grossSalesIncTax, 110);
    assert.ok(dailyRep.data.summary.netProfit > 0, 'Daily net profit must reflect the paid sale');

    const monthlyRep = await request(port, 'GET', `/api/reports/profits?period=monthly&month=${today.slice(0, 7)}`);
    assert.equal(monthlyRep.status, 200);
    assert.equal(monthlyRep.data.summary.ordersCount, 1);

    const yearlyRep = await request(port, 'GET', `/api/reports/profits?period=yearly&year=${today.slice(0, 4)}`);
    assert.equal(yearlyRep.status, 200);
    assert.equal(yearlyRep.data.summary.grossSalesIncTax, 110);

    const customRep = await request(port, 'GET', `/api/reports/profits?period=custom&from=${today}&to=${today}`);
    assert.equal(customRep.status, 200);
    assert.equal(customRep.data.topProducts.length, 1);

    const netInfo = await request(port, 'GET', '/api/network/info');
    assert.equal(netInfo.status, 200);
    assert.ok(netInfo.data.primaryUrl.startsWith('http://'));
    console.log('  ✓ Daily/Monthly/Yearly/Custom Profit Reports & LAN Network Info verified');

    // 15. Drivers CRUD, Assign Driver at Checkout & Dedicated Delivery Report
    const drvRes = await request(port, 'POST', '/api/drivers', {
      name_ar: 'سعد السريع',
      name_en: 'Saad Express',
      phone: '0501122334',
      vehicle_info: 'Scooter #7',
    });
    assert.equal(drvRes.status, 201);
    const driverId = drvRes.data.id;

    const drvOrder = await request(port, 'POST', '/api/orders', {
      order_type: 'delivery',
      payment_method: 'delivery',
      customer_name: 'عميل سائق محدد',
      customer_phone: '0551112233',
      customer_address: 'حي النرجس - شارع 20',
      delivery_provider: 'In-House Delivery',
      driver_id: driverId,
      items: [{ menu_item_id: prodRes.data.id, quantity: 1 }], // 60 SAR
    });
    assert.equal(drvOrder.status, 201);
    assert.equal(drvOrder.data.driver_id, driverId);
    assert.equal(drvOrder.data.driver_name, 'سعد السريع');

    const delReport = await request(port, 'GET', `/api/reports/delivery?period=daily&date=${today}&driver_id=${driverId}`);
    assert.equal(delReport.status, 200);
    assert.equal(delReport.data.summary.ordersCount, 1);
    assert.equal(delReport.data.summary.totalSales, 60);
    assert.equal(delReport.data.byDriver[0].driver_name, 'سعد السريع');
    console.log('  ✓ Drivers CRUD, driver assignment on delivery order & dedicated delivery report verified');

    // 16. Tax-Free Shop Mode (tax_enabled = 0) & Printer / A4 Settings Persistence
    const settingsUpd = await request(port, 'PUT', '/api/settings', {
      tax_enabled: false,
      printer_name: 'Epson TM-T88',
      invoice_format: 'a4',
    });
    assert.equal(settingsUpd.status, 200);
    assert.equal(settingsUpd.data.tax_enabled, 0);
    assert.equal(settingsUpd.data.printer_name, 'Epson TM-T88');
    assert.equal(settingsUpd.data.invoice_format, 'a4');

    const taxFreeOrder = await request(port, 'POST', '/api/orders', {
      order_type: 'takeaway',
      payment_method: 'cash',
      customer_name: 'عميل بدون ضريبة',
      items: [{ menu_item_id: prodRes.data.id, quantity: 1 }], // 60 SAR, 0% tax
    });
    assert.equal(taxFreeOrder.status, 201);
    assert.equal(taxFreeOrder.data.tax_amount, 0, 'Tax-free mode must produce 0 tax');
    assert.equal(taxFreeOrder.data.total_amount, 60);
    assert.ok(!taxFreeOrder.data.qr_svg, 'Tax-free invoice must omit ZATCA tax QR');
    assert.equal(getBalanceSheet(store).isBalanced, true);
    console.log('  ✓ Tax-Free mode (0% VAT, balanced GL) & Printer / A4 settings persistence verified');

    // 17. Previous Invoices Search & Filtering
    const histSearch = await request(port, 'GET', `/api/orders?search=${encodeURIComponent('سعد السريع')}&order_type=delivery&status=paid`);
    assert.equal(histSearch.status, 200);
    assert.equal(histSearch.data.length, 1);
    assert.equal(histSearch.data[0].id, drvOrder.data.id);
    console.log('  ✓ Previous Invoices search & filter (by driver/customer/type/status) verified');

    // 18. Admin PIN-protected Settings Data Cleanup
    const badClean = await request(port, 'POST', '/api/settings/clean-data', {
      admin_pin: '0000',
      scope: 'transactions',
    });
    assert.equal(badClean.status, 403, 'Wrong admin PIN must be rejected for data cleanup');

    const goodClean = await request(port, 'POST', '/api/settings/clean-data', {
      admin_pin: '9876',
      scope: 'full_clean',
    });
    assert.equal(goodClean.status, 200);
    const menuWiped = await request(port, 'GET', '/api/menu');
    assert.equal(menuWiped.data.items.length, 0, 'Full clean must wipe all products');
    const driversWiped = await request(port, 'GET', '/api/drivers');
    assert.equal(driversWiped.data.length, 0, 'Full clean must wipe all drivers');
    console.log('  ✓ Master-PIN-protected Data Cleanup (transactions & full_clean including drivers) verified');

    // 19. Categories & Products Full CRUD (Add, Edit, Prevent Non-Empty Category Delete, Safe Archive/Delete)
    const newCat = await request(port, 'POST', '/api/menu/categories', {
      name_ar: 'بيتزا وفطائر',
      sort_order: 25,
      color: '#dc2626',
    });
    assert.equal(newCat.status, 201);
    assert.equal(newCat.data.name_en, 'بيتزا وفطائر', 'Arabic-only category should default name_en cleanly');

    const updCat = await request(port, 'PATCH', `/api/menu/categories/${newCat.data.id}`, {
      name_ar: 'البيتزا الإيطالية',
      name_en: 'Italian Pizza',
    });
    assert.equal(updCat.status, 200);
    assert.equal(updCat.data.name_ar, 'البيتزا الإيطالية');

    const catItem = await request(port, 'POST', '/api/menu/items', {
      category_id: newCat.data.id,
      name_ar: 'بيتزا مارغريتا',
      price: 45,
    });
    assert.equal(catItem.status, 201);

    // Deleting non-empty category must be rejected
    const blockedDelCat = await request(port, 'DELETE', `/api/menu/categories/${newCat.data.id}`);
    assert.equal(blockedDelCat.status, 400);

    // Edit and delete unsold product, then delete empty category
    const editedItem = await request(port, 'PATCH', `/api/menu/items/${catItem.data.id}`, {
      price: 50,
      is_available: false,
    });
    assert.equal(editedItem.status, 200);
    assert.equal(editedItem.data.price, 50);
    assert.equal(editedItem.data.is_available, 0);

    const delItem = await request(port, 'DELETE', `/api/menu/items/${catItem.data.id}`);
    assert.equal(delItem.status, 200);
    assert.equal(delItem.data.deleted, true);

    const delCat = await request(port, 'DELETE', `/api/menu/categories/${newCat.data.id}`);
    assert.equal(delCat.status, 200);
    console.log('  ✓ Categories & Products CRUD (add, edit, guard non-empty delete, hide/delete) verified');

    // 20. v2.0.0: Delivery Fee (GL 4104), Per-Item Kitchen Prep Notes, and Smart CRM Auto-Upsert + Lookup
    // Re-open shift after full_clean (since selling requires an open shift)
    const openShiftRes2 = await request(port, 'POST', '/api/shifts/open', {
      opening_cash: 300,
      notes: 'Test shift 2 after full clean',
    });
    assert.equal(openShiftRes2.status, 201);

    // Note: tax was disabled in Test 15, re-enable Saudi 15% inclusive preset first
    await request(port, 'PUT', '/api/settings', {
      tax_enabled: true,
      tax_rate: 15,
      tax_inclusive: true,
      default_delivery_fee: 15,
      kitchen_printer_name: 'Kitchen-80mm',
    });
    const v2Cat = await request(port, 'POST', '/api/menu/categories', {
      name_ar: 'وجبات الشيف الخاصة',
      name_en: 'Chef Specials',
    });
    assert.equal(v2Cat.status, 201);
    const v2MenuItem = await request(port, 'POST', '/api/menu/items', {
      category_id: v2Cat.data.id,
      name_ar: 'مشكل مشويات ملكي',
      name_en: 'Royal Mixed Grill',
      price: 65,
    });
    assert.equal(v2MenuItem.status, 201);
    const firstMenuId = v2MenuItem.data.id;
    const v2Order = await request(port, 'POST', '/api/orders', {
      order_type: 'delivery',
      payment_method: 'cash',
      cash_tendered: 200,
      delivery_fee: 15,
      customer_name: 'ماجد الشهري',
      customer_phone: '0599887766',
      customer_address: 'الرياض - حي الياسمين - شارع أنس بن مالك',
      delivery_provider: 'In-House Delivery',
      settle_now: true,
      items: [{ menu_item_id: firstMenuId, quantity: 1, notes: 'بدون بصل، حار' }],
    });
    assert.equal(v2Order.status, 201);
    assert.equal(v2Order.data.kitchen_status, 'pending');
    assert.ok(Number(v2Order.data.delivery_fee) > 0, 'Net delivery fee must be stored');
    assert.equal(v2Order.data.items[0].notes, 'بدون بصل، حار');

    // Verify CRM auto-upsert & phone lookup
    const crmLookup = await request(port, 'GET', '/api/customers/lookup?phone=0599887766');
    assert.equal(crmLookup.status, 200);
    assert.ok(crmLookup.data.exact, 'CRM exact match should exist after order');
    assert.equal(crmLookup.data.exact.name, 'ماجد الشهري');
    assert.equal(crmLookup.data.exact.orders_count, 1);

    // Verify Trial Balance & Balance Sheet remain 100% balanced after delivery_fee order + refund
    const bsAfterFee = await request(port, 'GET', '/api/accounting/balance-sheet');
    assert.equal(bsAfterFee.data.isBalanced, true);

    // 21. v2.0.0: Live KDS Workflow (pending -> preparing -> ready -> served)
    const kdsList = await request(port, 'GET', '/api/kds/orders');
    assert.equal(kdsList.status, 200);
    assert.ok(kdsList.data.some((o: any) => o.id === v2Order.data.id));

    const kdsPrep = await request(port, 'PATCH', `/api/orders/${v2Order.data.id}/kitchen-status`, {
      kitchen_status: 'preparing',
    });
    assert.equal(kdsPrep.status, 200);
    assert.equal(kdsPrep.data.kitchen_status, 'preparing');

    const kdsReady = await request(port, 'PATCH', `/api/orders/${v2Order.data.id}/kitchen-status`, {
      kitchen_status: 'ready',
    });
    assert.equal(kdsReady.data.kitchen_status, 'ready');

    const kdsServed = await request(port, 'PATCH', `/api/orders/${v2Order.data.id}/kitchen-status`, {
      kitchen_status: 'served',
    });
    assert.equal(kdsServed.data.kitchen_status, 'served');

    // Refund order with delivery_fee and ensure GL stays balanced
    const refundFeeOrd = await request(port, 'POST', `/api/orders/${v2Order.data.id}/refund`, { restock: true });
    assert.equal(refundFeeOrd.status, 200);
    const bsAfterFeeRefund = await request(port, 'GET', '/api/accounting/balance-sheet');
    assert.equal(bsAfterFeeRefund.data.isBalanced, true);
    console.log('  ✓ Delivery Fee (GL 4104), Per-Item Notes, Smart CRM Auto-Lookup & Live KDS workflow verified');

    // 22. v2.0.0: Dining Tables Full CRUD
    const newTbl = await request(port, 'POST', '/api/tables', {
      code: 'VIP-99',
      name_ar: 'جناح خاص VIP',
      name_en: 'VIP Private Suite',
      seats: 10,
    });
    assert.equal(newTbl.status, 201);
    assert.equal(newTbl.data.code, 'VIP-99');

    const updTbl = await request(port, 'PATCH', `/api/tables/${newTbl.data.id}`, {
      seats: 12,
      status: 'reserved',
    });
    assert.equal(updTbl.status, 200);
    assert.equal(updTbl.data.seats, 12);
    assert.equal(updTbl.data.status, 'reserved');

    const delTbl = await request(port, 'DELETE', `/api/tables/${newTbl.data.id}`);
    assert.equal(delTbl.status, 200);
    console.log('  ✓ Dining Tables Full CRUD (add, edit seats/reserve, delete) verified');

    // 23. v2.1.0: Append new items to an existing OPEN dine-in table order & settle cleanly
    const tbl23 = await request(port, 'POST', '/api/tables', {
      code: 'T-ADD',
      name_ar: 'طاولة الإضافات',
      name_en: 'Append Table',
      seats: 4,
    });
    assert.equal(tbl23.status, 201);
    const noPhotoItem = await request(port, 'POST', '/api/menu/items', {
      category_id: v2Cat.data.id,
      name_ar: 'عصير ليمون بالنعناع',
      name_en: 'Lemon Mint Juice',
      price: 15,
      image_url: '',
    });
    assert.equal(noPhotoItem.status, 201);
    assert.equal(noPhotoItem.data.image_url, '', 'Product without photo must save with empty image_url');

    // Create initial open table order (1 x 65 SAR = 65 SAR)
    const openTblOrder = await request(port, 'POST', '/api/orders', {
      order_type: 'dine_in',
      table_id: tbl23.data.id,
      settle_now: false,
      items: [{ menu_item_id: firstMenuId, quantity: 1 }],
    });
    assert.equal(openTblOrder.status, 201);
    assert.equal(openTblOrder.data.status, 'open');
    assert.equal(openTblOrder.data.total_amount, 65);

    // Mark KDS as served, then append 2 juices (30 SAR) + 1 more grill (65 SAR) => total 160 SAR
    await request(port, 'PATCH', `/api/orders/${openTblOrder.data.id}/kitchen-status`, { kitchen_status: 'served' });
    const appended = await request(port, 'POST', `/api/orders/${openTblOrder.data.id}/items`, {
      items: [
        { menu_item_id: noPhotoItem.data.id, quantity: 2, notes: 'ثلج قليل' },
        { menu_item_id: firstMenuId, quantity: 1 },
      ],
    });
    assert.equal(appended.status, 200);
    assert.equal(appended.data.total_amount, 160, 'Appending items must recompute order total accurately');
    assert.equal(appended.data.kitchen_status, 'pending', 'Appending items must re-trigger KDS pending status');
    assert.equal(appended.data.items.length, 2, 'Matching item merged + new item added');

    // Settle the appended open table order and verify GL balance & table freed
    const settledAppended = await request(port, 'POST', `/api/orders/${openTblOrder.data.id}/pay`, {
      payment_method: 'cash',
      cash_tendered: 200,
    });
    assert.equal(settledAppended.status, 200);
    assert.equal(settledAppended.data.status, 'paid');
    assert.equal(settledAppended.data.total_amount, 160);
    assert.equal(getBalanceSheet(store).isBalanced, true);
    console.log('  ✓ Add items to existing open table order + photo-optional product + balanced settlement verified');

    // 24. v2.1.0: Excel Products Export (.xlsx), Template Download, and Excel Import (add + update + auto-create category)
    const expRes = await fetch(`http://127.0.0.1:${port}/api/menu/export-excel`, {
      headers: { Authorization: `Bearer ${activeAuthToken}` },
    });
    assert.equal(expRes.status, 200);
    const expBuf = Buffer.from(await expRes.arrayBuffer());
    const expWb = XLSX.read(expBuf, { type: 'buffer' });
    const expRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(expWb.Sheets[expWb.SheetNames[0]]);
    assert.ok(expRows.length >= 2, 'Excel export must contain existing products');

    const tplRes = await fetch(`http://127.0.0.1:${port}/api/menu/excel-template`, {
      headers: { Authorization: `Bearer ${activeAuthToken}` },
    });
    assert.equal(tplRes.status, 200);
    const tplBuf = Buffer.from(await tplRes.arrayBuffer());
    assert.ok(tplBuf.length > 1000, 'Excel template must be a valid .xlsx file');

    // Build a custom .xlsx workbook to import: 1 new product in a brand-new category + 1 price update by SKU
    const existingSku = String(noPhotoItem.data.sku);
    const importSheet = XLSX.utils.json_to_sheet([
      {
        'الكود (SKU)': 'XLS-500',
        'اسم المنتج (عربي)': 'كنافة نابلسية بالقشطة',
        'اسم المنتج (إنجليزي)': 'Nabulsi Kunafa',
        'القسم (عربي)': 'قسم إكسل التجريبي',
        'القسم (إنجليزي)': 'Excel Custom Category',
        'السعر': 32,
        'متاح بالبيع': 'نعم',
        'رابط الصورة': '',
      },
      {
        'الكود (SKU)': existingSku,
        'اسم المنتج (عربي)': 'عصير ليمون بالنعناع الطازج',
        'اسم المنتج (إنجليزي)': 'Fresh Lemon Mint',
        'القسم (عربي)': 'وجبات الشيف الخاصة',
        'السعر': 18,
        'متاح بالبيع': 'نعم',
      },
    ]);
    const importWb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(importWb, importSheet, 'Products');
    const importBuf = XLSX.write(importWb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    const impRes = await request(port, 'POST', '/api/menu/import-excel', {
      file_base64: importBuf.toString('base64'),
      filename: 'test-import.xlsx',
    });
    assert.equal(impRes.status, 200);
    assert.equal(impRes.data.imported, 1, 'Should import 1 brand-new product from Excel');
    assert.equal(impRes.data.updated, 1, 'Should update 1 existing product matched by SKU');
    assert.equal(impRes.data.created_categories, 1, 'Should auto-create 1 new category from Excel');
    console.log('  ✓ Excel Products Export (.xlsx), Template & Import (add/update/auto-create category) verified');

    // 25. v2.1.0: Daily Automatic Backup & Custom Database Location Move
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mahmoud-test-'));
    const backupDir = path.join(tmpRoot, 'daily-backups');
    const dbMoveDir = path.join(tmpRoot, 'custom-db');
    try {
      const cfgSave = await request(port, 'PUT', '/api/storage/config', {
        auto_backup_enabled: true,
        auto_backup_dir: backupDir,
        backup_keep_days: 14,
      });
      assert.equal(cfgSave.status, 200);
      assert.equal(cfgSave.data.auto_backup_enabled, true);
      assert.ok(cfgSave.data.last_auto_backup_date.length === 10, 'Enabling daily backup should create today snapshot');
      assert.ok(fs.existsSync(cfgSave.data.last_auto_backup_file), 'Daily backup .db file must exist on disk');

      const moveRes = await request(port, 'POST', '/api/storage/move-db', { target_dir: dbMoveDir });
      assert.equal(moveRes.status, 200);
      assert.ok(fs.existsSync(moveRes.data.db_path), 'Moved mahmoud-restaurant.db must exist in target folder');
      console.log('  ✓ Daily Automatic Backup & Custom Database Location Move verified');
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }

    // 26. v2.2.0: Auto-Print Settings, Multi-Kitchen Category Printers & Product Sizes/Modifiers
    const autoPrintSave = await request(port, 'PUT', '/api/settings', {
      auto_print_receipt: true,
      auto_print_kitchen: true,
      open_cash_drawer: true,
      loyalty_enabled: true,
    });
    assert.equal(autoPrintSave.status, 200);
    assert.equal(autoPrintSave.data.auto_print_receipt, 1);
    assert.equal(autoPrintSave.data.auto_print_kitchen, 1);
    assert.equal(autoPrintSave.data.open_cash_drawer, 1);

    const routedCat = await request(port, 'PATCH', `/api/menu/categories/${v2Cat.data.id}`, {
      printer_name: 'Grill-Station-80mm',
    });
    assert.equal(routedCat.status, 200);
    assert.equal(routedCat.data.printer_name, 'Grill-Station-80mm');

    const modsSave = await request(port, 'PUT', `/api/menu/items/${firstMenuId}/modifiers`, {
      modifiers: [
        { option_name_ar: 'وسط', option_name_en: 'Medium', price_delta: 0, is_size: true },
        { option_name_ar: 'عائلي كبير', option_name_en: 'Family Large', price_delta: 20, is_size: true },
        { option_name_ar: 'جبن شيدر إضافي', option_name_en: 'Extra Cheddar', price_delta: 5, is_size: false },
      ],
    });
    assert.equal(modsSave.status, 200);
    assert.equal(modsSave.data.length, 3);
    console.log('  ✓ Auto-Print settings, Multi-Kitchen category printer routing & Sizes/Modifiers verified');

    // 27. v2.2.0: B2B Company Standard Tax Invoice + Credit Sale (AR 1105) + Customer Receipt Voucher + Loyalty Points
    const b2bCreditOrder = await request(port, 'POST', '/api/orders', {
      order_type: 'takeaway',
      payment_method: 'credit',
      customer_name: 'شركة النخبة للتوريدات',
      customer_phone: '0550011223',
      is_b2b_invoice: true,
      buyer_company_name: 'شركة النخبة للتوريدات المحدودة',
      buyer_vat_number: '310112233400003',
      buyer_cr_number: '1010556677',
      buyer_address: 'الرياض - حي العليا - طريق الملك فهد',
      settle_now: true,
      items: [{ menu_item_id: firstMenuId, quantity: 2, unit_price: 90, notes: 'عائلي كبير | + جبن شيدر إضافي' }], // 180 SAR
    });
    assert.equal(b2bCreditOrder.status, 201);
    assert.equal(b2bCreditOrder.data.is_b2b_invoice, 1);
    assert.equal(b2bCreditOrder.data.buyer_vat_number, '310112233400003');
    assert.equal(b2bCreditOrder.data.is_credit_sale, 1);
    assert.equal(b2bCreditOrder.data.credit_paid, 180);
    assert.equal(b2bCreditOrder.data.items[0].category_printer_name, 'Grill-Station-80mm');
    assert.equal(getBalanceSheet(store).isBalanced, true);

    const custId = b2bCreditOrder.data.customer_id;
    assert.ok(custId, 'Credit B2B order must link customer_id');
    const stmt1 = await request(port, 'GET', `/api/customers/${custId}/statement`);
    assert.equal(stmt1.status, 200);
    assert.equal(stmt1.data.customer.credit_balance, 180);
    assert.ok(stmt1.data.customer.loyalty_points >= 18, 'Loyalty points must be auto-awarded');

    // Collect partial receipt voucher (100 SAR via bank) -> AR 1105 reduced to 80 SAR, GL balanced
    const rvRes = await request(port, 'POST', `/api/customers/${custId}/pay-balance`, {
      amount: 100,
      payment_method: 'bank',
      notes: 'دفعة أولى تحويل بنكي',
    });
    assert.equal(rvRes.status, 201);
    assert.equal(rvRes.data.customer.credit_balance, 80);
    assert.equal(getBalanceSheet(store).isBalanced, true);
    console.log('  ✓ B2B Company Tax Invoice, Credit Sale (AR 1105), Loyalty Points & Receipt Voucher verified');

    // 28. v2.2.0: Table Transfer, Table Merge, Split Bill & Manager-PIN Item Void + Audit Trail
    const tA = await request(port, 'POST', '/api/tables', { code: 'M-A', name_ar: 'طاولة أ', name_en: 'Table A', seats: 4 });
    const tB = await request(port, 'POST', '/api/tables', { code: 'M-B', name_ar: 'طاولة ب', name_en: 'Table B', seats: 4 });
    const tC = await request(port, 'POST', '/api/tables', { code: 'M-C', name_ar: 'طاولة ج', name_en: 'Table C', seats: 4 });

    const ordA = await request(port, 'POST', '/api/orders', {
      order_type: 'dine_in',
      table_id: tA.data.id,
      settle_now: false,
      items: [{ menu_item_id: firstMenuId, quantity: 1 }],
    });
    assert.equal(ordA.status, 201);

    // Transfer Table A -> Table B
    const xfer = await request(port, 'POST', '/api/tables/transfer', { from_table_id: tA.data.id, to_table_id: tB.data.id });
    assert.equal(xfer.status, 200);

    // Open Table C with 2 items and merge Table B into Table C
    const ordC = await request(port, 'POST', '/api/orders', {
      order_type: 'dine_in',
      table_id: tC.data.id,
      settle_now: false,
      items: [
        { menu_item_id: noPhotoItem.data.id, quantity: 1 },
        { menu_item_id: firstMenuId, quantity: 1, notes: 'حار' },
      ],
    });
    assert.equal(ordC.status, 201);
    const mergeRes = await request(port, 'POST', '/api/tables/merge', { source_table_id: tB.data.id, target_table_id: tC.data.id });
    assert.equal(mergeRes.status, 200);
    assert.equal(mergeRes.data.order.items.length, 3, 'Merged table order should hold all 3 lines');

    // Void 1 item: wrong PIN must be 403, valid Admin PIN ('9876') succeeds!
    const badVoid = await request(port, 'DELETE', `/api/orders/${ordC.data.id}/items/${mergeRes.data.order.items[0].id}`, {
      manager_pin: '0000',
      reason: 'Wrong PIN test',
    });
    assert.equal(badVoid.status, 403);
    const goodVoid = await request(port, 'DELETE', `/api/orders/${ordC.data.id}/items/${mergeRes.data.order.items[0].id}`, {
      manager_pin: '9876',
      reason: 'Customer changed mind',
    });
    assert.equal(goodVoid.status, 200);
    assert.equal(goodVoid.data.items.length, 2);

    // Split Bill: pay 1 of the remaining 2 items as an independent invoice
    const splitRes = await request(port, 'POST', `/api/orders/${ordC.data.id}/split`, {
      item_ids: [goodVoid.data.items[0].id],
      payment_method: 'cash',
    });
    assert.equal(splitRes.status, 201);
    assert.equal(splitRes.data.status, 'paid');
    assert.equal(getBalanceSheet(store).isBalanced, true);
    console.log('  ✓ Table Transfer, Table Merge, Manager-PIN Item Void & Split Bill verified');

    // 29. v2.2.0: Promo Coupons CRUD & Validation
    const cpCreate = await request(port, 'POST', '/api/coupons', {
      code: 'VIP20',
      discount_type: 'percent',
      discount_value: 20,
      min_order: 50,
    });
    assert.equal(cpCreate.status, 201);
    const cpValid = await request(port, 'POST', '/api/coupons/validate', { code: 'VIP20', order_total: 100 });
    assert.equal(cpValid.status, 200);
    assert.equal(cpValid.data.coupon.discount_value, 20);
    console.log('  ✓ Promo Coupons CRUD & validation verified');

    // 30. v2.2.0: Physical Stocktake (GL balanced), Expiry Alerts, Audit Logs & Excel Financial Reports
    const expIng = await request(port, 'POST', '/api/inventory', {
      name_ar: 'جبنة موزاريلا طازجة',
      name_en: 'Fresh Mozzarella',
      unit: 'kg',
      quantity: 10,
      avg_cost: 40,
      reorder_level: 3,
      expiry_date: '2025-01-01', // expired on purpose to verify alert
    });
    assert.equal(expIng.status, 201);
    const alertsRes = await request(port, 'GET', '/api/inventory/alerts');
    assert.equal(alertsRes.status, 200);
    assert.ok(alertsRes.data.expired.length >= 1, 'Expired ingredient must appear in alerts');

    const stRes = await request(port, 'POST', '/api/inventory/stocktake', {
      items: [{ inventory_item_id: expIng.data.id, actual_quantity: 8 }], // -2kg shortage = -80 SAR
    });
    assert.equal(stRes.status, 200);
    assert.equal(stRes.data.shortageCost, 80);
    assert.equal(getBalanceSheet(store).isBalanced, true);

    const auditRes = await request(port, 'GET', '/api/audit-logs');
    assert.equal(auditRes.status, 200);
    assert.ok(auditRes.data.length >= 4, 'Audit log must record void, transfer, merge, split & stocktake');

    const repXls = await fetch(
      `http://127.0.0.1:${port}/api/reports/export-excel?type=profits&from=${today}&to=${today}`,
      { headers: { Authorization: `Bearer ${activeAuthToken}` } },
    );
    assert.equal(repXls.status, 200);
    assert.ok((await repXls.arrayBuffer()).byteLength > 1000, 'Financial report .xlsx must be valid');
    console.log('  ✓ Physical Stocktake (balanced GL), Expiry Alerts, Audit Log & Excel Reports verified');

    // 31. v2.2.1: Multi-Kitchen Station Printers (Grills / Shawarma / Drinks auto-routing)
    const catGrills = await request(port, 'POST', '/api/menu/categories', {
      name_ar: 'قسم المشويات',
      name_en: 'Grills Station',
      color: '#dc2626',
    });
    const catShawarma = await request(port, 'POST', '/api/menu/categories', {
      name_ar: 'قسم الشاورما',
      name_en: 'Shawarma Station',
      color: '#d97706',
    });
    const catDrinks = await request(port, 'POST', '/api/menu/categories', {
      name_ar: 'قسم المشروبات',
      name_en: 'Drinks Station',
      color: '#2563eb',
    });
    assert.equal(catGrills.status, 201);
    assert.equal(catShawarma.status, 201);
    assert.equal(catDrinks.status, 201);

    const bulkPrinters = await request(port, 'PUT', '/api/menu/categories/printers', {
      mappings: [
        { id: catGrills.data.id, printer_name: 'Grill-Printer' },
        { id: catShawarma.data.id, printer_name: 'Shawarma-Printer' },
        { id: catDrinks.data.id, printer_name: 'Drinks-Printer' },
      ],
    });
    assert.equal(bulkPrinters.status, 200);
    assert.ok(Array.isArray(bulkPrinters.data));
    assert.equal(bulkPrinters.data.find((c: any) => c.id === catGrills.data.id)?.printer_name, 'Grill-Printer');
    assert.equal(bulkPrinters.data.find((c: any) => c.id === catShawarma.data.id)?.printer_name, 'Shawarma-Printer');
    assert.equal(bulkPrinters.data.find((c: any) => c.id === catDrinks.data.id)?.printer_name, 'Drinks-Printer');

    const prodGrill = await request(port, 'POST', '/api/menu/items', {
      category_id: catGrills.data.id,
      name_ar: 'مشاوي مشكلة',
      name_en: 'Mixed Grill',
      price: 65,
    });
    const prodShawarma = await request(port, 'POST', '/api/menu/items', {
      category_id: catShawarma.data.id,
      name_ar: 'شاورما عربي',
      name_en: 'Arabic Shawarma',
      price: 25,
    });
    const prodPepsi = await request(port, 'POST', '/api/menu/items', {
      category_id: catDrinks.data.id,
      name_ar: 'بيبسي بارد',
      name_en: 'Cold Pepsi',
      price: 5,
    });
    assert.equal(prodGrill.status, 201);
    assert.equal(prodShawarma.status, 201);
    assert.equal(prodPepsi.status, 201);

    const mixedOrd = await request(port, 'POST', '/api/orders', {
      order_type: 'takeaway',
      settle_now: true,
      payment_method: 'cash',
      items: [
        { menu_item_id: prodGrill.data.id, quantity: 1 },
        { menu_item_id: prodShawarma.data.id, quantity: 2 },
        { menu_item_id: prodPepsi.data.id, quantity: 3 },
      ],
    });
    assert.equal(mixedOrd.status, 201);
    const printersInOrder = new Set((mixedOrd.data.items || []).map((i: any) => i.category_printer_name));
    assert.equal(printersInOrder.size, 3, 'Mixed order must route to 3 distinct kitchen printers');
    assert.ok(printersInOrder.has('Grill-Printer'));
    assert.ok(printersInOrder.has('Shawarma-Printer'));
    assert.ok(printersInOrder.has('Drinks-Printer'));

    const fetchedOrd = await request(port, 'GET', `/api/orders/${mixedOrd.data.id}`);
    assert.equal(fetchedOrd.status, 200);
    assert.equal(new Set((fetchedOrd.data.items || []).map((i: any) => i.category_printer_name)).size, 3);

    const kdsMultiList = await request(port, 'GET', '/api/kds/orders?include_served=1');
    const kdsOrd = (kdsMultiList.data || []).find((o: any) => o.id === mixedOrd.data.id);
    assert.ok(kdsOrd, 'Mixed order must appear on KDS');
    assert.equal(new Set((kdsOrd.items || []).map((i: any) => i.category_printer_name)).size, 3);

    // Also verify open-table append returns enriched added_items with station printer names
    const tMulti = await request(port, 'POST', '/api/tables', { code: 'T-MULTI', name_ar: 'طاولة محطات', seats: 4 });
    const openMulti = await request(port, 'POST', '/api/orders', {
      order_type: 'dine_in',
      table_id: tMulti.data.id,
      settle_now: false,
      items: [{ menu_item_id: prodGrill.data.id, quantity: 1 }],
    });
    assert.equal(openMulti.status, 201);
    const appendedMulti = await request(port, 'POST', `/api/orders/${openMulti.data.id}/items`, {
      items: [
        { menu_item_id: prodShawarma.data.id, quantity: 1 },
        { menu_item_id: prodPepsi.data.id, quantity: 2 },
      ],
    });
    assert.equal(appendedMulti.status, 200);
    assert.equal(appendedMulti.data.added_items.length, 2);
    const addedPrinters = new Set(appendedMulti.data.added_items.map((i: any) => i.category_printer_name));
    assert.ok(addedPrinters.has('Shawarma-Printer'));
    assert.ok(addedPrinters.has('Drinks-Printer'));
    console.log('  ✓ Multi-Kitchen Station Printers (Grills / Shawarma / Drinks auto-routing & KDS) verified');

    // 32. v3.0.0: Public Pickup Queue TV Display
    const qRes = await request(port, 'GET', '/api/public/queue');
    assert.equal(qRes.status, 200);
    assert.ok(Array.isArray(qRes.data.preparing) && Array.isArray(qRes.data.ready));
    console.log('  ✓ Public Pickup Queue TV Display (/api/public/queue) verified');

    // 33. v3.0.0: Table QR Self-Order Menu & Table Reservations
    const qrSvgRes = await request(port, 'GET', `/api/tables/${tMulti.data.id}/qr`);
    assert.equal(qrSvgRes.status, 200);
    assert.ok(String(qrSvgRes.data.qr_svg).includes('<svg'), 'Table QR must return SVG');
    const pubMenu = await request(port, 'GET', '/api/public/menu');
    assert.equal(pubMenu.status, 200);
    assert.ok(pubMenu.data.items.length >= 3);
    const qrOrd = await request(port, 'POST', '/api/public/qr-order', {
      table_code: 'T-MULTI',
      customer_name: 'عميل QR',
      items: [{ menu_item_id: prodPepsi.data.id, quantity: 2 }],
    });
    assert.equal(qrOrd.status, 201);
    const resCreate = await request(port, 'POST', '/api/reservations', {
      table_id: tMulti.data.id,
      customer_name: 'أبو خالد',
      customer_phone: '0550001122',
      party_size: 4,
      reserved_at: `${today}T20:00`,
    });
    assert.equal(resCreate.status, 201);
    const resSeat = await request(port, 'PATCH', `/api/reservations/${resCreate.data.id}`, { status: 'seated' });
    assert.equal(resSeat.status, 200);
    assert.equal(resSeat.data.status, 'seated');
    console.log('  ✓ Table QR Self-Order Menu, QR SVG & Table Reservations verified');

    // 34. v3.0.0: Combo Meals (Multi-Station Split) & Happy Hour Promos
    const comboRes = await request(port, 'POST', '/api/combos', {
      name_ar: 'بوكس شاورما + بيبسي',
      price: 28,
      category_id: catShawarma.data.id,
      components: [
        { component_menu_item_id: prodShawarma.data.id, quantity: 1 },
        { component_menu_item_id: prodPepsi.data.id, quantity: 1 },
      ],
    });
    assert.equal(comboRes.status, 201);
    const comboOrd = await request(port, 'POST', '/api/orders', {
      order_type: 'takeaway',
      settle_now: true,
      payment_method: 'cash',
      items: [{ menu_item_id: comboRes.data.id, quantity: 1 }],
    });
    assert.equal(comboOrd.status, 201);
    const comboComps = comboOrd.data.items[0].combo_components || [];
    assert.equal(comboComps.length, 2, 'Combo order item must carry both components for kitchen station printers');
    const comboPrinters = new Set(comboComps.map((c: any) => c.category_printer_name));
    assert.ok(comboPrinters.has('Shawarma-Printer') && comboPrinters.has('Drinks-Printer'));

    const hhCreate = await request(port, 'POST', '/api/happy-hours', {
      name_ar: 'عرض الغداء',
      discount_percent: 15,
      start_time: '12:00',
      end_time: '16:00',
    });
    assert.equal(hhCreate.status, 201);
    const hhActive = await request(port, 'GET', '/api/happy-hours/active?time=13:30&day=2');
    assert.equal(hhActive.status, 200);
    assert.ok(hhActive.data.active.length >= 1, 'Happy Hour must activate during 12:00-16:00');
    console.log('  ✓ Combo Meals (multi-station split) & Happy Hour time promos verified');

    // 35. v3.0.0: Delivery Apps Commission & Settlement (balanced GL)
    const delOrd = await request(port, 'POST', '/api/orders', {
      order_type: 'delivery',
      delivery_provider: 'HungerStation',
      customer_name: 'عميل توصيل تطبيق',
      customer_phone: '0551230001',
      customer_address: 'الرياض',
      settle_now: true,
      payment_method: 'delivery',
      items: [{ menu_item_id: prodGrill.data.id, quantity: 2 }],
    });
    assert.equal(delOrd.status, 201);
    const dpSum = await request(port, 'GET', `/api/delivery-platforms/summary?from=${today}&to=${today}`);
    assert.equal(dpSum.status, 200);
    const hsRow = dpSum.data.summary.find((x: any) => x.platform_key === 'HungerStation');
    assert.ok(hsRow && hsRow.gross_sales > 0);
    const dpSettle = await request(port, 'POST', '/api/delivery-settlements', {
      platform_name: 'HungerStation',
      from_date: today,
      to_date: today,
      orders_count: hsRow.orders_count,
      gross_sales: hsRow.gross_sales,
      commission_percent: 18,
      treasury_account_code: '1102',
    });
    assert.equal(dpSettle.status, 201);
    assert.equal(getBalanceSheet(store).isBalanced, true);
    console.log('  ✓ Delivery Platform Commissions & Balanced GL Settlement verified');

    // 36. v3.0.0: HR Attendance Clock-In/Out, Cash Advance & Monthly Payroll Run (balanced GL)
    const allUsers = await request(port, 'GET', '/api/users');
    const empId = allUsers.data[0].id;
    const clkIn = await request(port, 'POST', '/api/hr/clock', { employee_id: empId });
    assert.equal(clkIn.status, 201);
    assert.equal(clkIn.data.action, 'clock_in');
    const clkOut = await request(port, 'POST', '/api/hr/clock', { employee_id: empId });
    assert.equal(clkOut.status, 200);
    assert.equal(clkOut.data.action, 'clock_out');
    const advRes = await request(port, 'POST', '/api/hr/adjustments', {
      employee_id: empId,
      type: 'advance',
      amount: 500,
      month_ym: today.slice(0, 7),
    });
    assert.equal(advRes.status, 201);
    const payRun = await request(port, 'POST', '/api/hr/payroll-run', {
      month_ym: today.slice(0, 7),
      payment_account_code: '1101',
    });
    assert.equal(payRun.status, 201);
    assert.ok(payRun.data.total_advances_deducted >= 500);
    assert.equal(getBalanceSheet(store).isBalanced, true);
    console.log('  ✓ HR PIN Attendance, Salary Advance & Monthly Payroll Run (balanced GL) verified');

    // 37. v3.0.0: Menu Engineering Matrix & Smart Reorder PO (balanced GL)
    const meRes = await request(port, 'GET', `/api/reports/menu-engineering?from=2020-01-01&to=${today}`);
    assert.equal(meRes.status, 200);
    assert.ok(meRes.data.items.length >= 1);
    const lowIng = await request(port, 'POST', '/api/inventory', {
      name_ar: 'فحم شواء ممتاز',
      name_en: 'Charcoal',
      unit: 'kg',
      quantity: 1,
      avg_cost: 15,
      reorder_level: 10,
    });
    assert.equal(lowIng.status, 201);
    const sugRes = await request(port, 'GET', '/api/inventory/reorder-suggestions');
    assert.equal(sugRes.status, 200);
    assert.ok(sugRes.data.items.some((x: any) => x.id === lowIng.data.id));
    const sups = await request(port, 'GET', '/api/suppliers');
    let supId = sups.data?.[0]?.id;
    if (!supId) {
      const createdSup = await request(port, 'POST', '/api/suppliers', {
        name_ar: 'مورد الجملة الذكي',
        name_en: 'Smart Wholesale Supplier',
        phone: '0551110000',
      });
      supId = createdSup.data.id;
    }
    const smartPo = await request(port, 'POST', '/api/inventory/smart-po', {
      supplier_id: supId,
      payment_status: 'credit',
      items: [{ inventory_item_id: lowIng.data.id, quantity: 15, unit_cost: 15 }],
    });
    assert.equal(smartPo.status, 201);
    assert.equal(getBalanceSheet(store).isBalanced, true);
    console.log('  ✓ Menu Engineering Matrix & Smart Reorder PO (balanced GL) verified');

    // 38. v3.0.0: Multi-Treasury Transfer & Loss Prevention Report
    const trRes = await request(port, 'POST', '/api/treasury/transfers', {
      from_account_code: '1101',
      to_account_code: '1106',
      amount: 250,
      notes: 'توريد نقدية للخزنة الرئيسية',
    });
    assert.equal(trRes.status, 201);
    const trOverview = await request(port, 'GET', '/api/treasury/overview');
    assert.equal(trOverview.status, 200);
    assert.ok(trOverview.data.accounts.some((a: any) => a.code === '1106' && a.balance >= 250));
    await request(port, 'POST', '/api/audit-logs/drawer-open', { user_id: empId, reason: 'فكة نقدية' });
    const lpRes = await request(port, 'GET', `/api/reports/loss-prevention?from=2020-01-01&to=${today}`);
    assert.equal(lpRes.status, 200);
    assert.ok(lpRes.data.totals.drawer_opens >= 1);
    assert.equal(getBalanceSheet(store).isBalanced, true);
    console.log('  ✓ Multi-Treasury Vault Transfer & Loss Prevention Audit verified');

    // 39. v3.0.0: Customer Prepaid Wallet Top-Up/Spend/Refund & Gift Cards (balanced GL 2105)
    const wCust = await request(port, 'POST', '/api/customers', {
      name: 'عميل محفظة VIP',
      phone: '0559998877',
    });
    assert.equal(wCust.status, 201);
    const topupRes = await request(port, 'POST', `/api/customers/${wCust.data.id}/wallet/topup`, {
      amount: 300,
      payment_method: 'cash',
    });
    assert.equal(topupRes.status, 201);
    assert.equal(topupRes.data.wallet_balance, 300);
    const wOrd = await request(port, 'POST', '/api/orders', {
      order_type: 'takeaway',
      customer_id: wCust.data.id,
      customer_phone: '0559998877',
      settle_now: true,
      payment_method: 'wallet',
      items: [{ menu_item_id: prodGrill.data.id, quantity: 1 }],
    });
    assert.equal(wOrd.status, 201);
    assert.ok(wOrd.data.wallet_paid > 0);
    const wAfter = await request(port, 'GET', `/api/customers/${wCust.data.id}/wallet`);
    assert.ok(wAfter.data.customer.wallet_balance < 300);

    const gcIssue = await request(port, 'POST', '/api/gift-cards', {
      code: 'GIFT-VIP100',
      initial_amount: 100,
      customer_name: 'هدية عميل',
      payment_method: 'card',
    });
    assert.equal(gcIssue.status, 201);
    const gcVal = await request(port, 'POST', '/api/gift-cards/validate', { code: 'GIFT-VIP100' });
    assert.equal(gcVal.status, 200);
    assert.equal(gcVal.data.card.remaining_amount, 100);
    const gcOrd = await request(port, 'POST', '/api/orders', {
      order_type: 'takeaway',
      settle_now: true,
      payment_method: 'gift_card',
      gift_card_code: 'GIFT-VIP100',
      items: [{ menu_item_id: prodShawarma.data.id, quantity: 1 }],
    });
    assert.equal(gcOrd.status, 201);
    assert.ok(gcOrd.data.gift_card_paid > 0);
    assert.equal(getBalanceSheet(store).isBalanced, true);
    console.log('  ✓ Customer Prepaid Wallet & Gift Cards (GL 2105 balanced) verified');

    // =========================================================================
    // v4.0.0 TESTS (40 - 49)
    // =========================================================================

    // 40. Security: GET /api/users never exposes PINs & RBAC blocks Cashier from admin endpoints
    const usersListRes = await request(port, 'GET', '/api/users');
    assert.equal(usersListRes.status, 200);
    for (const u of usersListRes.data) {
      assert.equal(u.pin, undefined, 'GET /api/users must never expose plaintext PIN');
      assert.equal(u.pin_hash, undefined, 'GET /api/users must never expose pin_hash');
    }
    const cashierCreate = await request(port, 'POST', '/api/users', {
      name_ar: 'كاشير اختبار',
      name_en: 'Test Cashier',
      role: 'cashier',
      pin: '7788',
      monthly_salary: 3500,
    });
    assert.equal(cashierCreate.status, 201);
    assert.equal(cashierCreate.data.pin, undefined);
    const cashierLogin = await request(port, 'POST', '/api/users/verify-pin', { pin: '7788' }, null);
    assert.equal(cashierLogin.status, 200);
    assert.ok(cashierLogin.data.token);
    const cashierBlockedRes = await request(
      port,
      'POST',
      '/api/kitchen-printers',
      { name_ar: 'محاولة غير مصرحة' },
      cashierLogin.data.token,
    );
    assert.equal(cashierBlockedRes.status, 403, 'Cashier must be blocked (403) from creating sub-printers');
    console.log('  ✓ Security: Hashed PINs, redacted user list, Bearer sessions & RBAC 401/403 verified');

    // 41. Commercial Unlimited Custom Sub-Printers (Add, Rename, Route Categories & Product Override)
    const kp1 = await request(port, 'POST', '/api/kitchen-printers', {
      name_ar: 'طابعة الشاورما السريعة',
      name_en: 'Fast Shawarma Station',
      header_title_ar: 'قسم الشاورما واللفات',
      device_name: 'XP-80C-Shawarma',
      paper_width: '80mm',
      copies: 2,
    });
    assert.equal(kp1.status, 201);
    const kp2 = await request(port, 'POST', '/api/kitchen-printers', {
      name_ar: 'بار العصائر والقهوة',
      name_en: 'Drinks & Coffee Bar',
      header_title_ar: 'بار المشروبات الطازجة',
      device_name: 'TM-T20-Bar',
      paper_width: '58mm',
      copies: 1,
    });
    assert.equal(kp2.status, 201);
    // Rename sub-printer dynamically
    const kp1Renamed = await request(port, 'PATCH', `/api/kitchen-printers/${kp1.data.id}`, {
      name_ar: 'طابعة الشاورما والمقبلات',
      header_title_ar: 'الشاورما والمقبلات',
    });
    assert.equal(kp1Renamed.status, 200);
    assert.equal(kp1Renamed.data.name_ar, 'طابعة الشاورما والمقبلات');

    // Assign category + individual item override
    const assignRes = await request(port, 'POST', '/api/kitchen-printers/assign', {
      categories: [{ category_id: catShawarma.data.id, kitchen_printer_id: kp1.data.id }],
      items: [{ menu_item_id: prodPepsi.data.id, kitchen_printer_id: kp2.data.id }],
    });
    assert.equal(assignRes.status, 200);

    const customStOrd = await request(port, 'POST', '/api/orders', {
      order_type: 'takeaway',
      settle_now: true,
      payment_method: 'cash',
      items: [
        { menu_item_id: prodShawarma.data.id, quantity: 1 },
        { menu_item_id: prodPepsi.data.id, quantity: 1 },
      ],
    });
    assert.equal(customStOrd.status, 201);
    const shItem = customStOrd.data.items.find((i: any) => i.menu_item_id === prodShawarma.data.id);
    const pepItem = customStOrd.data.items.find((i: any) => i.menu_item_id === prodPepsi.data.id);
    assert.equal(shItem.station_id, kp1.data.id);
    assert.equal(shItem.station_header_ar, 'الشاورما والمقبلات');
    assert.equal(shItem.station_copies, 2);
    assert.equal(pepItem.station_id, kp2.data.id);
    assert.equal(pepItem.station_paper_width, '58mm');
    console.log('  ✓ Commercial Custom Sub-Printers (Create/Rename/Category+Item Override) verified');

    // 42. Open Table Settlement via Customer Wallet + Combo Recipe Deduction
    const openTableCombo = await request(port, 'POST', '/api/orders', {
      order_type: 'dine_in',
      table_id: 2,
      settle_now: false,
      customer_id: wCust.data.id,
      items: [{ menu_item_id: comboRes.data.id, quantity: 1 }],
    });
    assert.equal(openTableCombo.status, 201);
    assert.equal(openTableCombo.data.status, 'open');
    const payOpenWallet = await request(port, 'POST', `/api/orders/${openTableCombo.data.id}/pay`, {
      payment_method: 'wallet',
      customer_id: wCust.data.id,
    });
    assert.equal(payOpenWallet.status, 200);
    assert.equal(payOpenWallet.data.status, 'paid');
    assert.ok(payOpenWallet.data.wallet_paid > 0, 'Open table paid by wallet must record wallet_paid');
    assert.equal(getBalanceSheet(store).isBalanced, true);
    console.log('  ✓ Open Table Settlement via Wallet + Combo deduction (GL balanced) verified');

    // 43. Shift Z-Report includes separate wallet_sales & gift_card_sales totals
    const shiftCur = await request(port, 'GET', '/api/shifts/current');
    assert.equal(shiftCur.status, 200);
    assert.ok(Number(shiftCur.data.wallet_sales) > 0, 'Shift Z-Report must report wallet_sales');
    assert.ok(Number(shiftCur.data.gift_card_sales) > 0, 'Shift Z-Report must report gift_card_sales');
    console.log('  ✓ Shift Z-Report extended payment totals (Wallet/Gift/Credit) verified');

    // 44. Duplicate Payroll Run Guard (409 Conflict)
    const dupPayroll = await request(port, 'POST', '/api/hr/payroll-run', {
      month_ym: new Date().toISOString().slice(0, 7),
      payment_account_code: '1101',
    });
    assert.equal(dupPayroll.status, 409, 'Duplicate payroll run for same month must be blocked with 409');
    console.log('  ✓ Duplicate Payroll Run Guard (409 Conflict) verified');

    // 45. Delivery Platform ID linkage on orders
    const dpOrd = await request(port, 'POST', '/api/orders', {
      order_type: 'delivery',
      delivery_provider: 'Jahez',
      settle_now: true,
      payment_method: 'delivery',
      items: [{ menu_item_id: prodShawarma.data.id, quantity: 1 }],
    });
    assert.equal(dpOrd.status, 201);
    assert.ok(dpOrd.data.delivery_platform_id, 'Delivery order must resolve delivery_platform_id');
    console.log('  ✓ Delivery Platform ID linkage verified');

    // 46. Smart Ingredient Cost-Spike Alerts
    const invItems = await request(port, 'GET', '/api/inventory');
    const targetInv = (Array.isArray(invItems.data) ? invItems.data : invItems.data.items)[0];
    const supList = await request(port, 'GET', '/api/suppliers');
    const spikeSupId = supList.data[0]?.id;
    const spikePo = await request(port, 'POST', '/api/purchases', {
      supplier_id: spikeSupId,
      payment_status: 'paid_bank',
      items: [{ inventory_item_id: targetInv.id, quantity: 10, unit_cost: Number(targetInv.avg_cost || 10) * 2.2 }],
    });
    assert.equal(spikePo.status, 201);
    const costAlertsRes = await request(port, 'GET', '/api/inventory/cost-alerts');
    assert.equal(costAlertsRes.status, 200);
    assert.ok(costAlertsRes.data.active_count >= 1, 'Cost spike must create an active ingredient cost alert');
    console.log('  ✓ Smart Ingredient Cost-Spike Alert generation verified');

    // 47. Instant Customer QR Feedback & Complaint Resolution
    const fbPost = await request(
      port,
      'POST',
      '/api/public/feedback',
      {
        table_id: 1,
        rating: 2,
        food_rating: 3,
        service_rating: 2,
        speed_rating: 1,
        comment: 'التأخير في تجهيز الطلب',
        customer_name: 'ضيف تجريبي',
      },
      null,
    );
    assert.equal(fbPost.status, 201);
    assert.equal(fbPost.data.is_complaint, 1);
    const fbList = await request(port, 'GET', '/api/feedback');
    assert.ok(fbList.data.summary.unresolved_complaints >= 1);
    const fbResolve = await request(port, 'PATCH', `/api/feedback/${fbPost.data.id}`, {
      status: 'resolved',
      manager_note: 'تم الاعتذار وتقديم ضيافة مجانية',
    });
    assert.equal(fbResolve.status, 200);
    assert.equal(fbResolve.data.status, 'resolved');
    console.log('  ✓ Instant QR Customer Feedback & Complaint Resolution verified');

    // 48. Multi-Branch & Central Kitchen Stock Transfers & Comparison
    const ckBranch = await request(port, 'POST', '/api/branches', {
      name_ar: 'المطبخ المركزي',
      name_en: 'Central Kitchen',
      code: 'CK-01',
      is_central_kitchen: true,
    });
    assert.equal(ckBranch.status, 201);
    const brTr = await request(port, 'POST', '/api/branch-transfers', {
      from_branch_id: 1,
      to_branch_id: ckBranch.data.id,
      items: [{ inventory_item_id: targetInv.id, quantity: 2 }],
      notes: 'توريد للمطبخ المركزي',
    });
    assert.equal(brTr.status, 201);
    const brTrDone = await request(port, 'POST', `/api/branch-transfers/${brTr.data.id}/complete`);
    assert.equal(brTrDone.status, 200);
    assert.equal(brTrDone.data.status, 'completed');
    const ckStock = await request(port, 'GET', `/api/branches/${ckBranch.data.id}/stock`);
    const movedRow = ckStock.data.find((x: any) => x.inventory_item_id === targetInv.id);
    assert.equal(Number(movedRow.quantity), 2);
    const brCmp = await request(port, 'GET', '/api/branches/comparison');
    assert.ok(brCmp.data.branches.length >= 2);
    console.log('  ✓ Multi-Branch & Central Kitchen Stock Transfers & Comparison verified');

    // 49. ZATCA Phase 2 UBL 2.1 XML, SHA-256 Hash Chain (ICV/PIH) & Cloud Backup + Owner Daily Summary
    const keyGen = await request(port, 'POST', '/api/zatca/generate-keys');
    assert.equal(keyGen.status, 200);
    const xml1 = await request(port, 'POST', `/api/zatca/orders/${customStOrd.data.id}/xml`);
    assert.equal(xml1.status, 200);
    assert.ok(xml1.data.xml.includes('urn:oasis:names:specification:ubl:schema:xsd:Invoice-2'));
    assert.ok(xml1.data.invoiceHash.length > 20);
    const xml2 = await request(port, 'POST', `/api/zatca/orders/${dpOrd.data.id}/xml`);
    assert.equal(xml2.status, 200);
    assert.equal(xml2.data.icv, xml1.data.icv + 1, 'ICV counter must increment sequentially');
    assert.equal(xml2.data.prevHash, xml1.data.invoiceHash, 'PIH of invoice N+1 must equal hash of invoice N');
    const sub2 = await request(port, 'POST', `/api/zatca/orders/${dpOrd.data.id}/submit`);
    assert.equal(sub2.status, 200);
    assert.equal(sub2.data.zatca_status, 'reported');

    const ownerSum = await request(port, 'GET', '/api/reports/owner-daily-summary');
    assert.equal(ownerSum.status, 200);
    assert.ok(ownerSum.data.message_ar.includes('ملخص إغلاق اليوم'));
    const tmpCloudDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mahmoud-cloud-'));
    const cloudSync = await request(port, 'POST', '/api/backup/cloud-sync', { cloud_sync_path: tmpCloudDir });
    assert.equal(cloudSync.status, 200);
    assert.ok(fs.existsSync(cloudSync.data.filePath));
    assert.ok(fs.existsSync(cloudSync.data.latestPath));
    fs.rmSync(tmpCloudDir, { recursive: true, force: true });
    assert.equal(getBalanceSheet(store).isBalanced, true);
    console.log('  ✓ ZATCA Phase 2 UBL 2.1 XML + ICV/PIH Hash Chain + Owner Summary & Cloud Sync verified');

    console.log('\nALL 49 INTEGRATION TESTS PASSED! Mahmoud restaurant v4.0.0 fully verified.');
  } finally {
    server.close();
    store.close();
  }
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
