import type { SqliteStore } from './db.js';
import { postJournalEntry, round2 } from './accounting.js';
import { generateZatcaTlvBase64 } from './zatca.js';

export const DEFAULT_ACCOUNTS = [
  // Assets
  { code: '1101', name_ar: 'صندوق الكاشير (النقدية)', name_en: 'Cash Register / Drawer', type: 'asset', subtype: 'cash' },
  { code: '1102', name_ar: 'البنك ومدى وبطاقات الدفع', name_en: 'Bank & Card / Mada POS', type: 'asset', subtype: 'bank' },
  { code: '1103', name_ar: 'ذمم تطبيقات التوصيل', name_en: 'Delivery Apps Receivables', type: 'asset', subtype: 'receivable' },
  { code: '1104', name_ar: 'العهد النقدية للموظفين', name_en: 'Employee Petty Cash Custody', type: 'asset', subtype: 'custody' },
  { code: '1105', name_ar: 'ذمم العملاء الآجلة', name_en: 'Customer Accounts Receivable', type: 'asset', subtype: 'receivable' },
  { code: '1106', name_ar: 'الخزنة الرئيسية', name_en: 'Main Safe Vault', type: 'asset', subtype: 'cash' },
  { code: '1107', name_ar: 'المحافظ الإلكترونية (STC Pay / فودافون كاش)', name_en: 'Digital Wallets (STC Pay / E-Wallets)', type: 'asset', subtype: 'bank' },
  { code: '1201', name_ar: 'مخزون المواد الخام والمكونات', name_en: 'Food & Raw Materials Inventory', type: 'asset', subtype: 'inventory' },
  // Liabilities
  { code: '2101', name_ar: 'الموردون (الذمم الدائنة)', name_en: 'Accounts Payable (Suppliers)', type: 'liability', subtype: 'payable' },
  { code: '2102', name_ar: 'ضريبة القيمة المضافة - مخرجات', name_en: 'VAT Output Payable', type: 'liability', subtype: 'vat' },
  { code: '2103', name_ar: 'ضريبة القيمة المضافة - مدخلات', name_en: 'VAT Input Recoverable', type: 'liability', subtype: 'vat' },
  { code: '2104', name_ar: 'رواتب وأجور مستحقة', name_en: 'Accrued Salaries & Wages', type: 'liability', subtype: 'payroll' },
  { code: '2105', name_ar: 'محافظ العملاء وبطاقات الهدايا', name_en: 'Customer Wallets & Gift Cards Liability', type: 'liability', subtype: 'wallet' },
  // Equity
  { code: '3101', name_ar: 'رأس المال', name_en: "Owner's Capital", type: 'equity', subtype: 'capital' },
  { code: '3102', name_ar: 'الأرباح المبقاة', name_en: 'Retained Earnings', type: 'equity', subtype: 'retained' },
  // Revenues
  { code: '4101', name_ar: 'إيرادات مبيعات الصالة', name_en: 'Dine-In Sales Revenue', type: 'revenue', subtype: 'sales' },
  { code: '4102', name_ar: 'إيرادات مبيعات السفري', name_en: 'Takeaway Sales Revenue', type: 'revenue', subtype: 'sales' },
  { code: '4103', name_ar: 'إيرادات مبيعات التوصيل', name_en: 'Delivery Sales Revenue', type: 'revenue', subtype: 'sales' },
  { code: '4104', name_ar: 'إيرادات رسوم التوصيل', name_en: 'Delivery Fee Revenue', type: 'revenue', subtype: 'sales' },
  { code: '4190', name_ar: 'خصومات المبيعات', name_en: 'Sales Discounts', type: 'revenue', subtype: 'contra_sales' },
  // COGS & Expenses
  { code: '5101', name_ar: 'تكلفة البضاعة المباعة (COGS)', name_en: 'Cost of Goods Sold (Food Cost)', type: 'expense', subtype: 'cogs' },
  { code: '5102', name_ar: 'تكلفة الهالك والتالف', name_en: 'Inventory Waste & Spoilage', type: 'expense', subtype: 'cogs' },
  { code: '5201', name_ar: 'مصروف الإيجار', name_en: 'Rent Expense', type: 'expense', subtype: 'operating' },
  { code: '5202', name_ar: 'الكهرباء والمياه والغاز', name_en: 'Utilities (Electricity, Water, Gas)', type: 'expense', subtype: 'operating' },
  { code: '5203', name_ar: 'مصروف الرواتب والأجور', name_en: 'Salaries & Wages Expense', type: 'expense', subtype: 'operating' },
  { code: '5204', name_ar: 'مستلزمات التغليف والمطبخ', name_en: 'Packaging & Kitchen Supplies', type: 'expense', subtype: 'operating' },
  { code: '5205', name_ar: 'صيانة وإصلاحات', name_en: 'Maintenance & Repairs', type: 'expense', subtype: 'operating' },
  { code: '5206', name_ar: 'تسويق وعمولات تطبيقات التوصيل', name_en: 'Marketing & Delivery Commissions', type: 'expense', subtype: 'operating' },
  { code: '5299', name_ar: 'فروقات الصندوق (عجز / زيادة)', name_en: 'Cash Register Over / Short', type: 'expense', subtype: 'operating' },
] as const;

