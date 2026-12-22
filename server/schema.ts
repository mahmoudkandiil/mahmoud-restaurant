import type { SqliteStore } from './db.js';

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  restaurant_name_ar TEXT NOT NULL,
  restaurant_name_en TEXT NOT NULL,
  vat_number TEXT NOT NULL DEFAULT '',
  cr_number TEXT NOT NULL DEFAULT '',
  address_ar TEXT NOT NULL DEFAULT '',
  address_en TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  currency_code TEXT NOT NULL DEFAULT 'SAR',
  currency_symbol_ar TEXT NOT NULL DEFAULT 'ر.س',
  currency_symbol_en TEXT NOT NULL DEFAULT 'SAR',
  tax_name_ar TEXT NOT NULL DEFAULT 'ضريبة القيمة المضافة',
  tax_name_en TEXT NOT NULL DEFAULT 'VAT',
  tax_rate REAL NOT NULL DEFAULT 15,
  tax_inclusive INTEGER NOT NULL DEFAULT 1,
  enable_zatca_qr INTEGER NOT NULL DEFAULT 1,
  receipt_footer_ar TEXT NOT NULL DEFAULT 'شكراً لزيارتكم — نسعد بخدمتكم دائماً',
  receipt_footer_en TEXT NOT NULL DEFAULT 'Thank you for dining with us!',
  preset_key TEXT NOT NULL DEFAULT 'saudi',
  business_type TEXT NOT NULL DEFAULT 'full_restaurant',
  setup_completed INTEGER NOT NULL DEFAULT 0,
  require_pin_on_startup INTEGER NOT NULL DEFAULT 1,
  tax_enabled INTEGER NOT NULL DEFAULT 1,
  printer_name TEXT NOT NULL DEFAULT '',
  kitchen_printer_name TEXT NOT NULL DEFAULT '',
  invoice_format TEXT NOT NULL DEFAULT '80mm',
  default_delivery_fee REAL NOT NULL DEFAULT 0,
  auto_backup_enabled INTEGER NOT NULL DEFAULT 0,
  auto_backup_dir TEXT NOT NULL DEFAULT '',
  last_auto_backup_date TEXT NOT NULL DEFAULT '',
  last_auto_backup_file TEXT NOT NULL DEFAULT '',
  backup_keep_days INTEGER NOT NULL DEFAULT 30,
  auto_print_receipt INTEGER NOT NULL DEFAULT 0,
  auto_print_kitchen INTEGER NOT NULL DEFAULT 0,
  open_cash_drawer INTEGER NOT NULL DEFAULT 0,
  loyalty_enabled INTEGER NOT NULL DEFAULT 1,
  loyalty_points_per_currency REAL NOT NULL DEFAULT 0.1,
  loyalty_point_value REAL NOT NULL DEFAULT 0.5
);

CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  address TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  orders_count INTEGER NOT NULL DEFAULT 0,
  total_spent REAL NOT NULL DEFAULT 0,
  credit_balance REAL NOT NULL DEFAULT 0,
  loyalty_points INTEGER NOT NULL DEFAULT 0,
  company_name TEXT NOT NULL DEFAULT '',
  vat_number TEXT NOT NULL DEFAULT '',
  cr_number TEXT NOT NULL DEFAULT '',
  last_order_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS drivers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name_ar TEXT NOT NULL,
  name_en TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  vehicle_info TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name_ar TEXT NOT NULL,
  name_en TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','accountant','cashier','chef','waiter')),
  pin TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  monthly_salary REAL NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS accounts (
  code TEXT PRIMARY KEY,
  name_ar TEXT NOT NULL,
  name_en TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('asset','liability','equity','revenue','expense')),
  subtype TEXT NOT NULL DEFAULT 'general',
  is_system INTEGER NOT NULL DEFAULT 1,
  is_active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS journal_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_no TEXT NOT NULL UNIQUE,
  entry_date TEXT NOT NULL,
  description_ar TEXT NOT NULL,
  description_en TEXT NOT NULL,
  reference_type TEXT NOT NULL DEFAULT 'manual',
  reference_id TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (created_by) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS journal_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  journal_entry_id INTEGER NOT NULL,
  account_code TEXT NOT NULL,
  debit REAL NOT NULL DEFAULT 0 CHECK (debit >= 0),
  credit REAL NOT NULL DEFAULT 0 CHECK (credit >= 0),
  memo TEXT NOT NULL DEFAULT '',
  FOREIGN KEY (journal_entry_id) REFERENCES journal_entries(id) ON DELETE CASCADE,
  FOREIGN KEY (account_code) REFERENCES accounts(code)
);

CREATE TABLE IF NOT EXISTS menu_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name_ar TEXT NOT NULL,
  name_en TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  color TEXT NOT NULL DEFAULT '#b45309',
  printer_name TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS menu_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category_id INTEGER NOT NULL,
  sku TEXT NOT NULL UNIQUE,
  name_ar TEXT NOT NULL,
  name_en TEXT NOT NULL,
  price REAL NOT NULL CHECK (price >= 0),
  image_url TEXT NOT NULL DEFAULT '',
  is_available INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (category_id) REFERENCES menu_categories(id)
);

