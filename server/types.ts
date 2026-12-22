export type AccountType = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
export type UserRole = 'admin' | 'accountant' | 'cashier' | 'chef' | 'waiter';
export type OrderType = 'dine_in' | 'takeaway' | 'delivery';
export type PaymentMethod = 'cash' | 'card' | 'delivery' | 'split';

export type BusinessType = 'full_restaurant' | 'fast_food' | 'cafe' | 'cloud_kitchen';

export interface RestaurantSettings {
  id: number;
  restaurant_name_ar: string;
  restaurant_name_en: string;
  vat_number: string;
  cr_number: string;
  address_ar: string;
  address_en: string;
  phone: string;
  currency_code: string;
  currency_symbol_ar: string;
  currency_symbol_en: string;
  tax_name_ar: string;
  tax_name_en: string;
  tax_rate: number;
  tax_inclusive: number; // 0 = exclusive, 1 = inclusive
  enable_zatca_qr: number;
  receipt_footer_ar: string;
  receipt_footer_en: string;
  preset_key: string;
  business_type: BusinessType;
  setup_completed: number;
  require_pin_on_startup: number;
  tax_enabled: number;
  printer_name: string;
  kitchen_printer_name: string;
  invoice_format: '80mm' | 'a4';
  default_delivery_fee: number;
  auto_backup_enabled?: number;
  auto_backup_dir?: string;
  last_auto_backup_date?: string;
  last_auto_backup_file?: string;
  backup_keep_days?: number;
  auto_print_receipt?: number;
  auto_print_kitchen?: number;
  open_cash_drawer?: number;
  loyalty_enabled?: number;
  loyalty_points_per_currency?: number;
  loyalty_point_value?: number;
  enforce_api_auth?: number;
  cloud_sync_path?: string;
  cloud_sync_enabled?: number;
  last_cloud_sync_at?: string;
  owner_whatsapp?: string;
  owner_email?: string;
  owner_webhook_url?: string;
  zatca_phase?: number;
  zatca_env?: 'sandbox' | 'simulation' | 'production';
  zatca_crn?: string;
  zatca_street?: string;
  zatca_building?: string;
  zatca_district?: string;
  zatca_city?: string;
  zatca_postal_code?: string;
  zatca_csid?: string;
  zatca_private_key?: string;
  zatca_icv_counter?: number;
  zatca_last_hash?: string;
  active_branch_id?: number;
}

export type KitchenStatus = 'pending' | 'preparing' | 'ready' | 'served';

export interface JournalLineInput {
  account_code: string;
  debit: number;
  credit: number;
  memo?: string;
}

export interface JournalEntryInput {
  entry_date?: string;
  description_ar: string;
  description_en: string;
  reference_type?: string;
  reference_id?: string | number | null;
  created_by?: number | null;
  lines: JournalLineInput[];
}