export function seedDatabaseIfEmpty(store: SqliteStore): void {
  const existing = store.get<{ cnt: number }>('SELECT COUNT(*) as cnt FROM accounts');
  if (Number(existing?.cnt ?? 0) > 0) return;

  store.transaction(() => {
    // 1. Settings (default Saudi preset, starts in first-run Setup Wizard mode)
    store.run(
      `INSERT INTO settings (
        id, restaurant_name_ar, restaurant_name_en, vat_number, cr_number,
        address_ar, address_en, phone, currency_code, currency_symbol_ar,
        currency_symbol_en, tax_name_ar, tax_name_en, tax_rate, tax_inclusive,
        enable_zatca_qr, receipt_footer_ar, receipt_footer_en, preset_key,
        business_type, setup_completed
      ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        'مطعم مذاق الأصالة',
        'Asala Taste Restaurant',
        '310245896300003',
        '1010456789',
        'طريق الملك فهد، الرياض، المملكة العربية السعودية',
        'King Fahd Road, Riyadh, Saudi Arabia',
        '+966 55 123 4567',
        'SAR',
        'ر.س',
        'SAR',
        'ضريبة القيمة المضافة',
        'VAT',
        15,
        1,
        1,
        'شكراً لزيارتكم — فاتورة ضريبية مبسطة',
        'Thank you for dining with us — Simplified Tax Invoice',
        'saudi',
        'full_restaurant',
        0,
      ],
    );

    // 2. Chart of Accounts
    for (const acc of DEFAULT_ACCOUNTS) {
      store.run(
        `INSERT INTO accounts (code, name_ar, name_en, type, subtype, is_system) VALUES (?, ?, ?, ?, ?, 1)`,
        [acc.code, acc.name_ar, acc.name_en, acc.type, acc.subtype],
      );
    }

    // 3. Employees / Users
    const users = [
      ['أحمد المنصور', 'Ahmed Al-Mansour', 'admin', '1234', '0551112233', 9500],
      ['سارة العتيبي', 'Sara Al-Otaibi', 'accountant', '2222', '0552223344', 7500],
      ['محمود حسن', 'Mahmoud Hassan', 'cashier', '1111', '0553334455', 4500],
      ['خالد الشمري', 'Khaled Al-Shammari', 'chef', '3333', '0554445566', 6200],
      ['عمر يوسف', 'Omar Youssef', 'waiter', '4444', '0555556677', 3500],
    ];
    for (const u of users) {
      store.run(
        `INSERT INTO users (name_ar, name_en, role, pin, phone, monthly_salary) VALUES (?, ?, ?, ?, ?, ?)`,
        u,
      );
    }

    // 3b. Delivery Drivers
    const drivers = [
      ['طارق السائق', 'Tariq Driver', '0556667788', 'دراجة نارية #1'],
      ['بدر التوصيل', 'Badr Delivery', '0557778899', 'سيارة صغيرة #2'],
      ['وليد السريع', 'Waleed Express', '0558889900', 'دراجة نارية #3'],
    ];
    for (const d of drivers) {
      store.run(
        `INSERT INTO drivers (name_ar, name_en, phone, vehicle_info) VALUES (?, ?, ?, ?)`,
        d,
      );
    }

    // 4. Dining Tables
    const tables = [
      ['T1', 'طاولة 1 (عائلات)', 'Table 1 (Family)', 6],
      ['T2', 'طاولة 2 (عائلات)', 'Table 2 (Family)', 6],
      ['T3', 'طاولة 3', 'Table 3', 4],
      ['T4', 'طاولة 4', 'Table 4', 4],
      ['T5', 'طاولة 5', 'Table 5', 4],
      ['T6', 'طاولة 6', 'Table 6', 2],
      ['T7', 'طاولة 7', 'Table 7', 2],
      ['T8', 'طاولة 8 (تراس)', 'Table 8 (Terrace)', 4],
      ['VIP1', 'جلسة VIP 1', 'VIP Lounge 1', 8],
      ['VIP2', 'جلسة VIP 2', 'VIP Lounge 2', 10],
    ];
    for (const t of tables) {
      store.run(
        `INSERT INTO dining_tables (code, name_ar, name_en, seats, status) VALUES (?, ?, ?, ?, 'available')`,
        t,
      );
    }

    // 5. Raw Inventory Items (realistic restaurant ingredients)
    const invItems = [
      ['ING-001', 'صدر دجاج طازج', 'Fresh Chicken Breast', 'kg', 45, 22.0, 10],
      ['ING-002', 'لحم بقري مفروم فاخر', 'Prime Minced Beef', 'kg', 32, 46.0, 8],
      ['ING-003', 'لحم غنم طازج للمشويات', 'Fresh Lamb Cuts', 'kg', 25, 64.0, 6],
      ['ING-004', 'أرز بسمتي هندي', 'Basmati Rice', 'kg', 60, 8.5, 15],
      ['ING-005', 'خبز تورتيلا وخبز صاج', 'Flatbread / Tortilla', 'pcs', 280, 0.85, 60],
      ['ING-006', 'زيت نباتي وزيت زيتون', 'Cooking & Olive Oil', 'L', 35, 14.0, 10],
      ['ING-007', 'خضروات طازجة وسلطة', 'Fresh Vegetables & Greens', 'kg', 28, 7.5, 8],
      ['ING-008', 'بطاطس مقلية مجمدة', 'Frozen French Fries', 'kg', 40, 9.0, 10],
      ['ING-009', 'حمص وطحينة ومقبلات', 'Chickpeas & Tahini Mix', 'kg', 18, 15.0, 5],
      ['ING-010', 'مشروبات غازية ومياه', 'Soft Drinks & Water Cans', 'pcs', 180, 1.8, 40],
      ['ING-011', 'برتقال وليمون طازج للعصير', 'Fresh Oranges & Lemons', 'kg', 22, 6.5, 6],
      ['ING-012', 'كنافة وقشطة وفستق', 'Kunafa Dough, Cream & Pistachio', 'kg', 14, 34.0, 4],
    ];
    let openingInventoryValue = 0;
    for (const item of invItems) {
      const res = store.run(
        `INSERT INTO inventory_items (sku, name_ar, name_en, unit, quantity, avg_cost, reorder_level)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        item,
      );
      const totalCost = round2(Number(item[4]) * Number(item[5]));
      openingInventoryValue = round2(openingInventoryValue + totalCost);
      store.run(
        `INSERT INTO stock_movements (inventory_item_id, movement_type, quantity_delta, unit_cost, total_cost, reference_type, notes)
         VALUES (?, 'opening', ?, ?, ?, 'opening', 'رصيد افتتاحي / Opening balance')`,
        [res.lastInsertRowid, item[4], item[5], totalCost],
      );
    }

    // 6. Opening Capital Journal Entry (Cash + Bank + Inventory = Capital)
    const openingCash = 12000;
    const openingBank = 85000;
    const totalCapital = round2(openingCash + openingBank + openingInventoryValue);
    const daysAgo = (d: number) => {
      const dt = new Date();
      dt.setDate(dt.getDate() - d);
      return dt.toISOString().slice(0, 10);
    };

    postJournalEntry(store, {
      entry_date: daysAgo(10),
      description_ar: 'قيد افتتاحي — رأس المال والأرصدة الافتتاحية للصندوق والبنك والمخزون',
      description_en: 'Opening Entry — Capital, Cash, Bank & Initial Inventory',
      reference_type: 'opening',
      created_by: 1,
      lines: [
        { account_code: '1101', debit: openingCash, credit: 0, memo: 'رصيد نقدي افتتاحي' },
        { account_code: '1102', debit: openingBank, credit: 0, memo: 'رصيد بنكي افتتاحي' },
        { account_code: '1201', debit: openingInventoryValue, credit: 0, memo: 'قيمة المخزون الافتتاحي' },
        { account_code: '3101', debit: 0, credit: totalCapital, memo: 'رأس المال' },
      ],
    });

    // 7. Menu Categories & Items
    const categories = [
      ['المشويات والأطباق الرئيسية', 'Grills & Main Dishes', 1, '#c2410c'],
      ['الشاورما والساندويتشات', 'Shawarma & Sandwiches', 2, '#b45309'],
      ['المقبلات والسلطات', 'Appetizers & Salads', 3, '#15803d'],
      ['المشروبات والعصائر', 'Beverages & Juices', 4, '#0369a1'],
      ['الحلويات الشرقية', 'Eastern Desserts', 5, '#a16207'],
    ];
    for (const c of categories) {
      store.run(
        `INSERT INTO menu_categories (name_ar, name_en, sort_order, color) VALUES (?, ?, ?, ?)`,
        c,
      );
    }

    const menuItems = [
      [1, 'MN-001', 'مشويات مشكلة ملكي', 'Royal Mixed Grill Platter', 85, './images/dishes/mixed_grill.jpg'],
      [1, 'MN-002', 'شيش طاووق مع أرز بسمتي', 'Shish Tawook with Basmati Rice', 48, './images/dishes/mixed_grill.jpg'],
      [1, 'MN-003', 'كباب لحم مشوي على الفحم', 'Charcoal Beef Kebab', 56, './images/dishes/mixed_grill.jpg'],
      [1, 'MN-004', 'نصف دجاج على الفحم مع أرز', 'Half Charcoal Chicken & Rice', 42, './images/dishes/mixed_grill.jpg'],
      [2, 'MN-005', 'شاورما دجاج عربي كبير', 'Large Arabic Chicken Shawarma', 28, './images/dishes/shawarma.jpg'],
      [2, 'MN-006', 'برجر لحم أنجوس بالجبن', 'Angus Cheese Burger Meal', 38, './images/dishes/burger.jpg'],
      [2, 'MN-007', 'ساندويتش شاورما صاروخ', 'Jumbo Shawarma Wrap', 18, './images/dishes/shawarma.jpg'],
      [3, 'MN-008', 'حمص بالطحينة وزيت الزيتون', 'Classic Hummus & Olive Oil', 16, './images/dishes/appetizers.jpg'],
      [3, 'MN-009', 'تبولة وفتوش طازج', 'Fresh Fattoush Salad', 18, './images/dishes/appetizers.jpg'],
      [3, 'MN-010', 'بطاطس مقلية مقرمشة', 'Crispy French Fries', 14, './images/dishes/burger.jpg'],
      [4, 'MN-011', 'عصير برتقال طازج', 'Fresh Orange Juice', 15, './images/dishes/juice.jpg'],
      [4, 'MN-012', 'ليمون بالنعناع مثلج', 'Iced Mint Lemonade', 14, './images/dishes/juice.jpg'],
      [4, 'MN-013', 'مشروب غازي / مياه', 'Soft Drink / Water', 6, './images/dishes/juice.jpg'],
      [5, 'MN-014', 'كنافة نابلسية ساخنة بالقشطة', 'Hot Nabulsi Kunafa', 26, './images/dishes/kunafa.jpg'],
    ];
    for (const m of menuItems) {
      store.run(
        `INSERT INTO menu_items (category_id, sku, name_ar, name_en, price, image_url) VALUES (?, ?, ?, ?, ?, ?)`,
        m,
      );
    }

    // 8. Recipes (BOM mapping Menu Items -> Ingredients)
    // Inventory IDs: 1:Chicken, 2:Beef, 3:Lamb, 4:Rice, 5:Bread, 6:Oil, 7:Veg, 8:Fries, 9:Hummus, 10:Drinks, 11:Citrus, 12:Kunafa
    const recipes: Array<[number, number, number]> = [
      // Mixed Grill: Lamb 0.22kg, Beef 0.15kg, Chicken 0.15kg, Bread 2, Veg 0.15kg
      [1, 3, 0.22], [1, 2, 0.15], [1, 1, 0.15], [1, 5, 2], [1, 7, 0.15],
      // Shish Tawook: Chicken 0.30kg, Rice 0.22kg, Oil 0.04L, Veg 0.10kg
      [2, 1, 0.30], [2, 4, 0.22], [2, 6, 0.04], [2, 7, 0.10],
      // Beef Kebab: Beef 0.28kg, Bread 2, Veg 0.12kg
      [3, 2, 0.28], [3, 5, 2], [3, 7, 0.12],
      // Half Chicken & Rice: Chicken 0.45kg, Rice 0.25kg, Oil 0.03L
      [4, 1, 0.45], [4, 4, 0.25], [4, 6, 0.03],
      // Arabic Shawarma: Chicken 0.20kg, Bread 2, Fries 0.15kg, Oil 0.03L
      [5, 1, 0.20], [5, 5, 2], [5, 8, 0.15], [5, 6, 0.03],
      // Angus Burger: Beef 0.20kg, Bread 1, Fries 0.18kg, Veg 0.08kg
      [6, 2, 0.20], [6, 5, 1], [6, 8, 0.18], [6, 7, 0.08],
      // Jumbo Shawarma: Chicken 0.14kg, Bread 1, Oil 0.02L
      [7, 1, 0.14], [7, 5, 1], [7, 6, 0.02],
      // Hummus: Hummus 0.22kg, Oil 0.04L, Bread 1
      [8, 9, 0.22], [8, 6, 0.04], [8, 5, 1],
      // Fattoush: Veg 0.32kg, Oil 0.03L, Bread 1
      [9, 7, 0.32], [9, 6, 0.03], [9, 5, 1],
      // Fries: Fries 0.28kg, Oil 0.05L
      [10, 8, 0.28], [10, 6, 0.05],
      // Orange Juice: Citrus 0.45kg
      [11, 11, 0.45],
      // Mint Lemonade: Citrus 0.25kg
      [12, 11, 0.25],
      // Soft Drink: Drinks 1pc
      [13, 10, 1],
      // Kunafa: Kunafa 0.22kg
      [14, 12, 0.22],
    ];
    for (const r of recipes) {
      store.run(
        `INSERT INTO recipes (menu_item_id, inventory_item_id, quantity_required) VALUES (?, ?, ?)`,
        r,
      );
    }

    // 9. Suppliers
    const suppliers = [
      ['شركة المراعي واللحوم الطازجة', 'Al-Marai & Fresh Meats Co.', '300112233400003', '0112345678', 'orders@freshmeats.sa', 'توريد يومي للحوم والدواجن'],
      ['مؤسسة خيرات المزارع للخضار', 'Khairat Farms Produce', '300223344500003', '0118765432', 'sales@khairatfarms.sa', 'خضروات وفواكه طازجة'],
      ['شركة التموين الذهبي للمطاعم', 'Golden Catering Supplies', '300334455600003', '0114567890', 'supply@goldencatering.sa', 'أرز وزيوت ومستلزمات تغليف'],
    ];
    for (const s of suppliers) {
      store.run(
        `INSERT INTO suppliers (name_ar, name_en, vat_number, phone, email, notes) VALUES (?, ?, ?, ?, ?, ?)`,
        s,
      );
    }

    // 10. Seed Historical Purchases (so supplier balances & VAT input are active)
    const pDate = daysAgo(4);
    const pSubtotal = 1850;
    const pTax = round2(pSubtotal * 0.15);
    const pTotal = round2(pSubtotal + pTax);
    const pRes = store.run(
      `INSERT INTO purchases (invoice_no, supplier_id, invoice_date, payment_status, subtotal, tax_amount, total_amount, paid_amount, notes)
       VALUES ('PUR-00001', 1, ?, 'credit', ?, ?, ?, 0, 'توريد لحوم ودواجن أسبوعي')`,
      [pDate, pSubtotal, pTax, pTotal],
    );
    store.run(
      `INSERT INTO purchase_items (purchase_id, inventory_item_id, quantity, unit_cost, line_total)
       VALUES (?, 1, 25, 22, 550), (?, 2, 15, 46, 690), (?, 3, 10, 61, 610)`,
      [pRes.lastInsertRowid, pRes.lastInsertRowid, pRes.lastInsertRowid],
    );
    // Update stock from that purchase
    store.run(`UPDATE inventory_items SET quantity = quantity + 25 WHERE id = 1`);
    store.run(`UPDATE inventory_items SET quantity = quantity + 15 WHERE id = 2`);
    store.run(`UPDATE inventory_items SET quantity = quantity + 10 WHERE id = 3`);
    postJournalEntry(store, {
      entry_date: pDate,
      description_ar: 'فاتورة مشتريات آجلة PUR-00001 — شركة المراعي واللحوم الطازجة',
      description_en: 'Credit Purchase Invoice PUR-00001 — Al-Marai & Fresh Meats Co.',
      reference_type: 'purchase',
      reference_id: pRes.lastInsertRowid,
      created_by: 2,
      lines: [
        { account_code: '1201', debit: pSubtotal, credit: 0, memo: 'مشتريات مواد خام' },
        { account_code: '2103', debit: pTax, credit: 0, memo: 'ضريبة مدخلات 15%' },
        { account_code: '2101', debit: 0, credit: pTotal, memo: 'ذمة المورد' },
      ],
    });

    // 11. Seed Operating Expenses (Rent & Utilities)
    const expDate = daysAgo(3);
    store.run(
      `INSERT INTO expenses (expense_no, expense_date, category_account_code, description_ar, description_en, amount, tax_amount, total_amount, payment_source, employee_id)
       VALUES ('EXP-00001', ?, '5201', 'إيجار فرع المطعم الشهري (جزء)', 'Monthly Restaurant Rent', 4500, 675, 5175, 'bank', 1)`,
      [expDate],
    );
    postJournalEntry(store, {
      entry_date: expDate,
      description_ar: 'مصروف EXP-00001 — إيجار فرع المطعم',
      description_en: 'Expense EXP-00001 — Monthly Restaurant Rent',
      reference_type: 'expense',
      reference_id: 1,
      created_by: 2,
      lines: [
        { account_code: '5201', debit: 4500, credit: 0, memo: 'مصروف الإيجار' },
        { account_code: '2103', debit: 675, credit: 0, memo: 'ضريبة مدخلات' },
        { account_code: '1102', debit: 0, credit: 5175, memo: 'تحويل بنكي' },
      ],
    });

    store.run(
      `INSERT INTO expenses (expense_no, expense_date, category_account_code, description_ar, description_en, amount, tax_amount, total_amount, payment_source, employee_id)
       VALUES ('EXP-00002', ?, '5202', 'فاتورة الكهرباء والمياه', 'Electricity & Water Utility Bill', 820, 123, 943, 'bank', 2)`,
      [daysAgo(2)],
    );
    postJournalEntry(store, {
      entry_date: daysAgo(2),
      description_ar: 'مصروف EXP-00002 — فاتورة الكهرباء والمياه',
      description_en: 'Expense EXP-00002 — Electricity & Water Utility Bill',
      reference_type: 'expense',
      reference_id: 2,
      created_by: 2,
      lines: [
        { account_code: '5202', debit: 820, credit: 0, memo: 'كهرباء ومياه' },
        { account_code: '2103', debit: 123, credit: 0, memo: 'ضريبة مدخلات' },
        { account_code: '1102', debit: 0, credit: 943, memo: 'سداد بنكي' },
      ],
    });

    // 12. Seed an Active Open Shift for Today + A Closed Shift from Yesterday
    const yesterdayDate = daysAgo(1);
    const todayDate = daysAgo(0);

    const closedShift = store.run(
      `INSERT INTO shifts (shift_no, cashier_id, opened_at, closed_at, status, opening_cash, expected_cash, actual_cash, variance, total_sales, cash_sales, card_sales, delivery_sales, total_vat, total_discounts, orders_count, notes)
       VALUES ('SH-00001', 3, ?, ?, 'closed', 1000, 1460, 1460, 0, 1380, 460, 690, 230, 180, 0, 4, 'إغلاق وردية الأمس بدون فروقات')`,
      [`${yesterdayDate}T09:00:00.000Z`, `${yesterdayDate}T22:00:00.000Z`],
    );

    const openShift = store.run(
      `INSERT INTO shifts (shift_no, cashier_id, opened_at, status, opening_cash, expected_cash)
       VALUES ('SH-00002', 3, ?, 'open', 1000, 1000)`,
      [`${todayDate}T08:30:00.000Z`],
    );

    // 13. Seed Realistic Historical Paid Orders across last 5 days (with real COGS & Journal Entries!)
    const seedOrders: Array<{
      dayOffset: number;
      shiftId: number | null;
      orderType: 'dine_in' | 'takeaway' | 'delivery';
      paymentMethod: 'cash' | 'card' | 'delivery';
      items: Array<{ menuId: number; qty: number }>;
      deliveryProvider?: string;
    }> = [
      { dayOffset: 4, shiftId: null, orderType: 'dine_in', paymentMethod: 'card', items: [{ menuId: 1, qty: 2 }, { menuId: 8, qty: 2 }, { menuId: 11, qty: 2 }, { menuId: 14, qty: 1 }] },
      { dayOffset: 3, shiftId: null, orderType: 'takeaway', paymentMethod: 'cash', items: [{ menuId: 5, qty: 4 }, { menuId: 10, qty: 2 }, { menuId: 13, qty: 4 }] },
      { dayOffset: 3, shiftId: null, orderType: 'delivery', paymentMethod: 'delivery', deliveryProvider: 'HungerStation', items: [{ menuId: 2, qty: 3 }, { menuId: 6, qty: 2 }, { menuId: 12, qty: 3 }] },
      { dayOffset: 2, shiftId: null, orderType: 'dine_in', paymentMethod: 'card', items: [{ menuId: 1, qty: 3 }, { menuId: 3, qty: 2 }, { menuId: 9, qty: 2 }, { menuId: 14, qty: 2 }] },
      { dayOffset: 2, shiftId: null, orderType: 'takeaway', paymentMethod: 'cash', items: [{ menuId: 4, qty: 3 }, { menuId: 7, qty: 4 }, { menuId: 13, qty: 3 }] },
      { dayOffset: 1, shiftId: closedShift.lastInsertRowid, orderType: 'dine_in', paymentMethod: 'card', items: [{ menuId: 1, qty: 2 }, { menuId: 2, qty: 2 }, { menuId: 8, qty: 2 }, { menuId: 11, qty: 2 }] },
      { dayOffset: 1, shiftId: closedShift.lastInsertRowid, orderType: 'takeaway', paymentMethod: 'cash', items: [{ menuId: 5, qty: 5 }, { menuId: 10, qty: 3 }, { menuId: 13, qty: 5 }] },
      { dayOffset: 1, shiftId: closedShift.lastInsertRowid, orderType: 'delivery', paymentMethod: 'delivery', deliveryProvider: 'Jahez', items: [{ menuId: 3, qty: 2 }, { menuId: 6, qty: 2 }, { menuId: 14, qty: 1 }] },
      { dayOffset: 0, shiftId: openShift.lastInsertRowid, orderType: 'dine_in', paymentMethod: 'card', items: [{ menuId: 1, qty: 2 }, { menuId: 4, qty: 2 }, { menuId: 9, qty: 2 }, { menuId: 11, qty: 3 }] },
      { dayOffset: 0, shiftId: openShift.lastInsertRowid, orderType: 'takeaway', paymentMethod: 'cash', items: [{ menuId: 5, qty: 3 }, { menuId: 7, qty: 2 }, { menuId: 10, qty: 2 }, { menuId: 13, qty: 3 }] },
      { dayOffset: 0, shiftId: openShift.lastInsertRowid, orderType: 'delivery', paymentMethod: 'delivery', deliveryProvider: 'HungerStation', items: [{ menuId: 2, qty: 2 }, { menuId: 6, qty: 3 }, { menuId: 14, qty: 2 }] },
    ];

    let orderIdx = 0;
    for (const so of seedOrders) {
      orderIdx += 1;
      const orderNo = `INV-${String(orderIdx).padStart(5, '0')}`;
      const dateStr = daysAgo(so.dayOffset);
      const isoTs = `${dateStr}T${String(12 + (orderIdx % 9)).padStart(2, '0')}:15:00.000Z`;

      let grossIncTax = 0;
      let totalCogs = 0;
      const lineRecords: Array<{
        menuId: number;
        nameAr: string;
        nameEn: string;
        qty: number;
        price: number;
        unitCost: number;
      }> = [];

      for (const it of so.items) {
        const mi = store.get<{ id: number; name_ar: string; name_en: string; price: number }>(
          'SELECT id, name_ar, name_en, price FROM menu_items WHERE id = ?',
          [it.menuId],
        );
        if (!mi) continue;
        const recs = store.all<{ inventory_item_id: number; quantity_required: number; avg_cost: number }>(
          `SELECT r.inventory_item_id, r.quantity_required, i.avg_cost
           FROM recipes r JOIN inventory_items i ON i.id = r.inventory_item_id
           WHERE r.menu_item_id = ?`,
          [mi.id],
        );
        let unitCost = 0;
        for (const rc of recs) {
          const usedQty = round2(rc.quantity_required * it.qty);
          unitCost = round2(unitCost + rc.quantity_required * rc.avg_cost);
          store.run('UPDATE inventory_items SET quantity = MAX(0, ROUND(quantity - ?, 4)) WHERE id = ?', [
            usedQty,
            rc.inventory_item_id,
          ]);
        }
        grossIncTax = round2(grossIncTax + mi.price * it.qty);
        totalCogs = round2(totalCogs + unitCost * it.qty);
        lineRecords.push({
          menuId: mi.id,
          nameAr: mi.name_ar,
          nameEn: mi.name_en,
          qty: it.qty,
          price: mi.price,
          unitCost,
        });
      }

      // Tax-inclusive 15% calculation
      const totalAmount = grossIncTax;
      const subtotalNet = round2(totalAmount / 1.15);
      const taxAmount = round2(totalAmount - subtotalNet);

      const zatcaQr = generateZatcaTlvBase64({
        sellerName: 'مطعم مذاق الأصالة',
        vatNumber: '310245896300003',
        timestamp: isoTs,
        invoiceTotal: totalAmount,
        vatTotal: taxAmount,
      });

      const cashPaid = so.paymentMethod === 'cash' ? totalAmount : 0;
      const cardPaid = so.paymentMethod === 'card' ? totalAmount : 0;
      const deliveryPaid = so.paymentMethod === 'delivery' ? totalAmount : 0;

      const ordRes = store.run(
        `INSERT INTO orders (
          order_no, order_type, shift_id, cashier_id, delivery_provider, status,
          subtotal, discount_amount, tax_rate, tax_amount, total_amount, cogs_amount,
          payment_method, cash_paid, card_paid, delivery_paid, zatca_qr_tlv, created_at, paid_at
        ) VALUES (?, ?, ?, 3, ?, 'paid', ?, 0, 15, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          orderNo,
          so.orderType,
          so.shiftId,
          so.deliveryProvider || '',
          subtotalNet,
          taxAmount,
          totalAmount,
          totalCogs,
          so.paymentMethod,
          cashPaid,
          cardPaid,
          deliveryPaid,
          zatcaQr,
          isoTs,
          isoTs,
        ],
      );

      for (const lr of lineRecords) {
        store.run(
          `INSERT INTO order_items (order_id, menu_item_id, item_name_ar, item_name_en, quantity, unit_price, unit_cost, line_total)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [ordRes.lastInsertRowid, lr.menuId, lr.nameAr, lr.nameEn, lr.qty, lr.price, lr.unitCost, round2(lr.price * lr.qty)],
        );
      }

      // Double-entry sales + COGS journal entry
      const revAcct = so.orderType === 'dine_in' ? '4101' : so.orderType === 'takeaway' ? '4102' : '4103';
      const payAcct = so.paymentMethod === 'cash' ? '1101' : so.paymentMethod === 'card' ? '1102' : '1103';
      const lines = [
        { account_code: payAcct, debit: totalAmount, credit: 0, memo: `تحصيل فاتورة ${orderNo}` },
        { account_code: revAcct, debit: 0, credit: subtotalNet, memo: `إيراد مبيعات ${orderNo}` },
        { account_code: '2102', debit: 0, credit: taxAmount, memo: `ضريبة مخرجات 15%` },
      ];
      if (totalCogs > 0) {
        lines.push(
          { account_code: '5101', debit: totalCogs, credit: 0, memo: `تكلفة المبيعات COGS` },
          { account_code: '1201', debit: 0, credit: totalCogs, memo: `خصم المخزون للوصفة` },
        );
      }
      postJournalEntry(store, {
        entry_date: dateStr,
        description_ar: `مبيعات فاتورة ${orderNo}`,
        description_en: `POS Sales Invoice ${orderNo}`,
        reference_type: 'order',
        reference_id: ordRes.lastInsertRowid,
        created_by: 3,
        lines,
      });
    }

    // Recompute totals for openShift & closedShift from actual orders
    for (const shId of [closedShift.lastInsertRowid, openShift.lastInsertRowid]) {
      const agg = store.get<{
        total_sales: number;
        cash_sales: number;
        card_sales: number;
        delivery_sales: number;
        total_vat: number;
        orders_count: number;
      }>(
        `SELECT COALESCE(SUM(total_amount),0) AS total_sales,
                COALESCE(SUM(cash_paid),0) AS cash_sales,
                COALESCE(SUM(card_paid),0) AS card_sales,
                COALESCE(SUM(delivery_paid),0) AS delivery_sales,
                COALESCE(SUM(tax_amount),0) AS total_vat,
                COUNT(*) AS orders_count
         FROM orders WHERE shift_id = ? AND status = 'paid'`,
        [shId],
      );
      const expectedCash = round2(1000 + Number(agg?.cash_sales ?? 0));
      store.run(
        `UPDATE shifts
         SET total_sales = ?, cash_sales = ?, card_sales = ?, delivery_sales = ?,
             total_vat = ?, orders_count = ?, expected_cash = ?,
             actual_cash = CASE WHEN status = 'closed' THEN ? ELSE NULL END
         WHERE id = ?`,
        [
          round2(Number(agg?.total_sales ?? 0)),
          round2(Number(agg?.cash_sales ?? 0)),
          round2(Number(agg?.card_sales ?? 0)),
          round2(Number(agg?.delivery_sales ?? 0)),
          round2(Number(agg?.total_vat ?? 0)),
          Number(agg?.orders_count ?? 0),
          expectedCash,
          expectedCash,
          shId,
        ],
      );
    }

    // 14. Seed 1 active employee custody
    store.run(
      `INSERT INTO custodies (custody_no, employee_id, amount, settled_amount, status, issued_from, purpose)
       VALUES ('CUS-00001', 4, 500, 0, 'open', 'cash', 'مشتريات طارئة للمطبخ وخضروات يومية')`,
    );
    postJournalEntry(store, {
      entry_date: todayDate,
      description_ar: 'صرف عهدة نقدية CUS-00001 — خالد الشمري',
      description_en: 'Petty Cash Custody CUS-00001 — Khaled Al-Shammari',
      reference_type: 'custody',
      reference_id: 1,
      created_by: 1,
      lines: [
        { account_code: '1104', debit: 500, credit: 0, memo: 'عهدة مطبخ' },
        { account_code: '1101', debit: 0, credit: 500, memo: 'صرف من الصندوق' },
      ],
    });

    // 15. Seed sample CRM Customers & set realistic KDS statuses on historical orders
    store.run("UPDATE orders SET kitchen_status = 'served' WHERE date(created_at) < ?", [todayDate]);
    store.run("UPDATE orders SET kitchen_status = 'preparing' WHERE id = (SELECT MAX(id) - 1 FROM orders)");

    const sampleCustomers = [
      ['فهد القحطاني', '0551110001', 'الرياض - حي الملقا - شارع أنس بن مالك مبنى 12', 'يفضل الشطة الجانبية', 4, 485],
      ['نورة السبيعي', '0552220002', 'الرياض - حي الياسمين - طريق الملك عبدالعزيز فيلا 8', 'عميل VIP دائم', 6, 790],
      ['عبدالرحمن الدوسري', '0553330003', 'الرياض - حي النرجس - شارع 18 الدور الثاني', 'بدون بصل في الساندويتشات', 2, 215],
    ];
    for (const [cName, cPhone, cAddr, cNotes, cCount, cSpent] of sampleCustomers) {
      store.run(
        `INSERT OR IGNORE INTO customers (name, phone, address, notes, orders_count, total_spent, last_order_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [cName, cPhone, cAddr, cNotes, cCount, cSpent, `${todayDate}T14:00:00`],
      );
    }
  });
}