CREATE TABLE IF NOT EXISTS menu_item_modifiers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  menu_item_id INTEGER NOT NULL,
  group_name_ar TEXT NOT NULL DEFAULT 'إضافات',
  group_name_en TEXT NOT NULL DEFAULT 'Extras',
  option_name_ar TEXT NOT NULL,
  option_name_en TEXT NOT NULL,
  price_delta REAL NOT NULL DEFAULT 0,
  is_size INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (menu_item_id) REFERENCES menu_items(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS inventory_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sku TEXT NOT NULL UNIQUE,
  name_ar TEXT NOT NULL,
  name_en TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'kg',
  quantity REAL NOT NULL DEFAULT 0,
  avg_cost REAL NOT NULL DEFAULT 0,
  reorder_level REAL NOT NULL DEFAULT 5,
  expiry_date TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS recipes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  menu_item_id INTEGER NOT NULL,
  inventory_item_id INTEGER NOT NULL,
  quantity_required REAL NOT NULL CHECK (quantity_required > 0),
  UNIQUE (menu_item_id, inventory_item_id),
  FOREIGN KEY (menu_item_id) REFERENCES menu_items(id) ON DELETE CASCADE,
  FOREIGN KEY (inventory_item_id) REFERENCES inventory_items(id)
);

CREATE TABLE IF NOT EXISTS stock_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  inventory_item_id INTEGER NOT NULL,
  movement_type TEXT NOT NULL CHECK (movement_type IN ('purchase','sale','waste','adjustment','refund','opening')),
  quantity_delta REAL NOT NULL,
  unit_cost REAL NOT NULL DEFAULT 0,
  total_cost REAL NOT NULL DEFAULT 0,
  reference_type TEXT NOT NULL DEFAULT '',
  reference_id TEXT,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (inventory_item_id) REFERENCES inventory_items(id)
);

CREATE TABLE IF NOT EXISTS dining_tables (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name_ar TEXT NOT NULL,
  name_en TEXT NOT NULL,
  seats INTEGER NOT NULL DEFAULT 4,
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available','occupied','reserved')),
  active_order_id INTEGER
);

CREATE TABLE IF NOT EXISTS shifts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  shift_no TEXT NOT NULL UNIQUE,
  cashier_id INTEGER NOT NULL,
  opened_at TEXT NOT NULL,
  closed_at TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  opening_cash REAL NOT NULL DEFAULT 0,
  expected_cash REAL NOT NULL DEFAULT 0,
  actual_cash REAL,
  variance REAL NOT NULL DEFAULT 0,
  total_sales REAL NOT NULL DEFAULT 0,
  cash_sales REAL NOT NULL DEFAULT 0,
  card_sales REAL NOT NULL DEFAULT 0,
  delivery_sales REAL NOT NULL DEFAULT 0,
  total_vat REAL NOT NULL DEFAULT 0,
  total_discounts REAL NOT NULL DEFAULT 0,
  total_refunds REAL NOT NULL DEFAULT 0,
  cash_expenses REAL NOT NULL DEFAULT 0,
  orders_count INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  FOREIGN KEY (cashier_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_no TEXT NOT NULL UNIQUE,
  order_type TEXT NOT NULL CHECK (order_type IN ('dine_in','takeaway','delivery')),
  table_id INTEGER,
  shift_id INTEGER,
  cashier_id INTEGER,
  customer_name TEXT NOT NULL DEFAULT '',
  customer_phone TEXT NOT NULL DEFAULT '',
  customer_address TEXT NOT NULL DEFAULT '',
  delivery_provider TEXT NOT NULL DEFAULT '',
  driver_id INTEGER,
  driver_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','paid','refunded','void')),
  kitchen_status TEXT NOT NULL DEFAULT 'pending' CHECK (kitchen_status IN ('pending','preparing','ready','served')),
  subtotal REAL NOT NULL DEFAULT 0,
  discount_amount REAL NOT NULL DEFAULT 0,
  delivery_fee REAL NOT NULL DEFAULT 0,
  tax_rate REAL NOT NULL DEFAULT 15,
  tax_amount REAL NOT NULL DEFAULT 0,
  total_amount REAL NOT NULL DEFAULT 0,
  cogs_amount REAL NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash','card','delivery','split')),
  cash_paid REAL NOT NULL DEFAULT 0,
  card_paid REAL NOT NULL DEFAULT 0,
  delivery_paid REAL NOT NULL DEFAULT 0,
  credit_paid REAL NOT NULL DEFAULT 0,
  is_credit_sale INTEGER NOT NULL DEFAULT 0,
  customer_id INTEGER,
  coupon_code TEXT NOT NULL DEFAULT '',
  loyalty_points_earned INTEGER NOT NULL DEFAULT 0,
  loyalty_points_redeemed INTEGER NOT NULL DEFAULT 0,
  is_b2b_invoice INTEGER NOT NULL DEFAULT 0,
  buyer_company_name TEXT NOT NULL DEFAULT '',
  buyer_vat_number TEXT NOT NULL DEFAULT '',
  buyer_cr_number TEXT NOT NULL DEFAULT '',
  buyer_address TEXT NOT NULL DEFAULT '',
  change_given REAL NOT NULL DEFAULT 0,
  zatca_qr_tlv TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  paid_at TEXT,
  FOREIGN KEY (table_id) REFERENCES dining_tables(id),
  FOREIGN KEY (shift_id) REFERENCES shifts(id),
  FOREIGN KEY (cashier_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL,
  menu_item_id INTEGER NOT NULL,
  item_name_ar TEXT NOT NULL,
  item_name_en TEXT NOT NULL,
  quantity REAL NOT NULL CHECK (quantity > 0),
  unit_price REAL NOT NULL,
  unit_cost REAL NOT NULL DEFAULT 0,
  line_total REAL NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  FOREIGN KEY (menu_item_id) REFERENCES menu_items(id)
);

CREATE TABLE IF NOT EXISTS suppliers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name_ar TEXT NOT NULL,
  name_en TEXT NOT NULL,
  vat_number TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS purchases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_no TEXT NOT NULL UNIQUE,
  supplier_id INTEGER NOT NULL,
  invoice_date TEXT NOT NULL,
  payment_status TEXT NOT NULL CHECK (payment_status IN ('paid_cash','paid_bank','credit')),
  subtotal REAL NOT NULL DEFAULT 0,
  tax_amount REAL NOT NULL DEFAULT 0,
  total_amount REAL NOT NULL DEFAULT 0,
  paid_amount REAL NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (supplier_id) REFERENCES suppliers(id)
);

CREATE TABLE IF NOT EXISTS purchase_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_id INTEGER NOT NULL,
  inventory_item_id INTEGER NOT NULL,
  quantity REAL NOT NULL CHECK (quantity > 0),
  unit_cost REAL NOT NULL CHECK (unit_cost >= 0),
  line_total REAL NOT NULL,
  FOREIGN KEY (purchase_id) REFERENCES purchases(id) ON DELETE CASCADE,
  FOREIGN KEY (inventory_item_id) REFERENCES inventory_items(id)
);

CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  expense_no TEXT NOT NULL UNIQUE,
  expense_date TEXT NOT NULL,
  category_account_code TEXT NOT NULL,
  description_ar TEXT NOT NULL,
  description_en TEXT NOT NULL,
  amount REAL NOT NULL CHECK (amount >= 0),
  tax_amount REAL NOT NULL DEFAULT 0,
  total_amount REAL NOT NULL CHECK (total_amount >= 0),
  payment_source TEXT NOT NULL CHECK (payment_source IN ('cash','bank','petty_cash')),
  employee_id INTEGER,
  shift_id INTEGER,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (category_account_code) REFERENCES accounts(code),
  FOREIGN KEY (employee_id) REFERENCES users(id),
  FOREIGN KEY (shift_id) REFERENCES shifts(id)
);

CREATE TABLE IF NOT EXISTS custodies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  custody_no TEXT NOT NULL UNIQUE,
  employee_id INTEGER NOT NULL,
  amount REAL NOT NULL CHECK (amount > 0),
  settled_amount REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','settled')),
  issued_from TEXT NOT NULL CHECK (issued_from IN ('cash','bank')),
  purpose TEXT NOT NULL DEFAULT '',
  issued_at TEXT NOT NULL DEFAULT (datetime('now')),
  settled_at TEXT,
  FOREIGN KEY (employee_id) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_journal_lines_entry ON journal_lines(journal_entry_id);
CREATE INDEX IF NOT EXISTS idx_journal_lines_account ON journal_lines(account_code);
CREATE INDEX IF NOT EXISTS idx_journal_entries_date ON journal_entries(entry_date);
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at);
CREATE INDEX IF NOT EXISTS idx_orders_shift ON orders(shift_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_item ON stock_movements(inventory_item_id);
CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers(phone);
`;

export function initSchema(store: SqliteStore): void {
  store.exec(SCHEMA_SQL);
  // Idempotent migrations for pre-existing databases
  const settingsCols = new Set(store.all<{ name: string }>('PRAGMA table_info(settings)').map((c) => c.name));
  if (!settingsCols.has('business_type')) {
    store.exec("ALTER TABLE settings ADD COLUMN business_type TEXT NOT NULL DEFAULT 'full_restaurant';");
  }
  if (!settingsCols.has('setup_completed')) {
    store.exec('ALTER TABLE settings ADD COLUMN setup_completed INTEGER NOT NULL DEFAULT 0;');
  }
  if (!settingsCols.has('require_pin_on_startup')) {
    store.exec('ALTER TABLE settings ADD COLUMN require_pin_on_startup INTEGER NOT NULL DEFAULT 1;');
  }
  if (!settingsCols.has('tax_enabled')) {
    store.exec('ALTER TABLE settings ADD COLUMN tax_enabled INTEGER NOT NULL DEFAULT 1;');
  }
  if (!settingsCols.has('printer_name')) {
    store.exec("ALTER TABLE settings ADD COLUMN printer_name TEXT NOT NULL DEFAULT '';");
  }
  if (!settingsCols.has('kitchen_printer_name')) {
    store.exec("ALTER TABLE settings ADD COLUMN kitchen_printer_name TEXT NOT NULL DEFAULT '';");
  }
  if (!settingsCols.has('invoice_format')) {
    store.exec("ALTER TABLE settings ADD COLUMN invoice_format TEXT NOT NULL DEFAULT '80mm';");
  }
  if (!settingsCols.has('default_delivery_fee')) {
    store.exec('ALTER TABLE settings ADD COLUMN default_delivery_fee REAL NOT NULL DEFAULT 0;');
  }
  if (!settingsCols.has('auto_backup_enabled')) {
    store.exec('ALTER TABLE settings ADD COLUMN auto_backup_enabled INTEGER NOT NULL DEFAULT 0;');
  }
  if (!settingsCols.has('auto_backup_dir')) {
    store.exec("ALTER TABLE settings ADD COLUMN auto_backup_dir TEXT NOT NULL DEFAULT '';");
  }
  if (!settingsCols.has('last_auto_backup_date')) {
    store.exec("ALTER TABLE settings ADD COLUMN last_auto_backup_date TEXT NOT NULL DEFAULT '';");
  }
  if (!settingsCols.has('last_auto_backup_file')) {
    store.exec("ALTER TABLE settings ADD COLUMN last_auto_backup_file TEXT NOT NULL DEFAULT '';");
  }
  if (!settingsCols.has('backup_keep_days')) {
    store.exec('ALTER TABLE settings ADD COLUMN backup_keep_days INTEGER NOT NULL DEFAULT 30;');
  }
  if (!settingsCols.has('auto_print_receipt')) {
    store.exec('ALTER TABLE settings ADD COLUMN auto_print_receipt INTEGER NOT NULL DEFAULT 0;');
  }
  if (!settingsCols.has('auto_print_kitchen')) {
    store.exec('ALTER TABLE settings ADD COLUMN auto_print_kitchen INTEGER NOT NULL DEFAULT 0;');
  }
  if (!settingsCols.has('open_cash_drawer')) {
    store.exec('ALTER TABLE settings ADD COLUMN open_cash_drawer INTEGER NOT NULL DEFAULT 0;');
  }
  if (!settingsCols.has('loyalty_enabled')) {
    store.exec('ALTER TABLE settings ADD COLUMN loyalty_enabled INTEGER NOT NULL DEFAULT 1;');
  }
  if (!settingsCols.has('loyalty_points_per_currency')) {
    store.exec('ALTER TABLE settings ADD COLUMN loyalty_points_per_currency REAL NOT NULL DEFAULT 0.1;');
  }
  if (!settingsCols.has('loyalty_point_value')) {
    store.exec('ALTER TABLE settings ADD COLUMN loyalty_point_value REAL NOT NULL DEFAULT 0.5;');
  }

  // v2.2.0 tables for existing upgraded databases
  store.exec(`
    CREATE TABLE IF NOT EXISTS menu_item_modifiers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      menu_item_id INTEGER NOT NULL,
      group_name_ar TEXT NOT NULL DEFAULT 'إضافات',
      group_name_en TEXT NOT NULL DEFAULT 'Extras',
      option_name_ar TEXT NOT NULL,
      option_name_en TEXT NOT NULL,
      price_delta REAL NOT NULL DEFAULT 0,
      is_size INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (menu_item_id) REFERENCES menu_items(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS customer_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      voucher_no TEXT NOT NULL UNIQUE,
      customer_id INTEGER NOT NULL,
      amount REAL NOT NULL CHECK (amount > 0),
      payment_method TEXT NOT NULL DEFAULT 'cash',
      notes TEXT NOT NULL DEFAULT '',
      created_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (customer_id) REFERENCES customers(id)
    );
    CREATE TABLE IF NOT EXISTS coupons (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      discount_type TEXT NOT NULL DEFAULT 'percent' CHECK (discount_type IN ('percent','fixed')),
      discount_value REAL NOT NULL DEFAULT 0,
      min_order REAL NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      expires_at TEXT NOT NULL DEFAULT '',
      usage_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      user_name TEXT NOT NULL DEFAULT '',
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL DEFAULT '',
      entity_id TEXT NOT NULL DEFAULT '',
      amount REAL NOT NULL DEFAULT 0,
      details TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const catCols = new Set(store.all<{ name: string }>('PRAGMA table_info(menu_categories)').map((c) => c.name));
  if (!catCols.has('printer_name')) {
    store.exec("ALTER TABLE menu_categories ADD COLUMN printer_name TEXT NOT NULL DEFAULT '';");
  }

  const custCols = new Set(store.all<{ name: string }>('PRAGMA table_info(customers)').map((c) => c.name));
  if (!custCols.has('credit_balance')) {
    store.exec('ALTER TABLE customers ADD COLUMN credit_balance REAL NOT NULL DEFAULT 0;');
  }
  if (!custCols.has('loyalty_points')) {
    store.exec('ALTER TABLE customers ADD COLUMN loyalty_points INTEGER NOT NULL DEFAULT 0;');
  }
  if (!custCols.has('company_name')) {
    store.exec("ALTER TABLE customers ADD COLUMN company_name TEXT NOT NULL DEFAULT '';");
  }
  if (!custCols.has('vat_number')) {
    store.exec("ALTER TABLE customers ADD COLUMN vat_number TEXT NOT NULL DEFAULT '';");
  }
  if (!custCols.has('cr_number')) {
    store.exec("ALTER TABLE customers ADD COLUMN cr_number TEXT NOT NULL DEFAULT '';");
  }

  const invCols = new Set(store.all<{ name: string }>('PRAGMA table_info(inventory_items)').map((c) => c.name));
  if (!invCols.has('expiry_date')) {
    store.exec("ALTER TABLE inventory_items ADD COLUMN expiry_date TEXT NOT NULL DEFAULT '';");
  }

  const menuCols = new Set(store.all<{ name: string }>('PRAGMA table_info(menu_items)').map((c) => c.name));
  if (!menuCols.has('image_url')) {
    store.exec("ALTER TABLE menu_items ADD COLUMN image_url TEXT NOT NULL DEFAULT '';");
  }

  const orderCols = new Set(store.all<{ name: string }>('PRAGMA table_info(orders)').map((c) => c.name));
  if (!orderCols.has('customer_phone')) {
    store.exec("ALTER TABLE orders ADD COLUMN customer_phone TEXT NOT NULL DEFAULT '';");
  }
  if (!orderCols.has('customer_address')) {
    store.exec("ALTER TABLE orders ADD COLUMN customer_address TEXT NOT NULL DEFAULT '';");
  }
  if (!orderCols.has('driver_id')) {
    store.exec('ALTER TABLE orders ADD COLUMN driver_id INTEGER;');
  }
  if (!orderCols.has('driver_name')) {
    store.exec("ALTER TABLE orders ADD COLUMN driver_name TEXT NOT NULL DEFAULT '';");
  }
  if (!orderCols.has('delivery_fee')) {
    store.exec('ALTER TABLE orders ADD COLUMN delivery_fee REAL NOT NULL DEFAULT 0;');
  }
  if (!orderCols.has('kitchen_status')) {
    store.exec("ALTER TABLE orders ADD COLUMN kitchen_status TEXT NOT NULL DEFAULT 'pending';");
  }
  if (!orderCols.has('credit_paid')) {
    store.exec('ALTER TABLE orders ADD COLUMN credit_paid REAL NOT NULL DEFAULT 0;');
  }
  if (!orderCols.has('is_credit_sale')) {
    store.exec('ALTER TABLE orders ADD COLUMN is_credit_sale INTEGER NOT NULL DEFAULT 0;');
  }
  if (!orderCols.has('customer_id')) {
    store.exec('ALTER TABLE orders ADD COLUMN customer_id INTEGER;');
  }
  if (!orderCols.has('coupon_code')) {
    store.exec("ALTER TABLE orders ADD COLUMN coupon_code TEXT NOT NULL DEFAULT '';");
  }
  if (!orderCols.has('loyalty_points_earned')) {
    store.exec('ALTER TABLE orders ADD COLUMN loyalty_points_earned INTEGER NOT NULL DEFAULT 0;');
  }
  if (!orderCols.has('loyalty_points_redeemed')) {
    store.exec('ALTER TABLE orders ADD COLUMN loyalty_points_redeemed INTEGER NOT NULL DEFAULT 0;');
  }
  if (!orderCols.has('is_b2b_invoice')) {
    store.exec('ALTER TABLE orders ADD COLUMN is_b2b_invoice INTEGER NOT NULL DEFAULT 0;');
  }
  if (!orderCols.has('buyer_company_name')) {
    store.exec("ALTER TABLE orders ADD COLUMN buyer_company_name TEXT NOT NULL DEFAULT '';");
  }
  if (!orderCols.has('buyer_vat_number')) {
    store.exec("ALTER TABLE orders ADD COLUMN buyer_vat_number TEXT NOT NULL DEFAULT '';");
  }
  if (!orderCols.has('buyer_cr_number')) {
    store.exec("ALTER TABLE orders ADD COLUMN buyer_cr_number TEXT NOT NULL DEFAULT '';");
  }
  if (!orderCols.has('buyer_address')) {
    store.exec("ALTER TABLE orders ADD COLUMN buyer_address TEXT NOT NULL DEFAULT '';");
  }

  // v3.0.0 tables (100% idempotent for seamless upgrades)
  store.exec(`
    CREATE TABLE IF NOT EXISTS table_reservations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      table_id INTEGER,
      customer_name TEXT NOT NULL,
      customer_phone TEXT NOT NULL DEFAULT '',
      party_size INTEGER NOT NULL DEFAULT 2,
      reserved_at TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','seated','cancelled','completed')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (table_id) REFERENCES dining_tables(id) ON DELETE SET NULL
    );
    CREATE TABLE IF NOT EXISTS combo_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      combo_menu_item_id INTEGER NOT NULL,
      component_menu_item_id INTEGER NOT NULL,
      quantity REAL NOT NULL DEFAULT 1,
      FOREIGN KEY (combo_menu_item_id) REFERENCES menu_items(id) ON DELETE CASCADE,
      FOREIGN KEY (component_menu_item_id) REFERENCES menu_items(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS happy_hours (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name_ar TEXT NOT NULL,
      name_en TEXT NOT NULL DEFAULT '',
      discount_percent REAL NOT NULL DEFAULT 10,
      start_time TEXT NOT NULL DEFAULT '12:00',
      end_time TEXT NOT NULL DEFAULT '16:00',
      days_of_week TEXT NOT NULL DEFAULT '0,1,2,3,4,5,6',
      category_id INTEGER,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS delivery_platforms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name_ar TEXT NOT NULL,
      name_en TEXT NOT NULL UNIQUE,
      commission_percent REAL NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS delivery_settlements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      settlement_no TEXT NOT NULL UNIQUE,
      platform_name TEXT NOT NULL,
      from_date TEXT NOT NULL,
      to_date TEXT NOT NULL,
      orders_count INTEGER NOT NULL DEFAULT 0,
      gross_sales REAL NOT NULL DEFAULT 0,
      commission_percent REAL NOT NULL DEFAULT 0,
      commission_amount REAL NOT NULL DEFAULT 0,
      net_received REAL NOT NULL DEFAULT 0,
      treasury_account_code TEXT NOT NULL DEFAULT '1102',
      journal_entry_id INTEGER,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS hr_attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL,
      clock_in TEXT NOT NULL DEFAULT (datetime('now')),
      clock_out TEXT,
      worked_hours REAL NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      FOREIGN KEY (employee_id) REFERENCES users(id)
    );
    CREATE TABLE IF NOT EXISTS hr_adjustments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('advance','bonus','deduction')),
      amount REAL NOT NULL CHECK (amount > 0),
      month_ym TEXT NOT NULL,
      payment_account_code TEXT NOT NULL DEFAULT '1101',
      notes TEXT NOT NULL DEFAULT '',
      journal_entry_id INTEGER,
      is_settled INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (employee_id) REFERENCES users(id)
    );
    CREATE TABLE IF NOT EXISTS hr_payroll_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_no TEXT NOT NULL UNIQUE,
      month_ym TEXT NOT NULL,
      total_base REAL NOT NULL DEFAULT 0,
      total_bonuses REAL NOT NULL DEFAULT 0,
      total_deductions REAL NOT NULL DEFAULT 0,
      total_advances_deducted REAL NOT NULL DEFAULT 0,
      net_paid REAL NOT NULL DEFAULT 0,
      payment_account_code TEXT NOT NULL DEFAULT '1101',
      journal_entry_id INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS hr_payroll_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id INTEGER NOT NULL,
      employee_id INTEGER NOT NULL,
      employee_name_ar TEXT NOT NULL,
      base_salary REAL NOT NULL DEFAULT 0,
      worked_hours REAL NOT NULL DEFAULT 0,
      bonuses REAL NOT NULL DEFAULT 0,
      deductions REAL NOT NULL DEFAULT 0,
      advances_deducted REAL NOT NULL DEFAULT 0,
      net_salary REAL NOT NULL DEFAULT 0,
      FOREIGN KEY (run_id) REFERENCES hr_payroll_runs(id) ON DELETE CASCADE,
      FOREIGN KEY (employee_id) REFERENCES users(id)
    );
    CREATE TABLE IF NOT EXISTS treasury_transfers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transfer_no TEXT NOT NULL UNIQUE,
      from_account_code TEXT NOT NULL,
      to_account_code TEXT NOT NULL,
      amount REAL NOT NULL CHECK (amount > 0),
      notes TEXT NOT NULL DEFAULT '',
      created_by INTEGER,
      journal_entry_id INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS wallet_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('topup','spend','refund')),
      amount REAL NOT NULL CHECK (amount > 0),
      balance_after REAL NOT NULL DEFAULT 0,
      payment_method TEXT NOT NULL DEFAULT 'cash',
      order_id INTEGER,
      notes TEXT NOT NULL DEFAULT '',
      journal_entry_id INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (customer_id) REFERENCES customers(id)
    );
    CREATE TABLE IF NOT EXISTS gift_cards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      initial_amount REAL NOT NULL CHECK (initial_amount > 0),
      remaining_amount REAL NOT NULL DEFAULT 0,
      customer_name TEXT NOT NULL DEFAULT '',
      customer_phone TEXT NOT NULL DEFAULT '',
      payment_method TEXT NOT NULL DEFAULT 'cash',
      expires_at TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      journal_entry_id INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  if (!menuCols.has('is_combo')) {
    store.exec('ALTER TABLE menu_items ADD COLUMN is_combo INTEGER NOT NULL DEFAULT 0;');
  }
  if (!custCols.has('wallet_balance')) {
    store.exec('ALTER TABLE customers ADD COLUMN wallet_balance REAL NOT NULL DEFAULT 0;');
  }
  if (!orderCols.has('wallet_paid')) {
    store.exec('ALTER TABLE orders ADD COLUMN wallet_paid REAL NOT NULL DEFAULT 0;');
  }
  if (!orderCols.has('gift_card_paid')) {
    store.exec('ALTER TABLE orders ADD COLUMN gift_card_paid REAL NOT NULL DEFAULT 0;');
  }
  if (!orderCols.has('gift_card_code')) {
    store.exec("ALTER TABLE orders ADD COLUMN gift_card_code TEXT NOT NULL DEFAULT '';");
  }
  if (!orderCols.has('happy_hour_name')) {
    store.exec("ALTER TABLE orders ADD COLUMN happy_hour_name TEXT NOT NULL DEFAULT '';");
  }

  // Seed default delivery platforms idempotently
  const dpCount = Number(store.get<{ cnt: number }>('SELECT COUNT(*) as cnt FROM delivery_platforms')?.cnt ?? 0);
  if (dpCount === 0) {
    const defaults: Array<[string, string, number]> = [
      ['توصيل المطعم المباشر', 'In-House Delivery', 0],
      ['هنقرستيشن', 'HungerStation', 18],
      ['جاهز', 'Jahez', 15],
      ['طلبات', 'Talabat', 20],
      ['مرسول', 'Mrsool', 12],
    ];
    for (const [ar, en, comm] of defaults) {
      store.run(
        `INSERT OR IGNORE INTO delivery_platforms (name_ar, name_en, commission_percent) VALUES (?, ?, ?)`,
        [ar, en, comm],
      );
    }
  }

  // Ensure v2.2 & v3.0 GL accounts exist on seeded databases
  const acctCount = Number(store.get<{ cnt: number }>('SELECT COUNT(*) as cnt FROM accounts')?.cnt ?? 0);
  if (acctCount > 0) {
    store.run(
      `INSERT OR IGNORE INTO accounts (code, name_ar, name_en, type, subtype, is_system)
       VALUES ('4104', 'إيرادات رسوم التوصيل', 'Delivery Fee Revenue', 'revenue', 'sales', 1)`,
    );
    store.run(
      `INSERT OR IGNORE INTO accounts (code, name_ar, name_en, type, subtype, is_system)
       VALUES ('1105', 'ذمم العملاء الآجلة', 'Customer Accounts Receivable', 'asset', 'receivable', 1)`,
    );
    store.run(
      `INSERT OR IGNORE INTO accounts (code, name_ar, name_en, type, subtype, is_system)
       VALUES ('1106', 'الخزنة الرئيسية', 'Main Safe Vault', 'asset', 'cash', 1)`,
    );
    store.run(
      `INSERT OR IGNORE INTO accounts (code, name_ar, name_en, type, subtype, is_system)
       VALUES ('1107', 'المحافظ الإلكترونية (STC Pay / فودافون كاش)', 'Digital Wallets (STC Pay / E-Wallets)', 'asset', 'bank', 1)`,
    );
    store.run(
      `INSERT OR IGNORE INTO accounts (code, name_ar, name_en, type, subtype, is_system)
       VALUES ('2105', 'محافظ العملاء وبطاقات الهدايا', 'Customer Wallets & Gift Cards Liability', 'liability', 'wallet', 1)`,
    );
  }

  // =========================================================================
  // v4.0.0 IDEMPOTENT UPGRADE:
  // 1. Custom Commercial Sub-Printers (kitchen_printers + category/item links)
  // 2. Security & Auth (users.pin_hash, auth_sessions, dining_tables.qr_pin)
  // 3. Accounting Fixes (orders.delivery_platform_id)
  // 4. Smart Ingredient Cost-Spike Alerts (ingredient_cost_alerts)
  // 5. Cloud Backup & Owner Daily Summary settings
  // 6. Instant Customer Feedback via QR (customer_feedback)
  // 7. Multi-Branch & Central Kitchen (branches, branch_stock, branch_transfers)
  // 8. ZATCA Phase 2 (UBL 2.1 XML, ICV, PIH, Hash Chain, CSID settings)
  // =========================================================================
  store.exec(`
    CREATE TABLE IF NOT EXISTS kitchen_printers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name_ar TEXT NOT NULL,
      name_en TEXT NOT NULL DEFAULT '',
      device_name TEXT NOT NULL DEFAULT '',
      header_title_ar TEXT NOT NULL DEFAULT '',
      header_title_en TEXT NOT NULL DEFAULT '',
      paper_width TEXT NOT NULL DEFAULT '80mm',
      copies INTEGER NOT NULL DEFAULT 1,
      auto_print INTEGER NOT NULL DEFAULT 1,
      color TEXT NOT NULL DEFAULT '#b45309',
      is_active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 10,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS auth_sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      role TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      expires_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS ingredient_cost_alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      inventory_item_id INTEGER NOT NULL,
      ingredient_name_ar TEXT NOT NULL,
      ingredient_name_en TEXT NOT NULL DEFAULT '',
      old_avg_cost REAL NOT NULL DEFAULT 0,
      new_avg_cost REAL NOT NULL DEFAULT 0,
      increase_pct REAL NOT NULL DEFAULT 0,
      affected_items_json TEXT NOT NULL DEFAULT '[]',
      is_dismissed INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (inventory_item_id) REFERENCES inventory_items(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS customer_feedback (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER,
      table_id INTEGER,
      table_name TEXT NOT NULL DEFAULT '',
      rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
      food_rating INTEGER NOT NULL DEFAULT 5,
      service_rating INTEGER NOT NULL DEFAULT 5,
      speed_rating INTEGER NOT NULL DEFAULT 5,
      comment TEXT NOT NULL DEFAULT '',
      customer_name TEXT NOT NULL DEFAULT '',
      customer_phone TEXT NOT NULL DEFAULT '',
      is_complaint INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','resolved')),
      manager_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS branches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name_ar TEXT NOT NULL,
      name_en TEXT NOT NULL DEFAULT '',
      is_central_kitchen INTEGER NOT NULL DEFAULT 0,
      is_main INTEGER NOT NULL DEFAULT 0,
      address TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      vat_number TEXT NOT NULL DEFAULT '',
      cr_number TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS branch_stock (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      branch_id INTEGER NOT NULL,
      inventory_item_id INTEGER NOT NULL,
      quantity REAL NOT NULL DEFAULT 0,
      avg_cost REAL NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (branch_id, inventory_item_id),
      FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE,
      FOREIGN KEY (inventory_item_id) REFERENCES inventory_items(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS branch_transfers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transfer_no TEXT NOT NULL UNIQUE,
      from_branch_id INTEGER NOT NULL,
      to_branch_id INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','completed','cancelled')),
      total_cost REAL NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      created_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      completed_at TEXT,
      FOREIGN KEY (from_branch_id) REFERENCES branches(id),
      FOREIGN KEY (to_branch_id) REFERENCES branches(id)
    );
    CREATE TABLE IF NOT EXISTS branch_transfer_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transfer_id INTEGER NOT NULL,
      inventory_item_id INTEGER NOT NULL,
      quantity REAL NOT NULL CHECK (quantity > 0),
      unit_cost REAL NOT NULL DEFAULT 0,
      line_total REAL NOT NULL DEFAULT 0,
      FOREIGN KEY (transfer_id) REFERENCES branch_transfers(id) ON DELETE CASCADE,
      FOREIGN KEY (inventory_item_id) REFERENCES inventory_items(id)
    );
  `);

  const userCols = new Set(store.all<{ name: string }>('PRAGMA table_info(users)').map((c) => c.name));
  if (!userCols.has('pin_hash')) {
    store.exec("ALTER TABLE users ADD COLUMN pin_hash TEXT NOT NULL DEFAULT '';");
  }

  const tableCols = new Set(store.all<{ name: string }>('PRAGMA table_info(dining_tables)').map((c) => c.name));
  if (!tableCols.has('qr_pin')) {
    store.exec("ALTER TABLE dining_tables ADD COLUMN qr_pin TEXT NOT NULL DEFAULT '';");
  }
  // Auto-populate deterministic 4-digit table QR verification PINs for existing tables
  const tablesWithoutPin = store.all<{ id: number }>("SELECT id FROM dining_tables WHERE COALESCE(qr_pin, '') = ''");
  for (const t of tablesWithoutPin) {
    const pin = String(1000 + ((Number(t.id) * 7919) % 8999));
    store.run('UPDATE dining_tables SET qr_pin = ? WHERE id = ?', [pin, t.id]);
  }

  const catColsV4 = new Set(store.all<{ name: string }>('PRAGMA table_info(menu_categories)').map((c) => c.name));
  if (!catColsV4.has('kitchen_printer_id')) {
    store.exec('ALTER TABLE menu_categories ADD COLUMN kitchen_printer_id INTEGER;');
  }
  if (!menuCols.has('kitchen_printer_id')) {
    store.exec('ALTER TABLE menu_items ADD COLUMN kitchen_printer_id INTEGER;');
  }

  const orderColsV4 = new Set(store.all<{ name: string }>('PRAGMA table_info(orders)').map((c) => c.name));
  const addOrderCol = (name: string, def: string) => {
    if (!orderColsV4.has(name)) {
      store.exec(`ALTER TABLE orders ADD COLUMN ${name} ${def};`);
    }
  };
  addOrderCol('delivery_platform_id', 'INTEGER');
  addOrderCol('branch_id', 'INTEGER NOT NULL DEFAULT 1');
  addOrderCol('zatca_uuid', "TEXT NOT NULL DEFAULT ''");
  addOrderCol('zatca_icv', 'INTEGER NOT NULL DEFAULT 0');
  addOrderCol('zatca_hash', "TEXT NOT NULL DEFAULT ''");
  addOrderCol('zatca_prev_hash', "TEXT NOT NULL DEFAULT ''");
  addOrderCol('zatca_xml', "TEXT NOT NULL DEFAULT ''");
  addOrderCol('zatca_status', "TEXT NOT NULL DEFAULT 'pending'");

  const expColsV4 = new Set(store.all<{ name: string }>('PRAGMA table_info(expenses)').map((c) => c.name));
  if (!expColsV4.has('branch_id')) {
    store.exec('ALTER TABLE expenses ADD COLUMN branch_id INTEGER NOT NULL DEFAULT 1;');
  }

  const setColsV4 = new Set(store.all<{ name: string }>('PRAGMA table_info(settings)').map((c) => c.name));
  const addSetCol = (name: string, def: string) => {
    if (!setColsV4.has(name)) {
      store.exec(`ALTER TABLE settings ADD COLUMN ${name} ${def};`);
    }
  };
  addSetCol('enforce_api_auth', 'INTEGER NOT NULL DEFAULT 1');
  addSetCol('cloud_sync_path', "TEXT NOT NULL DEFAULT ''");
  addSetCol('cloud_sync_enabled', 'INTEGER NOT NULL DEFAULT 0');
  addSetCol('last_cloud_sync_at', "TEXT NOT NULL DEFAULT ''");
  addSetCol('owner_whatsapp', "TEXT NOT NULL DEFAULT ''");
  addSetCol('owner_email', "TEXT NOT NULL DEFAULT ''");
  addSetCol('owner_webhook_url', "TEXT NOT NULL DEFAULT ''");
  addSetCol('zatca_phase', 'INTEGER NOT NULL DEFAULT 1');
  addSetCol('zatca_env', "TEXT NOT NULL DEFAULT 'sandbox'");
  addSetCol('zatca_crn', "TEXT NOT NULL DEFAULT ''");
  addSetCol('zatca_street', "TEXT NOT NULL DEFAULT ''");
  addSetCol('zatca_building', "TEXT NOT NULL DEFAULT ''");
  addSetCol('zatca_district', "TEXT NOT NULL DEFAULT ''");
  addSetCol('zatca_city', "TEXT NOT NULL DEFAULT 'الرياض'");
  addSetCol('zatca_postal_code', "TEXT NOT NULL DEFAULT ''");
  addSetCol('zatca_csid', "TEXT NOT NULL DEFAULT ''");
  addSetCol('zatca_private_key', "TEXT NOT NULL DEFAULT ''");
  addSetCol('zatca_icv_counter', 'INTEGER NOT NULL DEFAULT 0');
  addSetCol('zatca_last_hash', "TEXT NOT NULL DEFAULT ''");
  addSetCol('active_branch_id', 'INTEGER NOT NULL DEFAULT 1');

  // Seed default Main Branch idempotently
  const branchCount = Number(store.get<{ cnt: number }>('SELECT COUNT(*) as cnt FROM branches')?.cnt ?? 0);
  if (branchCount === 0) {
    store.run(
      `INSERT INTO branches (id, code, name_ar, name_en, is_central_kitchen, is_main, address, phone, is_active)
       VALUES (1, 'BR-01', 'الفرع الرئيسي', 'Main Branch', 0, 1, '', '', 1)`,
    );
  }

  // Backfill orders.delivery_platform_id for historical delivery orders
  store.exec(`
    UPDATE orders
    SET delivery_platform_id = (
      SELECT dp.id FROM delivery_platforms dp
      WHERE dp.name_en = orders.delivery_provider OR dp.name_ar = orders.delivery_provider
      LIMIT 1
    )
    WHERE order_type = 'delivery' AND delivery_platform_id IS NULL AND COALESCE(delivery_provider, '') != '';
  `);
}
