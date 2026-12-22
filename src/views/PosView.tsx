import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  Calendar,
  CheckCircle2,
  CreditCard,
  Edit3,
  FileText,
  Filter,
  Gift,
  History,
  Image as ImageIcon,
  KeyRound,
  Layers,
  MapPin,
  MessageSquarePlus,
  Minus,
  Monitor,
  Phone,
  Plus,
  QrCode,
  RotateCcw,
  Scissors,
  Search,
  ShoppingBag,
  Smartphone,
  Sparkles,
  Tag,
  Ticket,
  Trash2,
  Truck,
  Tv,
  Upload,
  UserCheck,
  UtensilsCrossed,
  Wallet,
  X,
} from 'lucide-react';
import { api, canAccessPage, compressImageFile, fmtMoney, playChime } from '../api';
import { broadcastCustomerDisplay, triggerAutoKitchenPrint, triggerAutoReceiptAndDrawer } from '../autoPrint';
import { InvoiceModal } from '../components/InvoiceModal';
import { ModifierPickerModal } from '../components/ModifierPickerModal';
import { TableOrderManagerModal } from '../components/TableOrderManagerModal';
import { DICT, pickName, type Lang } from '../i18n';

interface PosProps {
  lang: Lang;
  settings: any;
  currentUser: any;
  initialSubTab?: 'terminal' | 'tables' | 'history';
  onToast: (msg: string, isError?: boolean) => void;
  onDataChanged: () => void;
  onNavigateCatalog?: () => void;
  onNavigateShifts?: () => void;
}

interface CartItem {
  menu_item_id: number;
  name_ar: string;
  name_en: string;
  price: number;
  quantity: number;
  notes?: string;
}

const PRESET_DISH_IMAGES = [
  { label_ar: 'مشويات', label_en: 'Grills', url: './images/dishes/mixed_grill.jpg' },
  { label_ar: 'شاورما', label_en: 'Shawarma', url: './images/dishes/shawarma.jpg' },
  { label_ar: 'برجر', label_en: 'Burger', url: './images/dishes/burger.jpg' },
  { label_ar: 'مقبلات', label_en: 'Appetizers', url: './images/dishes/appetizers.jpg' },
  { label_ar: 'عصائر', label_en: 'Drinks', url: './images/dishes/juice.jpg' },
  { label_ar: 'حلويات', label_en: 'Desserts', url: './images/dishes/kunafa.jpg' },
];

const QUICK_NOTE_CHIPS = [
  { ar: 'بدون بصل', en: 'No Onion' },
  { ar: 'حار 🌶️', en: 'Spicy 🌶️' },
  { ar: 'إكسترا صوص', en: 'Extra Sauce' },
  { ar: 'بدون مخلل', en: 'No Pickles' },
];

export function PosView({
  lang,
  settings,
  currentUser,
  initialSubTab = 'terminal',
  onToast,
  onDataChanged,
  onNavigateCatalog,
  onNavigateShifts,
}: PosProps) {
  const t = DICT[lang];
  const isAr = lang === 'ar';
  const sym = isAr ? settings?.currency_symbol_ar : settings?.currency_symbol_en;
  const taxEnabled = settings?.tax_enabled !== 0;

  const canRefund = !currentUser?.role || currentUser.role === 'admin' || currentUser.role === 'accountant';
  const canManageCatalog = canAccessPage(currentUser?.role, 'catalog');

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [subTab, setSubTab] = useState<'terminal' | 'tables' | 'history'>(initialSubTab);
  const [categories, setCategories] = useState<any[]>([]);
  const [menuItems, setMenuItems] = useState<any[]>([]);
  const [tables, setTables] = useState<any[]>([]);
  const [orders, setOrders] = useState<any[]>([]);
  const [drivers, setDrivers] = useState<any[]>([]);
  const [selectedCat, setSelectedCat] = useState<number | 'all'>('all');
  const [search, setSearch] = useState('');

  // History search & filters
  const [histSearch, setHistSearch] = useState('');
  const [histStatus, setHistStatus] = useState<'all' | 'paid' | 'refunded' | 'open'>('all');
  const [histType, setHistType] = useState<'all' | 'dine_in' | 'takeaway' | 'delivery'>('all');
  const [histFrom, setHistFrom] = useState('');
  const [histTo, setHistTo] = useState('');

  // Refund confirmation modal
  const [refundTarget, setRefundTarget] = useState<any>(null);
  const [refundRestock, setRefundRestock] = useState(true);
  const [refunding, setRefunding] = useState(false);

  // Cart state (default order channel adapts to business_type chosen in Setup Wizard)
  const defaultOrderType: 'dine_in' | 'takeaway' | 'delivery' =
    settings?.business_type === 'cloud_kitchen'
      ? 'delivery'
      : settings?.business_type === 'fast_food' || settings?.business_type === 'cafe'
        ? 'takeaway'
        : 'dine_in';
  const [orderType, setOrderType] = useState<'dine_in' | 'takeaway' | 'delivery'>(defaultOrderType);
  const [selectedTableId, setSelectedTableId] = useState<number | ''>('');
  const [deliveryProvider, setDeliveryProvider] = useState('In-House Delivery');
  const [selectedDriverId, setSelectedDriverId] = useState<string>('');
  const [deliveryFee, setDeliveryFee] = useState<string>(
    defaultOrderType === 'delivery' ? String(settings?.default_delivery_fee ?? 0) : '0',
  );
  const [showQuickDriver, setShowQuickDriver] = useState(false);
  const [quickDriverName, setQuickDriverName] = useState('');
  const [quickDriverPhone, setQuickDriverPhone] = useState('');

  // Smart CRM Customer Auto-Fill state
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerAddress, setCustomerAddress] = useState('');
  const [matchedCustomer, setMatchedCustomer] = useState<any>(null);
  const [customerMatches, setCustomerMatches] = useState<any[]>([]);
  const lastAutoFilledPhoneRef = useRef<string>('');

  // Flexible Discount (Percentage OR Fixed Amount)
  const [discountMode, setDiscountMode] = useState<'percent' | 'fixed'>('percent');
  const [discountValue, setDiscountValue] = useState<string>('0');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [openNoteItemId, setOpenNoteItemId] = useState<number | null>(null);

  // Quick Add Product Modal directly from POS
  const [showAddProduct, setShowAddProduct] = useState(false);
  const [productForm, setProductForm] = useState({
    category_id: '1',
    name_ar: '',
    name_en: '',
    price: '',
    image_url: '',
  });

  // Current open cashier shift (selling is blocked without one)
  const [openShift, setOpenShift] = useState<any>(undefined);

  // Dining Tables Add/Edit Modal
  const [showTableModal, setShowTableModal] = useState(false);
  const [editingTable, setEditingTable] = useState<any>(null);
  const [tableForm, setTableForm] = useState({
    code: '',
    name_ar: '',
    name_en: '',
    seats: '4',
    status: 'available',
  });

  // Payment modal state
  const [showPayModal, setShowPayModal] = useState(false);
  const [settlingOrderId, setSettlingOrderId] = useState<number | null>(null);
  const [settlingOrderTotal, setSettlingOrderTotal] = useState<number>(0);
  const [paymentMethod, setPaymentMethod] = useState<
    'cash' | 'card' | 'delivery' | 'split' | 'credit' | 'wallet' | 'gift_card'
  >('cash');
  const [cashTendered, setCashTendered] = useState<string>('');
  const [splitCash, setSplitCash] = useState<string>('0');
  const [payError, setPayError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // v2.2.0 + v3.0.0: B2B Tax Invoice, Coupons, Loyalty, Modifiers, Table Manager, Happy Hour, Wallet, Gift Cards, QR & Reservations
  const [isB2bInvoice, setIsB2bInvoice] = useState(false);
  const [buyerCompanyName, setBuyerCompanyName] = useState('');
  const [buyerVatNumber, setBuyerVatNumber] = useState('');
  const [buyerCrNumber, setBuyerCrNumber] = useState('');
  const [buyerAddress, setBuyerAddress] = useState('');
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<any>(null);
  const [loyaltyRedeemed, setLoyaltyRedeemed] = useState<number>(0);
  const [modifierItem, setModifierItem] = useState<any>(null);
  const [managingTable, setManagingTable] = useState<any>(null);
  const [activeHappyHours, setActiveHappyHours] = useState<any[]>([]);
  const [appliedHappyHour, setAppliedHappyHour] = useState<any>(null);
  const [giftCardCode, setGiftCardCode] = useState('');
  const [giftCardInfo, setGiftCardInfo] = useState<any>(null);
  const [qrModalData, setQrModalData] = useState<any>(null);
  const [reservations, setReservations] = useState<any[]>([]);
  const [showResModal, setShowResModal] = useState(false);
  const [resForm, setResForm] = useState({
    table_id: '',
    customer_name: '',
    customer_phone: '',
    party_size: '4',
    reserved_at: new Date(Date.now() + 3600000).toISOString().slice(0, 16),
    notes: '',
  });

  // Receipt / Invoice modal state
  const [receiptOrder, setReceiptOrder] = useState<any>(null);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  // Sync default delivery fee when switching order channel
  useEffect(() => {
    if (orderType === 'delivery') {
      setDeliveryFee((prev) =>
        Number(prev) > 0 ? prev : String(settings?.default_delivery_fee ?? 0),
      );
    } else {
      setDeliveryFee('0');
    }
  }, [orderType, settings?.default_delivery_fee]);

  // Debounced Customer Phone Auto-Lookup from CRM
  useEffect(() => {
    const trimmed = customerPhone.trim();
    if (trimmed.length < 3) {
      setMatchedCustomer(null);
      setCustomerMatches([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await api(`/api/customers/lookup?phone=${encodeURIComponent(trimmed)}`);
        setMatchedCustomer(res?.exact || null);
        setCustomerMatches(res?.matches || []);
        if (res?.exact && lastAutoFilledPhoneRef.current !== res.exact.phone) {
          lastAutoFilledPhoneRef.current = res.exact.phone;
          if (!customerName.trim() && res.exact.name) {
            setCustomerName(res.exact.name);
          }
          if (!customerAddress.trim() && res.exact.address) {
            setCustomerAddress(res.exact.address);
          }
          if (res.exact.company_name && !buyerCompanyName) setBuyerCompanyName(res.exact.company_name);
          if (res.exact.vat_number && !buyerVatNumber) setBuyerVatNumber(res.exact.vat_number);
          if (res.exact.cr_number && !buyerCrNumber) setBuyerCrNumber(res.exact.cr_number);
        }
      } catch {
        // ignore lookup error
      }
    }, 150);
    return () => clearTimeout(timer);
  }, [customerPhone]);

  const applyCustomerMatch = (c: any) => {
    lastAutoFilledPhoneRef.current = c.phone;
    setCustomerPhone(c.phone || '');
    setCustomerName(c.name || '');
    if (c.address) setCustomerAddress(c.address);
    setMatchedCustomer(c);
    setCustomerMatches([]);
  };

  const buildOrdersQuery = () => {
    const params = new URLSearchParams({ limit: '150' });
    if (histSearch.trim()) params.set('search', histSearch.trim());
    if (histStatus !== 'all') params.set('status', histStatus);
    if (histType !== 'all') params.set('order_type', histType);
    if (histFrom) params.set('from', histFrom);
    if (histTo) params.set('to', histTo);
    return `/api/orders?${params.toString()}`;
  };

  const loadAll = async () => {
    const [menuRes, tablesRes, ordersRes, driversRes, shiftRes, hhRes, resList] = await Promise.all([
      api('/api/menu'),
      api('/api/tables'),
      api(buildOrdersQuery()),
      api('/api/drivers'),
      api('/api/shifts/current').catch(() => null),
      api('/api/happy-hours/active').catch(() => ({ active: [] })),
      api('/api/reservations').catch(() => []),
    ]);
    setOpenShift(shiftRes || null);
    setCategories(menuRes.categories || []);
    setMenuItems(menuRes.items || []);
    setTables(tablesRes || []);
    setOrders(ordersRes || []);
    setDrivers((driversRes || []).filter((d: any) => d.is_active !== 0));
    setActiveHappyHours(hhRes?.active || []);
    setReservations(resList || []);
  };

  const loadHistoryOnly = async () => {
    const ordersRes = await api(buildOrdersQuery());
    setOrders(ordersRes || []);
  };

  useEffect(() => {
    loadAll();
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadHistoryOnly().catch(() => {});
    }, 180);
    return () => clearTimeout(timer);
  }, [histSearch, histStatus, histType, histFrom, histTo]);

  const filteredMenu = useMemo(() => {
    return menuItems.filter((item) => {
      if (item.is_available === 0) return false;
      if (selectedCat !== 'all' && item.category_id !== selectedCat) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          item.name_ar.toLowerCase().includes(q) ||
          item.name_en.toLowerCase().includes(q) ||
          item.sku.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [menuItems, selectedCat, search]);

  const pushCartItem = (item: any, customPrice?: number, extraNote?: string) => {
    const price = customPrice !== undefined ? customPrice : Number(item.price);
    const note = String(extraNote || '').trim();
    setCart((prev) => {
      const idx = prev.findIndex(
        (c) => c.menu_item_id === item.id && c.price === price && (c.notes || '') === note,
      );
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], quantity: next[idx].quantity + 1 };
        return next;
      }
      return [
        ...prev,
        {
          menu_item_id: item.id,
          name_ar: item.name_ar,
          name_en: item.name_en,
          price,
          quantity: 1,
          notes: note,
        },
      ];
    });
  };

  const addToCart = (item: any) => {
    if (Array.isArray(item.modifiers) && item.modifiers.length > 0) {
      setModifierItem(item);
      return;
    }
    pushCartItem(item);
  };

  const handleApplyCoupon = async () => {
    const code = couponInput.trim().toUpperCase();
    if (!code) return;
    try {
      const res = await api('/api/coupons/validate', {
        method: 'POST',
        body: JSON.stringify({ code, order_total: totals.rawSum }),
      });
      if (res?.coupon) {
        setAppliedCoupon(res.coupon);
        setDiscountMode(res.coupon.discount_type === 'fixed' ? 'fixed' : 'percent');
        setDiscountValue(String(res.coupon.discount_value));
        onToast(isAr ? `تم تطبيق الكوبون ${res.coupon.code} بنجاح` : `Coupon ${res.coupon.code} applied`);
      }
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const openCustomerDisplay = () => {
    if (window.laserDesktop?.openCustomerDisplay) {
      window.laserDesktop.openCustomerDisplay();
    } else {
      const base = window.location.href.split('?')[0];
      window.open(`${base}?display=customer`, 'mahmoud_customer_display', 'width=960,height=680');
    }
  };

  const openPickupQueue = () => {
    const base = window.location.href.split('?')[0];
    window.open(`${base}?display=queue`, 'mahmoud_pickup_queue', 'width=1280,height=760');
  };

  const openWaiterPad = () => {
    const base = window.location.href.split('?')[0];
    window.open(`${base}?display=waiter`, 'mahmoud_waiter_pad', 'width=460,height=820');
  };

  const handleOpenDrawerNoSale = async () => {
    try {
      await api('/api/audit-logs/drawer-open', {
        method: 'POST',
        body: JSON.stringify({
          user_id: currentUser?.id,
          user_name: currentUser?.name_ar || 'Cashier',
          reason: isAr ? 'فتح درج الكاشير يدوياً بدون عملية بيع' : 'Manual no-sale cash drawer open',
        }),
      });
      if (window.laserDesktop?.openCashDrawer) {
        await window.laserDesktop.openCashDrawer({ printerName: settings?.printer_name || '' });
      }
      onToast(isAr ? 'تم فتح الدرج وتسجيل العملية في تقرير الرقابة' : 'Cash drawer opened & logged to Loss Prevention');
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleValidateGiftCard = async () => {
    const code = giftCardCode.trim().toUpperCase();
    if (!code) return;
    try {
      const res = await api('/api/gift-cards/validate', {
        method: 'POST',
        body: JSON.stringify({ code }),
      });
      setGiftCardInfo(res.card);
      setPayError('');
      onToast(
        isAr
          ? `بطاقة الهدية صالحة — الرصيد المتاح: ${fmtMoney(res.card.remaining_amount, sym)}`
          : `Gift Card valid — Balance: ${fmtMoney(res.card.remaining_amount, sym)}`,
      );
    } catch (e: any) {
      setGiftCardInfo(null);
      setPayError(e.message);
    }
  };

  const openTableQrModal = async (tb: any) => {
    try {
      const data = await api(`/api/tables/${tb.id}/qr`);
      setQrModalData(data);
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleSaveReservation = async () => {
    if (!resForm.customer_name.trim() || !resForm.reserved_at) {
      onToast(isAr ? 'يرجى إدخال اسم العميل وموعد الحجز' : 'Enter customer name & reservation time', true);
      return;
    }
    try {
      await api('/api/reservations', {
        method: 'POST',
        body: JSON.stringify({
          table_id: resForm.table_id ? Number(resForm.table_id) : null,
          customer_name: resForm.customer_name.trim(),
          customer_phone: resForm.customer_phone.trim(),
          party_size: Number(resForm.party_size || 2),
          reserved_at: resForm.reserved_at,
          notes: resForm.notes.trim(),
        }),
      });
      setShowResModal(false);
      setResForm({
        table_id: '',
        customer_name: '',
        customer_phone: '',
        party_size: '4',
        reserved_at: new Date(Date.now() + 3600000).toISOString().slice(0, 16),
        notes: '',
      });
      await loadAll();
      onToast(isAr ? 'تم تسجيل حجز الطاولة بنجاح' : 'Table reservation confirmed');
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleReservationStatus = async (id: number, status: 'seated' | 'completed' | 'cancelled') => {
    try {
      await api(`/api/reservations/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await loadAll();
      onToast(isAr ? 'تم تحديث حالة الحجز' : 'Reservation status updated');
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const updateQty = (menuItemId: number, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) => (c.menu_item_id === menuItemId ? { ...c, quantity: c.quantity + delta } : c))
        .filter((c) => c.quantity > 0),
    );
  };

  const updateItemNote = (menuItemId: number, noteText: string) => {
    setCart((prev) =>
      prev.map((c) => (c.menu_item_id === menuItemId ? { ...c, notes: noteText } : c)),
    );
  };

  const appendQuickNote = (menuItemId: number, chipLabel: string) => {
    setCart((prev) =>
      prev.map((c) => {
        if (c.menu_item_id !== menuItemId) return c;
        const cur = (c.notes || '').trim();
        if (cur.includes(chipLabel)) return c;
        return { ...c, notes: cur ? `${cur}، ${chipLabel}` : chipLabel };
      }),
    );
  };

  const hasDeliveryFee =
    orderType === 'delivery' || (showPayModal && !settlingOrderId && paymentMethod === 'delivery');

  const totals = useMemo(() => {
    if (!cart.length) {
      return { rawSum: 0, subtotal: 0, discount: 0, deliveryFee: 0, tax: 0, grand: 0 };
    }
    const rawSum = cart.reduce((s, c) => s + c.price * c.quantity, 0);
    const taxRate = taxEnabled ? Number(settings?.tax_rate ?? 15) : 0;
    const numDisc = Math.max(0, Number(discountValue || 0));
    const discountGross =
      discountMode === 'percent'
        ? Math.min(rawSum, (rawSum * Math.min(100, numDisc)) / 100)
        : Math.min(rawSum, numDisc);
    const feeInput = hasDeliveryFee ? Math.max(0, Number(deliveryFee || 0)) : 0;

    if (!taxEnabled || taxRate <= 0) {
      const grand = Math.max(0, rawSum - discountGross) + feeInput;
      return { rawSum, subtotal: rawSum, discount: discountGross, deliveryFee: feeInput, tax: 0, grand };
    }
    if (settings?.tax_inclusive) {
      const afterDiscInc = Math.max(0, rawSum - discountGross);
      const grand = afterDiscInc + feeInput;
      const subtotalNet = rawSum / (1 + taxRate / 100);
      const netItemsAfterDisc = afterDiscInc / (1 + taxRate / 100);
      const feeNet = feeInput / (1 + taxRate / 100);
      const tax = grand - netItemsAfterDisc - feeNet;
      return { rawSum, subtotal: subtotalNet, discount: discountGross, deliveryFee: feeInput, tax, grand };
    } else {
      const afterDisc = Math.max(0, rawSum - discountGross);
      const taxableBase = afterDisc + feeInput;
      const tax = (taxableBase * taxRate) / 100;
      const grand = taxableBase + tax;
      return { rawSum, subtotal: rawSum, discount: discountGross, deliveryFee: feeInput, tax, grand };
    }
  }, [cart, discountMode, discountValue, deliveryFee, hasDeliveryFee, settings, taxEnabled]);

  const shiftBlocked = openShift === null;
  const selectedTable = selectedTableId ? tables.find((tb) => tb.id === Number(selectedTableId)) : null;
  const appendMode =
    orderType === 'dine_in' && !!selectedTable && selectedTable.status === 'occupied' && !!selectedTable.active_order_id;

  const warnNoShift = () => {
    onToast(
      isAr ? 'لا يمكن البيع قبل فتح وردية — افتح وردية من صفحة الورديات أولاً' : 'Open a shift before selling',
      true,
    );
  };

  const openCheckoutModal = () => {
    if (!cart.length) return;
    if (shiftBlocked) {
      warnNoShift();
      return;
    }
    if (appendMode) {
      handleAppendToOpenOrder();
      return;
    }
    setPayError('');
    setSettlingOrderId(null);
    setSettlingOrderTotal(totals.grand);
    setPaymentMethod(orderType === 'delivery' ? 'delivery' : 'cash');
    setCashTendered(totals.grand.toFixed(2));
    setSplitCash((totals.grand / 2).toFixed(2));
    setShowPayModal(true);
  };

  // Global POS Keyboard Shortcuts: F2 (Focus Search/Barcode), F4 (Checkout), F8 (Clear Cart)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (showPayModal || showAddProduct || showTableModal || receiptOrder || refundTarget) return;
      if (subTab !== 'terminal') return;
      if (e.key === 'F2') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      } else if (e.key === 'F4') {
        if (cart.length > 0) {
          e.preventDefault();
          openCheckoutModal();
        }
      } else if (e.key === 'F8') {
        if (cart.length > 0) {
          e.preventDefault();
          setCart([]);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [subTab, cart, showPayModal, showAddProduct, showTableModal, receiptOrder, refundTarget, totals.grand]);

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    const q = search.trim().toLowerCase();
    if (!q) return;
    // Exact barcode / SKU match first, otherwise single filtered result
    const exactSku = menuItems.find(
      (item) => item.is_available !== 0 && String(item.sku || '').toLowerCase() === q,
    );
    const target = exactSku || (filteredMenu.length === 1 ? filteredMenu[0] : null);
    if (target) {
      e.preventDefault();
      addToCart(target);
      setSearch('');
      playChime('checkout');
    }
  };

  // Live broadcast cart & totals to Second-Screen Customer Display
  useEffect(() => {
    if (cart.length > 0) {
      broadcastCustomerDisplay({
        restaurantName: settings?.restaurant_name_ar || 'Mahmoud restaurant',
        currencySymbol: sym || 'ر.س',
        items: cart,
        subtotal: totals.subtotal,
        discount: totals.discount,
        deliveryFee: totals.deliveryFee,
        tax: totals.tax,
        grandTotal: totals.grand,
        status: 'browsing',
        updatedAt: Date.now(),
      });
    }
  }, [cart, totals, settings?.restaurant_name_ar, sym]);

  const handleHoldTableOrder = async () => {
    if (shiftBlocked) {
      warnNoShift();
      return;
    }
    if (!cart.length || !selectedTableId) {
      onToast(isAr ? 'يرجى اختيار طاولة وإضافة أصناف أولاً' : 'Select a table and add items first', true);
      return;
    }
    if (appendMode) {
      await handleAppendToOpenOrder();
      return;
    }
    setSubmitting(true);
    try {
      const tableLabel = selectedTable ? `${selectedTable.code}` : String(selectedTableId);
      const created = await api('/api/orders', {
        method: 'POST',
        body: JSON.stringify({
          order_type: 'dine_in',
          table_id: Number(selectedTableId),
          cashier_id: currentUser?.id || 3,
          customer_name: customerName,
          discount_percent: discountMode === 'percent' ? Number(discountValue || 0) : 0,
          discount_amount: discountMode === 'fixed' ? Number(discountValue || 0) : 0,
          coupon_code: appliedCoupon?.code || '',
          settle_now: false,
          items: cart.map((c) => ({
            menu_item_id: c.menu_item_id,
            quantity: c.quantity,
            unit_price: c.price,
            notes: c.notes || '',
          })),
        }),
      });
      // Auto-print kitchen ticket(s) immediately per station printer even though the table order is NOT paid yet!
      const kitchenRes = await triggerAutoKitchenPrint(created, settings, { tableLabel });

      setCart([]);
      setOpenNoteItemId(null);
      setDiscountValue('0');
      setAppliedCoupon(null);
      setCouponInput('');
      setSelectedTableId('');
      playChime('checkout');
      await loadAll();
      onDataChanged();
      const stationSummaryAr =
        kitchenRes.groups.length > 1
          ? ` — تم التوزيع على ${kitchenRes.groups.length} أقسام (${kitchenRes.groups.map((g) => g.stationLabelAr).join(' / ')})`
          : '';
      const stationSummaryEn =
        kitchenRes.groups.length > 1
          ? ` — Routed to ${kitchenRes.groups.length} stations (${kitchenRes.groups.map((g) => g.stationLabelEn).join(' / ')})`
          : '';
      onToast(
        isAr
          ? `تم حفظ طلب الطاولة وإرسال نسخة للمطبخ تلقائياً (KDS)${stationSummaryAr}`
          : `Table order saved & auto-sent to Kitchen (KDS)${stationSummaryEn}`,
      );
    } catch (e: any) {
      onToast(e.message, true);
    } finally {
      setSubmitting(false);
    }
  };

  const handleAppendToOpenOrder = async () => {
    if (shiftBlocked) {
      warnNoShift();
      return;
    }
    if (!cart.length || !selectedTable?.active_order_id) {
      onToast(isAr ? 'يرجى إضافة أصناف للفاتورة المفتوحة أولاً' : 'Add items to append to open order first', true);
      return;
    }
    setSubmitting(true);
    try {
      const addedSnapshot = cart.map((c) => ({
        item_name_ar: c.name_ar,
        item_name_en: c.name_en,
        quantity: c.quantity,
        notes: c.notes || '',
      }));
      const updated = await api(`/api/orders/${selectedTable.active_order_id}/items`, {
        method: 'POST',
        body: JSON.stringify({
          items: cart.map((c) => ({
            menu_item_id: c.menu_item_id,
            quantity: c.quantity,
            unit_price: c.price,
            notes: c.notes || '',
          })),
        }),
      });
      // Auto-print ONLY the newly added items routed to each item's dedicated kitchen station printer!
      const itemsToPrint = Array.isArray(updated.added_items) && updated.added_items.length
        ? updated.added_items
        : addedSnapshot;
      const kitchenRes = await triggerAutoKitchenPrint(updated, settings, {
        itemsOverride: itemsToPrint,
        isAddition: true,
        tableLabel: selectedTable.code,
      });

      setCart([]);
      setOpenNoteItemId(null);
      playChime('checkout');
      await loadAll();
      onDataChanged();
      const stationSummaryAr =
        kitchenRes.groups.length > 1
          ? ` — توزيع على ${kitchenRes.groups.length} طابعات (${kitchenRes.groups.map((g) => g.stationLabelAr).join(' / ')})`
          : '';
      const stationSummaryEn =
        kitchenRes.groups.length > 1
          ? ` — Routed to ${kitchenRes.groups.length} printers (${kitchenRes.groups.map((g) => g.stationLabelEn).join(' / ')})`
          : '';
      onToast(
        isAr
          ? `تمت إضافة الأصناف للفاتورة ${updated.order_no} وإرسالها للمطبخ تلقائياً (الإجمالي: ${fmtMoney(updated.total_amount, sym)})${stationSummaryAr}`
          : `New items appended to ${updated.order_no} & sent to Kitchen (Total: ${fmtMoney(updated.total_amount, sym)})${stationSummaryEn}`,
      );
    } catch (e: any) {
      onToast(e.message, true);
    } finally {
      setSubmitting(false);
    }
  };

  const isDeliveryPayment = paymentMethod === 'delivery' || (!settlingOrderId && orderType === 'delivery');

  const handleConfirmPayment = async () => {
    setPayError('');
    if (isDeliveryPayment) {
      if (!customerPhone.trim()) {
        setPayError(isAr ? 'يرجى إدخال رقم هاتف العميل لطلب التوصيل' : 'Please enter customer phone number for delivery');
        return;
      }
      if (!customerAddress.trim()) {
        setPayError(isAr ? 'يرجى إدخال عنوان العميل لطلب التوصيل' : 'Please enter customer delivery address');
        return;
      }
    }
    if (paymentMethod === 'credit' && !customerPhone.trim()) {
      setPayError(isAr ? 'يرجى إدخال رقم جوال العميل للبيع الآجل (على الحساب)' : 'Customer phone is required for Credit Sales');
      return;
    }
    if (paymentMethod === 'wallet' && !customerPhone.trim() && !matchedCustomer?.id) {
      setPayError(isAr ? 'يرجى إدخال رقم جوال العميل للدفع من محفظته' : 'Customer phone is required for Wallet payment');
      return;
    }
    if (paymentMethod === 'gift_card' && !giftCardCode.trim()) {
      setPayError(isAr ? 'يرجى إدخال كود بطاقة الهدية' : 'Gift card code is required');
      return;
    }
    if (isB2bInvoice && (!buyerCompanyName.trim() || !buyerVatNumber.trim())) {
      setPayError(isAr ? 'يرجى إدخال اسم الشركة والرقم الضريبي لفاتورة الشركات' : 'Company Name & Buyer VAT Number required for B2B Tax Invoice');
      return;
    }

    setSubmitting(true);
    try {
      let result: any;
      const effectiveTotal = settlingOrderId ? settlingOrderTotal : totals.grand;
      const payPayload = {
        payment_method: paymentMethod,
        cash_tendered: Number(cashTendered || effectiveTotal),
        cash_paid: paymentMethod === 'split' ? Number(splitCash || 0) : undefined,
        card_paid:
          paymentMethod === 'split'
            ? Math.max(0, Number((effectiveTotal - Number(splitCash || 0)).toFixed(2)))
            : undefined,
        customer_id: matchedCustomer?.id || null,
        customer_name: customerName.trim(),
        customer_phone: customerPhone.trim(),
        customer_address: customerAddress.trim(),
        delivery_provider: isDeliveryPayment ? deliveryProvider : '',
        driver_id: isDeliveryPayment && selectedDriverId ? Number(selectedDriverId) : null,
        is_b2b_invoice: isB2bInvoice,
        buyer_company_name: isB2bInvoice ? buyerCompanyName.trim() : '',
        buyer_vat_number: isB2bInvoice ? buyerVatNumber.trim() : '',
        buyer_cr_number: isB2bInvoice ? buyerCrNumber.trim() : '',
        buyer_address: isB2bInvoice ? buyerAddress.trim() : '',
        coupon_code: appliedCoupon?.code || '',
        happy_hour_name: appliedHappyHour?.name_ar || '',
        gift_card_code: paymentMethod === 'gift_card' ? giftCardCode.trim().toUpperCase() : '',
        loyalty_points_redeemed: loyaltyRedeemed,
      };

      const wasNewOrder = !settlingOrderId;
      if (settlingOrderId) {
        result = await api(`/api/orders/${settlingOrderId}/pay`, {
          method: 'POST',
          body: JSON.stringify(payPayload),
        });
      } else {
        const finalOrderType = paymentMethod === 'delivery' ? 'delivery' : orderType;
        result = await api('/api/orders', {
          method: 'POST',
          body: JSON.stringify({
            order_type: finalOrderType,
            table_id: finalOrderType === 'dine_in' && selectedTableId ? Number(selectedTableId) : null,
            cashier_id: currentUser?.id || 1,
            discount_percent: discountMode === 'percent' ? Number(discountValue || 0) : 0,
            discount_amount: discountMode === 'fixed' ? Number(discountValue || 0) : 0,
            delivery_fee: isDeliveryPayment ? Math.max(0, Number(deliveryFee || 0)) : 0,
            settle_now: true,
            items: cart.map((c) => ({
              menu_item_id: c.menu_item_id,
              quantity: c.quantity,
              unit_price: c.price,
              notes: c.notes || '',
            })),
            ...payPayload,
          }),
        });
        setCart([]);
        setOpenNoteItemId(null);
        setDiscountValue('0');
        setAppliedCoupon(null);
        setAppliedHappyHour(null);
        setCouponInput('');
        setGiftCardCode('');
        setGiftCardInfo(null);
        setLoyaltyRedeemed(0);
        setCustomerName('');
        setCustomerPhone('');
        setCustomerAddress('');
        setMatchedCustomer(null);
        setCustomerMatches([]);
        lastAutoFilledPhoneRef.current = '';
        setSelectedDriverId('');
        setSelectedTableId('');
      }
      setIsB2bInvoice(false);
      setBuyerCompanyName('');
      setBuyerVatNumber('');
      setBuyerCrNumber('');
      setBuyerAddress('');

      // Broadcast thank-you + change due to Customer Second Screen Display
      broadcastCustomerDisplay({
        restaurantName: settings?.restaurant_name_ar || 'Mahmoud restaurant',
        currencySymbol: sym || 'ر.س',
        items: [],
        subtotal: Number(result.subtotal || 0),
        discount: Number(result.discount_amount || 0),
        deliveryFee: Number(result.delivery_fee || 0),
        tax: Number(result.tax_amount || 0),
        grandTotal: Number(result.total_amount || 0),
        status: 'paid',
        lastOrderNo: result.order_no,
        changeGiven: Number(result.change_given || 0),
        updatedAt: Date.now(),
      });

      // Automatic silent printing (Receipt + Cash Drawer + Multi-Station Kitchen Tickets if new paid order)
      await triggerAutoReceiptAndDrawer(result, settings, lang);
      let kitchenGroupsCount = 0;
      let kitchenStationLabelsAr = '';
      let kitchenStationLabelsEn = '';
      if (wasNewOrder) {
        const kitchenRes = await triggerAutoKitchenPrint(result, settings);
        kitchenGroupsCount = kitchenRes.groups.length;
        kitchenStationLabelsAr = kitchenRes.groups.map((g) => g.stationLabelAr).join(' / ');
        kitchenStationLabelsEn = kitchenRes.groups.map((g) => g.stationLabelEn).join(' / ');
      }

      playChime('checkout');
      setShowPayModal(false);
      setReceiptOrder(result);
      await loadAll();
      onDataChanged();
      const stationSuffixAr =
        kitchenGroupsCount > 1
          ? ` — تم التوزيع على ${kitchenGroupsCount} طابعات مطبخ (${kitchenStationLabelsAr})`
          : '';
      const stationSuffixEn =
        kitchenGroupsCount > 1
          ? ` — Routed to ${kitchenGroupsCount} kitchen printers (${kitchenStationLabelsEn})`
          : '';
      onToast(
        isAr
          ? `تم إصدار الفاتورة ${result.order_no} وإرسالها للمطبخ وترحيل القيد المحاسبي${stationSuffixAr}`
          : `Invoice ${result.order_no} issued, sent to KDS & posted to GL${stationSuffixEn}`,
      );
    } catch (e: any) {
      onToast(e.message, true);
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickAddDriver = async () => {
    if (!quickDriverName.trim()) {
      onToast(isAr ? 'يرجى إدخال اسم السائق' : 'Enter driver name', true);
      return;
    }
    try {
      const created = await api('/api/drivers', {
        method: 'POST',
        body: JSON.stringify({
          name_ar: quickDriverName.trim(),
          name_en: quickDriverName.trim(),
          phone: quickDriverPhone.trim(),
        }),
      });
      setDrivers((prev) => [...prev, created]);
      setSelectedDriverId(String(created.id));
      setQuickDriverName('');
      setQuickDriverPhone('');
      setShowQuickDriver(false);
      onToast(isAr ? `تمت إضافة السائق "${created.name_ar}" وتعيينه للطلب` : `Driver "${created.name_ar}" added & assigned`);
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleProductImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressImageFile(file);
      setProductForm((prev) => ({ ...prev, image_url: dataUrl }));
    } catch (err: any) {
      onToast(err.message, true);
    }
  };

  const handleCreateProduct = async () => {
    if (!productForm.name_ar.trim() || !productForm.price) {
      onToast(isAr ? 'يرجى إدخال اسم المنتج والسعر' : 'Enter product name and price', true);
      return;
    }
    try {
      await api('/api/menu/items', {
        method: 'POST',
        body: JSON.stringify({
          category_id: Number(productForm.category_id),
          name_ar: productForm.name_ar.trim(),
          name_en: productForm.name_en.trim() || productForm.name_ar.trim(),
          price: Number(productForm.price),
          image_url: productForm.image_url,
        }),
      });
      setShowAddProduct(false);
      setProductForm({
        category_id: String(categories[0]?.id || 1),
        name_ar: '',
        name_en: '',
        price: '',
        image_url: '',
      });
      await loadAll();
      onToast(isAr ? 'تمت إضافة المنتج إلى قائمة البيع بنجاح' : 'Product added to POS menu');
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  // Dining Tables Management Handlers
  const openAddTableModal = () => {
    const nextNum = String(tables.length + 1).padStart(2, '0');
    setEditingTable(null);
    setTableForm({
      code: `T-${nextNum}`,
      name_ar: `طاولة ${tables.length + 1}`,
      name_en: `Table ${tables.length + 1}`,
      seats: '4',
      status: 'available',
    });
    setShowTableModal(true);
  };

  const openEditTableModal = (tb: any) => {
    setEditingTable(tb);
    setTableForm({
      code: tb.code || '',
      name_ar: tb.name_ar || '',
      name_en: tb.name_en || '',
      seats: String(tb.seats || 4),
      status: tb.status === 'occupied' ? 'occupied' : tb.status || 'available',
    });
    setShowTableModal(true);
  };

  const handleSaveTable = async () => {
    if (!tableForm.name_ar.trim()) {
      onToast(isAr ? 'يرجى إدخال اسم الطاولة' : 'Enter table name', true);
      return;
    }
    try {
      if (editingTable) {
        await api(`/api/tables/${editingTable.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            code: tableForm.code.trim(),
            name_ar: tableForm.name_ar.trim(),
            name_en: tableForm.name_en.trim() || tableForm.name_ar.trim(),
            seats: Number(tableForm.seats || 4),
            status: editingTable.status === 'occupied' ? 'occupied' : tableForm.status,
          }),
        });
        onToast(isAr ? 'تم تحديث بيانات الطاولة بنجاح' : 'Table updated');
      } else {
        await api('/api/tables', {
          method: 'POST',
          body: JSON.stringify({
            code: tableForm.code.trim(),
            name_ar: tableForm.name_ar.trim(),
            name_en: tableForm.name_en.trim() || tableForm.name_ar.trim(),
            seats: Number(tableForm.seats || 4),
          }),
        });
        onToast(isAr ? 'تمت إضافة الطاولة الجديدة بنجاح' : 'New table added');
      }
      setShowTableModal(false);
      await loadAll();
      onDataChanged();
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleToggleReserveTable = async (tb: any) => {
    if (tb.status === 'occupied') return;
    const nextStatus = tb.status === 'reserved' ? 'available' : 'reserved';
    try {
      await api(`/api/tables/${tb.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      await loadAll();
      onToast(
        nextStatus === 'reserved'
          ? isAr ? `تم حجز ${tb.code}` : `${tb.code} marked reserved`
          : isAr ? `أصبحت ${tb.code} متاحة` : `${tb.code} marked available`,
      );
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const handleDeleteTable = async (tb: any) => {
    try {
      await api(`/api/tables/${tb.id}`, { method: 'DELETE' });
      await loadAll();
      onDataChanged();
      onToast(isAr ? `تم حذف الطاولة ${tb.code}` : `Table ${tb.code} deleted`);
    } catch (e: any) {
      onToast(e.message, true);
    }
  };

  const openReceiptById = async (id: number) => {
    const ord = await api(`/api/orders/${id}`);
    setReceiptOrder(ord);
  };

  const handleConfirmRefund = async () => {
    if (!refundTarget) return;
    setRefunding(true);
    try {
      await api(`/api/orders/${refundTarget.id}/refund`, {
        method: 'POST',
        body: JSON.stringify({ restock: refundRestock }),
      });
      setRefundTarget(null);
      await loadAll();
      onDataChanged();
      onToast(
        isAr
          ? `تم إرجاع الفاتورة ${refundTarget.order_no} وعكس القيود المحاسبية`
          : `Invoice ${refundTarget.order_no} refunded & GL reversed`,
      );
    } catch (e: any) {
      onToast(e.message, true);
    } finally {
      setRefunding(false);
    }
  };

  const openSettleTableModal = (table: any) => {
    if (shiftBlocked) {
      warnNoShift();
      return;
    }
    setPayError('');
    setSettlingOrderId(table.active_order_id);
    setSettlingOrderTotal(Number(table.active_order_total || 0));
    setPaymentMethod('cash');
    setCashTendered(Number(table.active_order_total || 0).toFixed(2));
    setSplitCash((Number(table.active_order_total || 0) / 2).toFixed(2));
    setShowPayModal(true);
  };

  const activeModalTotal = settlingOrderId ? settlingOrderTotal : totals.grand;
  const changeDue = Math.max(0, Number(cashTendered || 0) - activeModalTotal);

  return (
    <div>
      {shiftBlocked && (
        <div
          id="pos-no-shift-banner"
          className="card"
          style={{
            marginBottom: 12,
            padding: '12px 16px',
            borderColor: 'var(--crimson)',
            background: 'rgba(180, 35, 24, 0.08)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <strong className="text-crimson" style={{ fontSize: 14 }}>
              {isAr ? '🔒 لا يمكن البيع قبل فتح وردية كاشير' : '🔒 Selling is locked until a cashier shift is opened'}
            </strong>
            <span className="text-muted" style={{ fontSize: 12.5 }}>
              {isAr
                ? 'يرجى فتح وردية جديدة برصيد الصندوق الافتتاحي أولاً لتفعيل نقاط البيع وإصدار الفواتير.'
                : 'Please open a new cashier shift with an opening cash drawer balance first to enable POS sales.'}
            </span>
          </div>
          {onNavigateShifts && (
            <button id="pos-open-shift-now-btn" className="btn btn-primary btn-sm" onClick={onNavigateShifts}>
              {isAr ? 'فتح وردية الآن' : 'Open Shift Now'}
            </button>
          )}
        </div>
      )}
      <div className="row-between" style={{ marginBottom: 14 }}>
        <div className="tabs" style={{ marginBottom: 0, borderBottom: 'none' }}>
          <button
            id="pos-tab-terminal"
            className={`tab-btn ${subTab === 'terminal' ? 'active' : ''}`}
            onClick={() => setSubTab('terminal')}
          >
            <ShoppingBag size={16} />
            {t.pos}
          </button>
          <button
            id="pos-tab-tables"
            className={`tab-btn ${subTab === 'tables' ? 'active' : ''}`}
            onClick={() => setSubTab('tables')}
          >
            <UtensilsCrossed size={16} />
            {t.tables} ({tables.filter((tb) => tb.status === 'occupied').length}/{tables.length})
          </button>
          <button
            id="pos-tab-history"
            className={`tab-btn ${subTab === 'history' ? 'active' : ''}`}
            onClick={() => setSubTab('history')}
          >
            <History size={16} />
            {t.ordersHistory} ({orders.length})
          </button>
        </div>

        <div className="row-gap" style={{ flexWrap: 'wrap' }}>
          <button
            id="pos-customer-display-btn"
            className="btn btn-sm"
            onClick={openCustomerDisplay}
            title={isAr ? 'فتح شاشة عرض الطلب للعميل (شاشة ثانية)' : 'Open Second-Screen Customer Display'}
          >
            <Monitor size={14} />
            {isAr ? 'شاشة العميل' : 'Customer Screen'}
          </button>
          <button
            id="pos-pickup-queue-btn"
            className="btn btn-sm"
            onClick={openPickupQueue}
            title={isAr ? 'فتح شاشة انتظار ونداء الطلبات على تلفاز الصالة' : 'Open Lobby Pickup Queue TV Screen'}
          >
            <Tv size={14} />
            {isAr ? 'شاشة النداء (TV)' : 'Pickup TV'}
          </button>
          <button
            id="pos-waiter-pad-btn"
            className="btn btn-sm"
            onClick={openWaiterPad}
            title={isAr ? 'واجهة الكابتن/النادل السريعة للموبايل والتابلت' : 'Open Mobile Waiter Order Pad'}
          >
            <Smartphone size={14} />
            {isAr ? 'واجهة الكابتن' : 'Waiter Pad'}
          </button>
          <button
            id="pos-open-drawer-nosale-btn"
            className="btn btn-sm"
            onClick={handleOpenDrawerNoSale}
            title={isAr ? 'فتح درج الكاشير بدون بيع (يُسجل في تقرير الرقابة)' : 'No-Sale Cash Drawer Open (Logged)'}
          >
            <KeyRound size={14} />
            {isAr ? 'فتح الدرج' : 'Open Drawer'}
          </button>
          {subTab === 'tables' && (
            <>
              <button
                id="tables-add-reservation-btn"
                className="btn btn-sm"
                onClick={() => setShowResModal(true)}
              >
                <Calendar size={14} />
                {isAr ? 'حجز طاولة' : 'New Reservation'}
              </button>
              <button
                id="tables-add-btn"
                className="btn btn-emerald btn-sm"
                onClick={openAddTableModal}
              >
                <Plus size={14} />
                {isAr ? 'إضافة طاولة جديدة' : 'Add New Table'}
              </button>
            </>
          )}
          {onNavigateCatalog && canManageCatalog && (
            <button
              id="pos-manage-catalog-btn"
              className="btn btn-sm"
              onClick={onNavigateCatalog}
            >
              <Layers size={14} />
              {isAr ? 'الأقسام والمنتجات' : 'Manage Catalog'}
            </button>
          )}
          {canManageCatalog && (
            <button
              id="pos-add-product-btn"
              className="btn btn-primary btn-sm"
              onClick={() => {
                setProductForm({
                  category_id: String(categories[0]?.id || 1),
                  name_ar: '',
                  name_en: '',
                  price: '',
                  image_url: '',
                });
                setShowAddProduct(true);
              }}
            >
              <Plus size={14} />
              {isAr ? 'إضافة منتج جديد' : 'Add Product'}
            </button>
          )}
        </div>
      </div>

      {/* TERMINAL */}
      {subTab === 'terminal' && (
        <div className="pos-layout">
          <div className="pos-catalog">
            <div className="row-between" style={{ gap: 10 }}>
              <div style={{ position: 'relative', flex: '0 1 285px', minWidth: 195 }}>
                <Search
                  size={15}
                  style={{
                    position: 'absolute',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    insetInlineStart: 11,
                    color: 'var(--text-muted)',
                  }}
                />
                <input
                  ref={searchInputRef}
                  id="pos-search-input"
                  className="input"
                  style={{ paddingInlineStart: 34 }}
                  placeholder={isAr ? 'بحث أو مسح كود SKU + Enter (F2)' : 'Search or scan SKU + Enter (F2)'}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={handleSearchKeyDown}
                />
              </div>
              <div className="pos-categories">
                <button
                  className={`cat-pill ${selectedCat === 'all' ? 'active' : ''}`}
                  onClick={() => setSelectedCat('all')}
                >
                  {t.all}
                </button>
                {categories.map((cat) => (
                  <button
                    key={cat.id}
                    className={`cat-pill ${selectedCat === cat.id ? 'active' : ''}`}
                    onClick={() => setSelectedCat(cat.id)}
                  >
                    {pickName(cat, lang)}
                  </button>
                ))}
              </div>
            </div>

            <div className="menu-grid">
              {filteredMenu.map((item) => (
                <div
                  key={item.id}
                  id={`pos-menu-item-${item.id}`}
                  role="button"
                  tabIndex={0}
                  className="menu-card with-photo"
                  onClick={() => addToCart(item)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      addToCart(item);
                    }
                  }}
                >
                  <div className="menu-card-img-wrap">
                    {item.image_url ? (
                      <img
                        src={item.image_url}
                        alt={pickName(item, lang)}
                        className="menu-card-img"
                      />
                    ) : (
                      <div className="menu-card-img-placeholder">
                        <ImageIcon size={26} />
                      </div>
                    )}
                  </div>
                  <div className="menu-card-body">
                    <div>
                      <div className="menu-card-name">{pickName(item, lang)}</div>
                      <div className="menu-card-sub">
                        {isAr ? item.name_en : item.name_ar} • <span className="mono">{item.sku}</span>
                      </div>
                    </div>
                    <div className="menu-card-bottom">
                      <span className="menu-price num">{fmtMoney(item.price, sym)}</span>
                      <span className={`badge ${item.inStock ? 'badge-emerald' : 'badge-amber'}`}>
                        {item.inStock ? (isAr ? 'متوفر' : 'Ready') : (isAr ? 'نقص مكون' : 'Low')}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* CART PANEL */}
          <div className="pos-cart">
            <div className="pos-cart-header">
              <div className="order-type-segment">
                {(['dine_in', 'takeaway', 'delivery'] as const).map((ot) => (
                  <button
                    key={ot}
                    id={`pos-type-${ot}`}
                    className={`segment-btn ${orderType === ot ? 'active' : ''}`}
                    onClick={() => setOrderType(ot)}
                  >
                    {t[ot]}
                  </button>
                ))}
              </div>

              {orderType === 'dine_in' && (
                <div className="stack-sm" style={{ gap: 6 }}>
                  <select
                    id="pos-table-select"
                    className="select"
                    value={selectedTableId}
                    onChange={(e) => setSelectedTableId(e.target.value ? Number(e.target.value) : '')}
                  >
                    <option value="">{t.selectTable}</option>
                    {tables.map((tb) => (
                      <option key={tb.id} value={tb.id}>
                        {tb.code} — {pickName(tb, lang)} ({tb.seats})
                        {tb.status === 'occupied'
                          ? isAr
                            ? ` [مفتوحة: ${tb.active_order_no || ''}]`
                            : ` [Open: ${tb.active_order_no || ''}]`
                          : tb.status === 'reserved'
                            ? isAr
                              ? ' [محجوزة]'
                              : ' [Reserved]'
                            : ''}
                      </option>
                    ))}
                  </select>
                  {appendMode && selectedTable && (
                    <div
                      id="pos-append-mode-banner"
                      style={{
                        padding: '8px 10px',
                        borderRadius: 8,
                        background: 'rgba(217, 119, 6, 0.12)',
                        border: '1px solid var(--amber)',
                        fontSize: 12.5,
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 8,
                      }}
                    >
                      <span>
                        <strong>{isAr ? 'إضافة على فاتورة مفتوحة:' : 'Appending to open invoice:'}</strong>{' '}
                        <span className="mono">{selectedTable.active_order_no}</span>
                      </span>
                      <strong className="num text-amber">
                        {isAr ? 'الحالي:' : 'Current:'} {fmtMoney(selectedTable.active_order_total, sym)}
                      </strong>
                    </div>
                  )}
                </div>
              )}

              {orderType === 'delivery' && (
                <div className="stack-sm" style={{ gap: 6 }}>
                  <div className="grid-2" style={{ gap: 6 }}>
                    <select
                      className="select"
                      value={deliveryProvider}
                      onChange={(e) => setDeliveryProvider(e.target.value)}
                    >
                      <option value="In-House Delivery">{isAr ? 'توصيل المطعم المباشر' : 'In-House Delivery'}</option>
                      <option value="HungerStation">HungerStation — هنقرستيشن</option>
                      <option value="Jahez">Jahez — جاهز</option>
                      <option value="Keeta">Keeta — كيتا</option>
                      <option value="Talabat">Talabat — طلبات</option>
                    </select>
                    <select
                      id="pos-cart-driver"
                      className="select"
                      value={selectedDriverId}
                      onChange={(e) => setSelectedDriverId(e.target.value)}
                    >
                      <option value="">{isAr ? '— اختر السائق —' : '— Select Driver —'}</option>
                      {drivers.map((d) => (
                        <option key={d.id} value={d.id}>
                          {isAr ? d.name_ar : d.name_en}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="grid-2" style={{ gap: 6 }}>
                    <input
                      id="pos-cart-phone"
                      className="input mono"
                      placeholder={isAr ? 'رقم هاتف العميل *' : 'Customer Phone *'}
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                    />
                    <input
                      id="pos-cart-address"
                      className="input"
                      placeholder={isAr ? 'عنوان التوصيل *' : 'Delivery Address *'}
                      value={customerAddress}
                      onChange={(e) => setCustomerAddress(e.target.value)}
                    />
                  </div>
                  {/* Smart CRM Auto-Complete Suggestions */}
                  {matchedCustomer ? (
                    <div
                      id="pos-crm-matched-badge"
                      className="badge badge-emerald"
                      style={{ justifyContent: 'space-between', width: '100%', padding: '5px 10px' }}
                    >
                      <span>
                        ✓ {isAr ? 'عميل مسجل:' : 'CRM Match:'} <strong>{matchedCustomer.name}</strong>
                      </span>
                      <span className="num">
                        ({matchedCustomer.orders_count || 0} {isAr ? 'طلب سابق' : 'orders'})
                      </span>
                    </div>
                  ) : customerMatches.length > 0 ? (
                    <div id="pos-customer-matches" className="row-gap" style={{ gap: 4 }}>
                      {customerMatches.slice(0, 3).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          className="btn btn-sm"
                          style={{ fontSize: 11.5, padding: '2px 8px' }}
                          onClick={() => applyCustomerMatch(m)}
                        >
                          📞 {m.name} ({m.phone})
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              )}

              <input
                id="pos-cart-customer-name"
                className="input"
                placeholder={t.customerName}
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
              />
            </div>

            <div className="pos-cart-items">
              {!cart.length ? (
                <div style={{ textAlign: 'center', padding: '36px 16px', color: 'var(--text-muted)' }}>
                  <ShoppingBag size={30} style={{ opacity: 0.35, marginBottom: 8 }} />
                  <div>{t.cartEmpty}</div>
                </div>
              ) : (
                cart.map((c) => {
                  const isNoteOpen = openNoteItemId === c.menu_item_id;
                  return (
                    <div className="cart-row" key={c.menu_item_id} style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontWeight: 700, fontSize: 13 }}>{pickName(c, lang)}</div>
                          <div className="row-gap" style={{ gap: 6 }}>
                            <span className="num text-muted" style={{ fontSize: 12 }}>
                              {fmtMoney(c.price, sym)}
                            </span>
                            <button
                              id={`cart-note-btn-${c.menu_item_id}`}
                              type="button"
                              className="btn btn-ghost btn-sm"
                              style={{
                                padding: '1px 6px',
                                fontSize: 11,
                                color: c.notes ? 'var(--accent)' : 'var(--text-muted)',
                              }}
                              onClick={() =>
                                setOpenNoteItemId((prev) => (prev === c.menu_item_id ? null : c.menu_item_id))
                              }
                            >
                              <MessageSquarePlus size={12} />
                              {c.notes ? (isAr ? 'تعديل الملاحظة' : 'Edit Note') : (isAr ? '+ ملاحظة مطبخ' : '+ Prep Note')}
                            </button>
                          </div>
                        </div>
                        <div className="qty-stepper">
                          <button className="qty-btn" onClick={() => updateQty(c.menu_item_id, -1)}>
                            <Minus size={13} />
                          </button>
                          <span className="num" style={{ fontWeight: 700, minWidth: 20, textAlign: 'center' }}>
                            {c.quantity}
                          </span>
                          <button className="qty-btn" onClick={() => updateQty(c.menu_item_id, 1)}>
                            <Plus size={13} />
                          </button>
                        </div>
                        <div className="num" style={{ fontWeight: 800, minWidth: 62, textAlign: 'end' }}>
                          {fmtMoney(c.price * c.quantity)}
                        </div>
                      </div>

                      {c.notes && !isNoteOpen && (
                        <div
                          style={{
                            fontSize: 11.5,
                            fontWeight: 700,
                            color: 'var(--accent)',
                            background: 'var(--accent-soft)',
                            padding: '3px 8px',
                            borderRadius: 6,
                          }}
                        >
                          📝 {c.notes}
                        </div>
                      )}

                      {isNoteOpen && (
                        <div className="stack-sm" style={{ gap: 5, paddingTop: 2 }}>
                          <input
                            id={`cart-note-input-${c.menu_item_id}`}
                            className="input"
                            style={{ padding: '5px 9px', fontSize: 12 }}
                            placeholder={isAr ? 'ملاحظة للمطبخ (مثال: بدون بصل، حار، مطهو جيداً...)' : 'Kitchen prep note...'}
                            value={c.notes || ''}
                            onChange={(e) => updateItemNote(c.menu_item_id, e.target.value)}
                          />
                          <div className="row-gap" style={{ gap: 4 }}>
                            {QUICK_NOTE_CHIPS.map((chip) => {
                              const label = isAr ? chip.ar : chip.en;
                              return (
                                <button
                                  key={label}
                                  type="button"
                                  className="btn btn-sm"
                                  style={{ padding: '2px 7px', fontSize: 11 }}
                                  onClick={() => appendQuickNote(c.menu_item_id, label)}
                                >
                                  + {label}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            <div className="pos-cart-summary">
              {activeHappyHours.length > 0 && (
                <div
                  id="pos-happy-hour-banner"
                  className="row-between"
                  style={{
                    padding: '6px 9px',
                    borderRadius: 8,
                    marginBottom: 8,
                    background: 'var(--amber-soft)',
                    border: '1px solid rgba(217,119,6,0.35)',
                    fontSize: 12,
                    gap: 6,
                  }}
                >
                  <span style={{ fontWeight: 800, color: 'var(--amber)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <Sparkles size={13} />
                    {isAr ? activeHappyHours[0].name_ar : activeHappyHours[0].name_en || activeHappyHours[0].name_ar} (-{activeHappyHours[0].discount_percent}%)
                  </span>
                  <button
                    id="pos-apply-happy-hour-btn"
                    type="button"
                    className="btn btn-primary btn-sm"
                    style={{ padding: '2px 8px', fontSize: 11 }}
                    onClick={() => {
                      const hh = activeHappyHours[0];
                      setAppliedHappyHour(hh);
                      setDiscountMode('percent');
                      setDiscountValue(String(hh.discount_percent));
                      onToast(
                        isAr
                          ? `تم تطبيق عرض الساعة السعيدة (${hh.name_ar} -${hh.discount_percent}%)`
                          : `Happy Hour applied (${hh.discount_percent}% off)`,
                      );
                    }}
                  >
                    {appliedHappyHour?.id === activeHappyHours[0].id
                      ? isAr ? 'مطبّق ✓' : 'Applied ✓'
                      : isAr ? 'تطبيق الآن' : 'Apply'}
                  </button>
                </div>
              )}
              {/* Enhanced Discount Bar (% OR Fixed Amount + Quick Chips) */}
              <div className="discount-bar">
                <div className="row-gap" style={{ gap: 5 }}>
                  <Tag size={13} style={{ color: 'var(--accent)' }} />
                  <span style={{ fontSize: 12.5, fontWeight: 700 }}>{t.discount}</span>
                  <div className="discount-mode-toggle">
                    <button
                      id="pos-discount-mode-percent"
                      type="button"
                      className={`discount-mode-btn ${discountMode === 'percent' ? 'active' : ''}`}
                      onClick={() => {
                        setDiscountMode('percent');
                        setDiscountValue('0');
                      }}
                    >
                      %
                    </button>
                    <button
                      id="pos-discount-mode-fixed"
                      type="button"
                      className={`discount-mode-btn ${discountMode === 'fixed' ? 'active' : ''}`}
                      onClick={() => {
                        setDiscountMode('fixed');
                        setDiscountValue('0');
                      }}
                    >
                      {sym}
                    </button>
                  </div>
                </div>
                <input
                  id="pos-discount-input"
                  type="number"
                  min={0}
                  max={discountMode === 'percent' ? 100 : undefined}
                  step="0.5"
                  className="input mono"
                  style={{ width: 84, padding: '4px 8px', textAlign: 'center' }}
                  value={discountValue}
                  onChange={(e) => setDiscountValue(e.target.value)}
                />
              </div>

              {discountMode === 'percent' && (
                <div className="row-gap" style={{ gap: 4 }}>
                  {[0, 5, 10, 15, 20].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      className={`btn btn-sm ${Number(discountValue) === pct ? 'btn-primary' : ''}`}
                      style={{ padding: '2px 8px', fontSize: 11.5 }}
                      onClick={() => setDiscountValue(String(pct))}
                    >
                      {pct === 0 ? (isAr ? 'بدون' : '0%') : `${pct}%`}
                    </button>
                  ))}
                </div>
              )}

              {orderType === 'delivery' && (
                <div className="row-between" style={{ fontSize: 12.5 }}>
                  <span style={{ fontWeight: 700, color: 'var(--slate-blue)' }}>
                    🛵 {isAr ? 'رسوم التوصيل:' : 'Delivery Fee:'}
                  </span>
                  <input
                    id="pos-delivery-fee"
                    type="number"
                    min={0}
                    step="0.5"
                    className="input mono"
                    style={{ width: 84, padding: '3px 8px', textAlign: 'center' }}
                    value={deliveryFee}
                    onChange={(e) => setDeliveryFee(e.target.value)}
                  />
                </div>
              )}

              <div className="summary-row">
                <span>{t.subtotal}</span>
                <span className="num">{fmtMoney(totals.subtotal, sym)}</span>
              </div>
              {totals.discount > 0 && (
                <div className="summary-row text-crimson" style={{ fontWeight: 700 }}>
                  <span>
                    {t.discount} {discountMode === 'percent' ? `(${discountValue}%)` : ''}
                  </span>
                  <span className="num">-{fmtMoney(totals.discount, sym)}</span>
                </div>
              )}
              {totals.deliveryFee > 0 && (
                <div className="summary-row">
                  <span>{isAr ? 'رسوم التوصيل' : 'Delivery Fee'}</span>
                  <span className="num">{fmtMoney(totals.deliveryFee, sym)}</span>
                </div>
              )}
              {taxEnabled ? (
                <div className="summary-row">
                  <span>
                    {isAr ? settings?.tax_name_ar : settings?.tax_name_en} ({settings?.tax_rate}%)
                  </span>
                  <span className="num">{fmtMoney(totals.tax, sym)}</span>
                </div>
              ) : (
                <div className="summary-row text-muted" style={{ fontSize: 12 }}>
                  <span>{isAr ? 'نظام بدون ضريبة' : 'Tax-Free Mode'}</span>
                  <span className="badge badge-neutral">0%</span>
                </div>
              )}
              {cart.length > 0 && !appendMode && (
                <div className="row-gap" style={{ gap: 6, marginBottom: 4 }}>
                  <input
                    id="pos-coupon-input"
                    className="input mono"
                    style={{ flex: 1, padding: '5px 8px', fontSize: 12 }}
                    placeholder={isAr ? 'كود كوبون الخصم (اختياري)...' : 'Promo coupon code...'}
                    value={couponInput}
                    onChange={(e) => setCouponInput(e.target.value)}
                  />
                  <button
                    id="pos-coupon-apply-btn"
                    type="button"
                    className="btn btn-sm"
                    onClick={handleApplyCoupon}
                  >
                    <Ticket size={13} />
                    {isAr ? 'تطبيق' : 'Apply'}
                  </button>
                </div>
              )}
              <div className="summary-row total">
                <span>{t.grandTotal}</span>
                <span className="num">{fmtMoney(totals.grand, sym)}</span>
              </div>

              <div className="row-gap" style={{ marginTop: 2 }}>
                {appendMode ? (
                  <button
                    id="pos-add-to-open-order-btn"
                    className="btn btn-primary btn-lg"
                    style={{ flex: 1 }}
                    disabled={!cart.length || submitting || shiftBlocked}
                    onClick={handleAppendToOpenOrder}
                  >
                    <Plus size={16} />
                    {isAr
                      ? `إضافة للفاتورة المفتوحة (${selectedTable?.active_order_no || ''})`
                      : `Add to Open Order (${selectedTable?.active_order_no || ''})`}
                  </button>
                ) : (
                  <>
                    {orderType === 'dine_in' && selectedTableId && (
                      <button
                        id="pos-hold-table-btn"
                        className="btn"
                        style={{ flex: 1 }}
                        disabled={!cart.length || submitting || shiftBlocked}
                        onClick={handleHoldTableOrder}
                      >
                        {t.holdTableOrder}
                      </button>
                    )}
                    <button
                      id="pos-checkout-btn"
                      className="btn btn-primary btn-lg"
                      style={{ flex: 1.4 }}
                      disabled={!cart.length || submitting || shiftBlocked}
                      onClick={openCheckoutModal}
                    >
                      <CreditCard size={16} />
                      {t.checkoutPay} <span className="mono" style={{ fontSize: 11, opacity: 0.8 }}>(F4)</span>
                    </button>
                  </>
                )}
              </div>
              {cart.length > 0 && (
                <button className="btn btn-ghost btn-sm text-crimson" onClick={() => setCart([])}>
                  <Trash2 size={13} />
                  {isAr ? 'إفراغ السلة (F8)' : 'Clear Cart (F8)'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* DINING TABLES FLOOR PLAN + FULL TABLE MANAGEMENT */}
      {subTab === 'tables' && (
        <div className="stack-md">
          <div className="tables-grid">
          {tables.map((tb) => (
            <div className={`table-card ${tb.status}`} key={tb.id}>
              <div className="row-between">
                <strong style={{ fontSize: 16 }}>{tb.code}</strong>
                <div className="row-gap" style={{ gap: 4 }}>
                  <span
                    className={`badge ${
                      tb.status === 'available'
                        ? 'badge-emerald'
                        : tb.status === 'occupied'
                          ? 'badge-amber'
                          : 'badge-blue'
                    }`}
                  >
                    {t[tb.status as 'available' | 'occupied' | 'reserved']}
                  </span>
                  <button
                    id={`table-edit-${tb.id}`}
                    className="btn btn-ghost btn-sm"
                    style={{ padding: '2px 5px' }}
                    title={isAr ? 'تعديل الطاولة' : 'Edit Table'}
                    onClick={() => openEditTableModal(tb)}
                  >
                    <Edit3 size={13} />
                  </button>
                  {tb.status !== 'occupied' && (
                    <button
                      id={`table-delete-${tb.id}`}
                      className="btn btn-ghost btn-sm text-crimson"
                      style={{ padding: '2px 5px' }}
                      title={isAr ? 'حذف الطاولة' : 'Delete Table'}
                      onClick={() => handleDeleteTable(tb)}
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              </div>
              <div style={{ fontWeight: 700 }}>{pickName(tb, lang)}</div>
              <div className="text-muted" style={{ fontSize: 12.5 }}>
                {tb.seats} {isAr ? 'مقاعد' : 'seats'}
              </div>

              {tb.status === 'occupied' && tb.active_order_id ? (
                <div
                  style={{
                    padding: '8px 10px',
                    background: 'var(--bg-surface)',
                    borderRadius: 8,
                    border: '1px solid var(--border-color)',
                  }}
                >
                  <div className="row-between" style={{ fontSize: 12.5 }}>
                    <span className="mono">{tb.active_order_no}</span>
                    <strong className="num text-amber">{fmtMoney(tb.active_order_total, sym)}</strong>
                  </div>
                </div>
              ) : null}

              <div className="stack-sm" style={{ marginTop: 'auto', gap: 6 }}>
                {tb.status === 'occupied' && tb.active_order_id ? (
                  <>
                    <div className="row-gap" style={{ gap: 6 }}>
                      <button
                        id={`table-add-items-${tb.id}`}
                        className="btn btn-primary btn-sm"
                        style={{ flex: 1 }}
                        disabled={shiftBlocked}
                        onClick={() => {
                          setOrderType('dine_in');
                          setSelectedTableId(tb.id);
                          setSubTab('terminal');
                        }}
                      >
                        <Plus size={14} />
                        {isAr ? 'إضافة طلبات' : 'Add Items'}
                      </button>
                      <button
                        id={`table-settle-${tb.id}`}
                        className="btn btn-emerald btn-sm"
                        style={{ flex: 1 }}
                        disabled={shiftBlocked}
                        onClick={() => openSettleTableModal(tb)}
                      >
                        <CheckCircle2 size={14} />
                        {t.settleTable}
                      </button>
                    </div>
                    <button
                      id={`table-manage-${tb.id}`}
                      className="btn btn-sm"
                      style={{ width: '100%' }}
                      onClick={() => setManagingTable(tb)}
                    >
                      <Scissors size={13} />
                      {isAr ? 'تقسيم / نقل / دمج / إلغاء صنف' : 'Split / Transfer / Merge / Void'}
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      className="btn btn-sm"
                      style={{ flex: 1 }}
                      onClick={() => {
                        setOrderType('dine_in');
                        setSelectedTableId(tb.id);
                        setSubTab('terminal');
                      }}
                    >
                      {t.openOnPos}
                    </button>
                      <button
                        className="btn btn-sm"
                        onClick={() => handleToggleReserveTable(tb)}
                      >
                        {tb.status === 'reserved'
                          ? isAr ? 'إلغاء الحجز' : 'Unreserve'
                          : isAr ? 'حجز' : 'Reserve'}
                      </button>
                    </>
                  )}
                  <button
                    id={`table-qr-${tb.id}`}
                    className="btn btn-ghost btn-sm"
                    style={{ width: '100%', fontSize: 12, border: '1px dashed var(--border-color)' }}
                    onClick={() => openTableQrModal(tb)}
                  >
                    <QrCode size={13} />
                    {isAr ? 'كود QR المنيو الذاتي للطاولة' : 'Table QR Self-Order Code'}
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Table Reservations Board */}
          <div className="card" id="tables-reservations-card" style={{ marginTop: 14 }}>
            <div className="card-header">
              <h3 className="card-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Calendar size={16} />
                {isAr ? `حجوزات الطاولات (${reservations.length})` : `Table Reservations (${reservations.length})`}
              </h3>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setShowResModal(true)}
              >
                <Plus size={14} />
                {isAr ? 'إضافة حجز' : 'Add Reservation'}
              </button>
            </div>
            {!reservations.length ? (
              <div className="text-muted" style={{ fontSize: 13 }}>
                {isAr ? 'لا توجد حجوزات طاولات حالياً.' : 'No table reservations scheduled yet.'}
              </div>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>{isAr ? 'العميل' : 'Customer'}</th>
                      <th>{isAr ? 'الجوال' : 'Phone'}</th>
                      <th>{isAr ? 'الطاولة' : 'Table'}</th>
                      <th>{isAr ? 'الأفراد' : 'Party'}</th>
                      <th>{isAr ? 'موعد الحجز' : 'Reserved At'}</th>
                      <th>{isAr ? 'الحالة' : 'Status'}</th>
                      <th>{isAr ? 'إجراء' : 'Action'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reservations.map((r) => (
                      <tr key={r.id}>
                        <td>
                          <strong>{r.customer_name}</strong>
                          {r.notes && <div className="text-muted" style={{ fontSize: 11 }}>{r.notes}</div>}
                        </td>
                        <td className="mono">{r.customer_phone || '—'}</td>
                        <td>{r.table_code ? `${r.table_code} — ${r.table_name_ar}` : '—'}</td>
                        <td className="mono">{r.party_size}</td>
                        <td className="mono">{String(r.reserved_at || '').replace('T', ' ').slice(0, 16)}</td>
                        <td>
                          <span
                            className={`badge ${
                              r.status === 'confirmed'
                                ? 'badge-blue'
                                : r.status === 'seated'
                                  ? 'badge-emerald'
                                  : r.status === 'cancelled'
                                    ? 'badge-crimson'
                                    : 'badge-neutral'
                            }`}
                          >
                            {r.status === 'confirmed'
                              ? isAr ? 'مؤكد' : 'Confirmed'
                              : r.status === 'seated'
                                ? isAr ? 'وصل وجلس' : 'Seated'
                                : r.status === 'cancelled'
                                  ? isAr ? 'ملغي' : 'Cancelled'
                                  : isAr ? 'مكتمل' : 'Done'}
                          </span>
                        </td>
                        <td>
                          <div className="row-gap" style={{ gap: 4 }}>
                            {r.status === 'confirmed' && (
                              <button
                                className="btn btn-emerald btn-sm"
                                onClick={() => handleReservationStatus(r.id, 'seated')}
                              >
                                {isAr ? 'تأكيد الحضور' : 'Seat'}
                              </button>
                            )}
                            {(r.status === 'confirmed' || r.status === 'seated') && (
                              <button
                                className="btn btn-sm text-crimson"
                                onClick={() => handleReservationStatus(r.id, 'cancelled')}
                              >
                                {isAr ? 'إلغاء' : 'Cancel'}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ORDERS HISTORY (PREVIOUS INVOICES — SEARCH, REPRINT 80mm/A4/KITCHEN/PDF, REFUND) */}
      {subTab === 'history' && (
        <div className="stack-md">
          <div className="card">
            <div className="row-between" style={{ gap: 10, flexWrap: 'wrap' }}>
              <div style={{ position: 'relative', flex: '1 1 240px', minWidth: 200 }}>
                <Search
                  size={15}
                  style={{
                    position: 'absolute',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    insetInlineStart: 11,
                    color: 'var(--text-muted)',
                  }}
                />
                <input
                  id="history-search-input"
                  className="input"
                  style={{ paddingInlineStart: 34 }}
                  placeholder={
                    isAr
                      ? 'بحث برقم الفاتورة، اسم العميل، الهاتف، أو السائق...'
                      : 'Search invoice #, customer, phone, or driver...'
                  }
                  value={histSearch}
                  onChange={(e) => setHistSearch(e.target.value)}
                />
              </div>

              <div className="row-gap" style={{ flexWrap: 'wrap' }}>
                <Filter size={14} className="text-muted" />
                <select
                  id="history-status-select"
                  className="select"
                  style={{ width: 130 }}
                  value={histStatus}
                  onChange={(e) => setHistStatus(e.target.value as any)}
                >
                  <option value="all">{isAr ? 'كل الحالات' : 'All Statuses'}</option>
                  <option value="paid">{t.paid}</option>
                  <option value="refunded">{t.refunded}</option>
                  <option value="open">{t.open}</option>
                </select>

                <select
                  id="history-type-select"
                  className="select"
                  style={{ width: 135 }}
                  value={histType}
                  onChange={(e) => setHistType(e.target.value as any)}
                >
                  <option value="all">{isAr ? 'كل القنوات' : 'All Channels'}</option>
                  <option value="dine_in">{t.dine_in}</option>
                  <option value="takeaway">{t.takeaway}</option>
                  <option value="delivery">{t.delivery}</option>
                </select>

                <input
                  id="history-from-date"
                  type="date"
                  className="input mono"
                  style={{ width: 140 }}
                  value={histFrom}
                  onChange={(e) => setHistFrom(e.target.value)}
                  title={isAr ? 'من تاريخ' : 'From date'}
                />
                <input
                  id="history-to-date"
                  type="date"
                  className="input mono"
                  style={{ width: 140 }}
                  value={histTo}
                  onChange={(e) => setHistTo(e.target.value)}
                  title={isAr ? 'إلى تاريخ' : 'To date'}
                />

                {(histSearch || histStatus !== 'all' || histType !== 'all' || histFrom || histTo) && (
                  <button
                    className="btn btn-sm"
                    onClick={() => {
                      setHistSearch('');
                      setHistStatus('all');
                      setHistType('all');
                      setHistFrom('');
                      setHistTo('');
                    }}
                  >
                    <X size={13} />
                    {isAr ? 'مسح' : 'Clear'}
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="card">
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t.invoiceNo}</th>
                    <th>{t.date}</th>
                    <th>{isAr ? 'النوع والتوصيل والسائق' : 'Channel, Delivery & Driver'}</th>
                    <th>{t.paymentMethod}</th>
                    <th>{t.discount}</th>
                    <th>{t.tax}</th>
                    <th>{t.total}</th>
                    <th>{t.status}</th>
                    <th>{t.actions}</th>
                  </tr>
                </thead>
                <tbody>
                  {!orders.length ? (
                    <tr>
                      <td colSpan={9} style={{ textAlign: 'center', padding: 28 }} className="text-muted">
                        {isAr ? 'لا توجد فواتير مطابقة لمعايير البحث' : 'No invoices match the current filter'}
                      </td>
                    </tr>
                  ) : (
                    orders.map((o) => {
                      const driverLabel = o.driver_ref_name_ar || o.driver_name || '';
                      return (
                        <tr key={o.id}>
                          <td className="mono" style={{ fontWeight: 700 }}>{o.order_no}</td>
                          <td className="mono" style={{ fontSize: 12 }}>
                            {String(o.created_at).slice(0, 16).replace('T', ' ')}
                          </td>
                          <td>
                            <div>
                              <strong>{t[o.order_type as 'dine_in' | 'takeaway' | 'delivery']}</strong>
                              {o.delivery_provider
                                ? ` (${o.delivery_provider === 'In-House Delivery' && isAr ? 'توصيل المطعم المباشر' : o.delivery_provider})`
                                : ''}
                              {o.table_code ? ` (${o.table_code})` : ''}
                            </div>
                            {driverLabel && (
                              <div style={{ fontSize: 11.5, color: 'var(--slate-blue)', fontWeight: 700 }}>
                                🛵 {isAr ? 'السائق:' : 'Driver:'} {driverLabel}
                              </div>
                            )}
                            {(o.customer_phone || o.customer_address || o.customer_name) && (
                              <div className="text-muted" style={{ fontSize: 11.5 }}>
                                {o.customer_name ? `${o.customer_name} • ` : ''}
                                {o.customer_phone ? `📞 ${o.customer_phone}` : ''}{' '}
                                {o.customer_address ? `• 📍 ${o.customer_address}` : ''}
                              </div>
                            )}
                          </td>
                          <td>{t[o.payment_method as 'cash' | 'card' | 'delivery' | 'split']}</td>
                          <td className="num text-crimson">
                            {Number(o.discount_amount) > 0 ? fmtMoney(o.discount_amount) : '—'}
                          </td>
                          <td className="num">{Number(o.tax_amount) > 0 ? fmtMoney(o.tax_amount) : '—'}</td>
                          <td className="num" style={{ fontWeight: 800 }}>{fmtMoney(o.total_amount, sym)}</td>
                          <td>
                            <span
                              className={`badge ${
                                o.status === 'paid'
                                  ? 'badge-emerald'
                                  : o.status === 'refunded'
                                    ? 'badge-crimson'
                                    : 'badge-amber'
                              }`}
                            >
                              {t[o.status as 'paid' | 'refunded' | 'open']}
                            </span>
                          </td>
                          <td>
                            <div className="row-gap">
                              <button
                                id={`history-reprint-${o.id}`}
                                className="btn btn-sm"
                                onClick={() => openReceiptById(o.id)}
                              >
                                <FileText size={13} />
                                {isAr ? 'طباعة / PDF' : 'Reprint / PDF'}
                              </button>
                              {o.status === 'paid' && canRefund && (
                                <button
                                  id={`history-refund-${o.id}`}
                                  className="btn btn-danger btn-sm"
                                  onClick={() => {
                                    setRefundRestock(true);
                                    setRefundTarget(o);
                                  }}
                                >
                                  <RotateCcw size={13} />
                                  {t.refund}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ADD / EDIT DINING TABLE MODAL */}
      {showTableModal && (
        <div className="modal-backdrop">
          <div className="modal modal-sm" id="table-modal">
            <div className="modal-header">
              <h3 className="modal-title">
                {editingTable
                  ? isAr ? 'تعديل بيانات الطاولة' : 'Edit Dining Table'
                  : isAr ? 'إضافة طاولة جديدة للصالة' : 'Add New Dining Table'}
              </h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setShowTableModal(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body stack-md">
              <div className="form-grid">
                <div className="form-group">
                  <label className="form-label">{isAr ? 'رمز الطاولة (Code)' : 'Table Code'}</label>
                  <input
                    id="table-form-code"
                    className="input mono"
                    value={tableForm.code}
                    onChange={(e) => setTableForm({ ...tableForm, code: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">{isAr ? 'عدد المقاعد' : 'Seats Count'}</label>
                  <input
                    id="table-form-seats"
                    type="number"
                    min={1}
                    max={30}
                    className="input mono"
                    value={tableForm.seats}
                    onChange={(e) => setTableForm({ ...tableForm, seats: e.target.value })}
                  />
                </div>
                <div className="form-group full">
                  <label className="form-label">{isAr ? 'اسم الطاولة (عربي) *' : 'Table Name (AR) *'}</label>
                  <input
                    id="table-form-name-ar"
                    className="input"
                    placeholder={isAr ? 'مثال: جلسة عائلية VIP' : 'e.g. Family VIP Booth'}
                    value={tableForm.name_ar}
                    onChange={(e) => setTableForm({ ...tableForm, name_ar: e.target.value })}
                  />
                </div>
                <div className="form-group full">
                  <label className="form-label">{isAr ? 'اسم الطاولة (إنجليزي)' : 'Table Name (EN)'}</label>
                  <input
                    id="table-form-name-en"
                    className="input"
                    value={tableForm.name_en}
                    onChange={(e) => setTableForm({ ...tableForm, name_en: e.target.value })}
                  />
                </div>
                {editingTable && editingTable.status !== 'occupied' && (
                  <div className="form-group full">
                    <label className="form-label">{t.status}</label>
                    <select
                      className="select"
                      value={tableForm.status}
                      onChange={(e) => setTableForm({ ...tableForm, status: e.target.value })}
                    >
                      <option value="available">{t.available}</option>
                      <option value="reserved">{t.reserved}</option>
                    </select>
                  </div>
                )}
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setShowTableModal(false)}>
                {t.cancel}
              </button>
              <button id="table-form-save" className="btn btn-primary" onClick={handleSaveTable}>
                <CheckCircle2 size={15} />
                {t.save}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ADD PRODUCT MODAL (PHOTO OPTIONAL) */}
      {showAddProduct && (
        <div className="modal-backdrop">
          <div className="modal">
            <div className="modal-header">
              <h3 className="modal-title">{isAr ? 'إضافة منتج جديد (بصورة أو بدون)' : 'Add New Product (Photo Optional)'}</h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setShowAddProduct(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body stack-md">
              <div className="form-grid">
                <div className="form-group">
                  <label className="form-label">{isAr ? 'التصنيف' : 'Category'}</label>
                  <select
                    className="select"
                    value={productForm.category_id}
                    onChange={(e) => setProductForm({ ...productForm, category_id: e.target.value })}
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>{pickName(c, lang)}</option>
                    ))}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">{t.price} ({sym}) *</label>
                  <input
                    id="new-prod-price"
                    type="number"
                    step="0.5"
                    className="input mono"
                    placeholder="35"
                    value={productForm.price}
                    onChange={(e) => setProductForm({ ...productForm, price: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">{isAr ? 'اسم المنتج (عربي) *' : 'Product Name (AR) *'}</label>
                  <input
                    id="new-prod-name-ar"
                    className="input"
                    placeholder={isAr ? 'مثال: بيتزا مارجريتا بالفرن' : 'e.g. Margherita Pizza'}
                    value={productForm.name_ar}
                    onChange={(e) => setProductForm({ ...productForm, name_ar: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">{isAr ? 'اسم المنتج (إنجليزي)' : 'Product Name (EN)'}</label>
                  <input
                    id="new-prod-name-en"
                    className="input"
                    placeholder="Margherita Pizza"
                    value={productForm.name_en}
                    onChange={(e) => setProductForm({ ...productForm, name_en: e.target.value })}
                  />
                </div>
              </div>

              <div className="form-group">
                <label className="form-label">
                  {isAr ? 'صورة المنتج (اختياري — يمكنك الحفظ بدون صورة)' : 'Product Photo (Optional)'}
                </label>
                <div className="image-upload-box">
                  {productForm.image_url ? (
                    <img src={productForm.image_url} alt="preview" className="image-upload-preview" />
                  ) : (
                    <div className="image-upload-preview" style={{ display: 'grid', placeItems: 'center' }}>
                      <ImageIcon size={20} />
                    </div>
                  )}
                  <div className="stack-sm" style={{ flex: 1, gap: 6 }}>
                    <div className="row-gap" style={{ gap: 6 }}>
                      <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
                        <Upload size={14} />
                        {isAr ? 'رفع صورة من جهازك' : 'Upload Image'}
                        <input
                          id="new-prod-file"
                          type="file"
                          accept="image/*"
                          style={{ display: 'none' }}
                          onChange={handleProductImageUpload}
                        />
                      </label>
                      <button
                        id="new-prod-no-photo-btn"
                        type="button"
                        className={`btn btn-sm ${!productForm.image_url ? 'btn-primary' : ''}`}
                        onClick={() => setProductForm({ ...productForm, image_url: '' })}
                      >
                        {isAr ? 'بدون صورة' : 'No Photo'}
                      </button>
                    </div>
                    <div className="row-gap" style={{ gap: 4 }}>
                      {PRESET_DISH_IMAGES.map((img) => (
                        <button
                          key={img.url}
                          type="button"
                          className={`btn btn-sm ${productForm.image_url === img.url ? 'btn-primary' : ''}`}
                          style={{ padding: '2px 7px', fontSize: 11 }}
                          onClick={() => setProductForm({ ...productForm, image_url: img.url })}
                        >
                          {isAr ? img.label_ar : img.label_en}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setShowAddProduct(false)}>{t.cancel}</button>
              <button id="save-new-prod-btn" className="btn btn-primary" onClick={handleCreateProduct}>
                <CheckCircle2 size={15} />
                {t.save}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PAYMENT MODAL (WITH DELIVERY CRM AUTO-FILL, DELIVERY FEE, DRIVER & DISCOUNT) */}
      {showPayModal && (
        <div className="modal-backdrop">
          <div className="modal">
            <div className="modal-header">
              <h3 className="modal-title">{t.checkoutPay}</h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setShowPayModal(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body stack-md">
              {payError && <div className="wizard-error">{payError}</div>}

              <div
                style={{
                  textAlign: 'center',
                  padding: '12px',
                  background: 'var(--accent-soft)',
                  borderRadius: 10,
                }}
              >
                <div style={{ fontSize: 12.5, color: 'var(--accent-text)', fontWeight: 700 }}>{t.grandTotal}</div>
                <div className="num" style={{ fontSize: 28, fontWeight: 800, color: 'var(--accent-text)' }}>
                  {fmtMoney(activeModalTotal, sym)}
                </div>
                {!settlingOrderId && (totals.discount > 0 || totals.deliveryFee > 0) && (
                  <div className="row-gap" style={{ justifyContent: 'center', fontSize: 12, marginTop: 2 }}>
                    {totals.discount > 0 && (
                      <span style={{ color: 'var(--crimson)', fontWeight: 700 }}>
                        {t.discount}: -{fmtMoney(totals.discount, sym)}
                      </span>
                    )}
                    {totals.deliveryFee > 0 && (
                      <span style={{ color: 'var(--slate-blue)', fontWeight: 700 }}>
                        {isAr ? 'توصيل:' : 'Delivery:'} +{fmtMoney(totals.deliveryFee, sym)}
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div className="form-group">
                <label className="form-label">{t.paymentMethod}</label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 6 }}>
                  {(['cash', 'card', 'delivery', 'split', 'credit', 'wallet', 'gift_card'] as const).map((pm) => (
                    <button
                      key={pm}
                      id={`pay-method-${pm}`}
                      className={`btn btn-sm ${paymentMethod === pm ? 'btn-primary' : ''}`}
                      onClick={() => {
                        setPayError('');
                        setPaymentMethod(pm);
                        if (pm === 'delivery' && Number(deliveryFee) === 0 && Number(settings?.default_delivery_fee) > 0) {
                          setDeliveryFee(String(settings.default_delivery_fee));
                        }
                      }}
                    >
                      {pm === 'credit'
                        ? isAr ? 'آجل (حساب)' : 'Credit'
                        : pm === 'wallet'
                          ? isAr ? 'محفظة العميل' : 'Wallet'
                          : pm === 'gift_card'
                            ? isAr ? 'بطاقة هدية' : 'Gift Card'
                            : t[pm]}
                    </button>
                  ))}
                </div>
              </div>

              {/* CUSTOMER WALLET PAYMENT PANEL */}
              {paymentMethod === 'wallet' && (
                <div
                  id="pay-wallet-box"
                  style={{
                    padding: 12,
                    borderRadius: 10,
                    background: 'var(--bg-subtle)',
                    border: '1px solid var(--emerald)',
                  }}
                  className="stack-sm"
                >
                  <strong style={{ fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <Wallet size={14} />
                    {isAr ? 'الدفع من محفظة العميل المسبقة الدفع (حساب 2105)' : 'Customer Prepaid Wallet Payment (GL 2105)'}
                  </strong>
                  <div className="grid-2" style={{ gap: 8 }}>
                    <input
                      id="pay-wallet-phone"
                      className="input mono"
                      placeholder={isAr ? 'رقم جوال العميل *' : 'Customer Phone *'}
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                    />
                    <input
                      className="input"
                      placeholder={isAr ? 'اسم العميل' : 'Customer Name'}
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                    />
                  </div>
                  {matchedCustomer ? (
                    <div className="text-emerald" style={{ fontSize: 12.5 }}>
                      ✓ {matchedCustomer.name} — {isAr ? 'رصيد المحفظة المتاح:' : 'Wallet Balance:'}{' '}
                      <strong className="num">{fmtMoney(matchedCustomer.wallet_balance || 0, sym)}</strong>
                    </div>
                  ) : (
                    <div className="text-muted" style={{ fontSize: 11.5 }}>
                      {isAr ? 'أدخل رقم جوال العميل المسجل للتحقق من رصيد محفظته.' : 'Enter registered phone to lookup wallet balance.'}
                    </div>
                  )}
                </div>
              )}

              {/* GIFT CARD PAYMENT PANEL */}
              {paymentMethod === 'gift_card' && (
                <div
                  id="pay-giftcard-box"
                  style={{
                    padding: 12,
                    borderRadius: 10,
                    background: 'var(--bg-subtle)',
                    border: '1px solid var(--accent)',
                  }}
                  className="stack-sm"
                >
                  <strong style={{ fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <Gift size={14} />
                    {isAr ? 'استخدام بطاقة هدية (حساب 2105 — يُدفع المتبقي نقداً تلقائياً)' : 'Redeem Gift Card (Remainder auto-paid Cash)'}
                  </strong>
                  <div className="row-gap" style={{ gap: 8 }}>
                    <input
                      id="pay-giftcard-input"
                      className="input mono"
                      style={{ flex: 1 }}
                      placeholder={isAr ? 'أدخل كود بطاقة الهدية (مثال: GIFT-1234)' : 'Enter Gift Card Code'}
                      value={giftCardCode}
                      onChange={(e) => {
                        setGiftCardCode(e.target.value);
                        setGiftCardInfo(null);
                      }}
                    />
                    <button
                      id="pay-giftcard-verify-btn"
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={handleValidateGiftCard}
                    >
                      {isAr ? 'تحقق' : 'Verify'}
                    </button>
                  </div>
                  {giftCardInfo && (
                    <div className="text-emerald" style={{ fontSize: 12.5 }}>
                      ✓ {giftCardInfo.code} — {isAr ? 'الرصيد المتاح:' : 'Available:'}{' '}
                      <strong className="num">{fmtMoney(giftCardInfo.remaining_amount, sym)}</strong>
                    </div>
                  )}
                </div>
              )}

              {/* CREDIT SALE CUSTOMER PHONE INPUT */}
              {paymentMethod === 'credit' && !isDeliveryPayment && (
                <div
                  id="pay-credit-box"
                  style={{
                    padding: 12,
                    borderRadius: 10,
                    background: 'var(--bg-subtle)',
                    border: '1px solid var(--amber)',
                  }}
                  className="stack-sm"
                >
                  <strong style={{ fontSize: 13 }}>
                    {isAr ? 'بيانات العميل الآجل (تسجيل الفاتورة على الحساب — 1105)' : 'Credit Account Customer (Posts to AR 1105)'}
                  </strong>
                  <div className="grid-2" style={{ gap: 8 }}>
                    <input
                      id="pay-credit-phone"
                      className="input mono"
                      placeholder={isAr ? 'رقم جوال العميل *' : 'Customer Phone *'}
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                    />
                    <input
                      id="pay-credit-name"
                      className="input"
                      placeholder={isAr ? 'اسم العميل / الشركة' : 'Customer / Company Name'}
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                    />
                  </div>
                  {matchedCustomer && (
                    <div className="text-emerald" style={{ fontSize: 12 }}>
                      ✓ {matchedCustomer.name} — {isAr ? 'الرصيد الآجل الحالي:' : 'Current Credit Balance:'}{' '}
                      <strong className="num">{fmtMoney(matchedCustomer.credit_balance || 0, sym)}</strong>
                    </div>
                  )}
                </div>
              )}

              {/* B2B COMPANY TAX INVOICE TOGGLE & FIELDS (فاتورة ضريبية للشركات) */}
              <div
                style={{
                  padding: 10,
                  borderRadius: 10,
                  background: 'var(--bg-subtle)',
                  border: `1px solid ${isB2bInvoice ? 'var(--accent)' : 'var(--border-color)'}`,
                }}
                className="stack-sm"
              >
                <label className="row-gap" style={{ cursor: 'pointer', gap: 8 }}>
                  <input
                    id="pay-b2b-toggle"
                    type="checkbox"
                    checked={isB2bInvoice}
                    onChange={(e) => setIsB2bInvoice(e.target.checked)}
                  />
                  <Building2 size={15} style={{ color: 'var(--accent)' }} />
                  <strong style={{ fontSize: 13 }}>
                    {isAr ? 'إصدار فاتورة ضريبية للشركات (B2B Tax Invoice)' : 'Issue Company Standard Tax Invoice (B2B)'}
                  </strong>
                </label>

                {isB2bInvoice && (
                  <div className="form-grid" id="pay-b2b-fields" style={{ marginTop: 6 }}>
                    <div className="form-group">
                      <label className="form-label">{isAr ? 'اسم الشركة / المؤسسة *' : 'Buyer Company Name *'}</label>
                      <input
                        id="pay-buyer-company"
                        className="input"
                        placeholder={isAr ? 'مثال: شركة الرواد للتجارة' : 'Company Name'}
                        value={buyerCompanyName}
                        onChange={(e) => setBuyerCompanyName(e.target.value)}
                      />
                    </div>
                    <div className="form-group">
                      <label className="form-label">{isAr ? 'الرقم الضريبي للمشتري *' : 'Buyer VAT Number *'}</label>
                      <input
                        id="pay-buyer-vat"
                        className="input mono"
                        placeholder="300000000000003"
                        value={buyerVatNumber}
                        onChange={(e) => setBuyerVatNumber(e.target.value)}
                      />
                    </div>
                    <div className="form-group">
                      <label className="form-label">{isAr ? 'السجل التجاري (اختياري)' : 'Commercial Reg. (Optional)'}</label>
                      <input
                        id="pay-buyer-cr"
                        className="input mono"
                        placeholder="1010XXXXXX"
                        value={buyerCrNumber}
                        onChange={(e) => setBuyerCrNumber(e.target.value)}
                      />
                    </div>
                    <div className="form-group">
                      <label className="form-label">{isAr ? 'العنوان الوطني للشركة' : 'Company Address'}</label>
                      <input
                        id="pay-buyer-address"
                        className="input"
                        placeholder={isAr ? 'الرياض - طريق الملك فهد' : 'Riyadh - King Fahd Rd'}
                        value={buyerAddress}
                        onChange={(e) => setBuyerAddress(e.target.value)}
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* DELIVERY CUSTOMER PHONE & ADDRESS SECTION */}
              {isDeliveryPayment && (
                <div className="delivery-info-box" id="pay-delivery-details-box">
                  <div className="row-between">
                    <div className="row-gap" style={{ color: 'var(--slate-blue)', fontWeight: 800, fontSize: 13.5 }}>
                      <Truck size={16} />
                      {isAr ? 'بيانات توصيل العميل (تعبئة ذكية من سجل العملاء)' : 'Delivery Customer Details (Smart CRM Auto-Fill)'}
                    </div>
                    {matchedCustomer && (
                      <span className="badge badge-emerald" id="pay-crm-matched-badge">
                        ★ {matchedCustomer.orders_count || 0} {isAr ? 'طلب سابق' : 'past orders'}
                      </span>
                    )}
                  </div>
                  <div className="form-grid">
                    <div className="form-group">
                      <label className="form-label">
                        <Phone size={12} style={{ marginInlineEnd: 4 }} />
                        {isAr ? 'رقم هاتف العميل *' : 'Customer Phone *'}
                      </label>
                      <input
                        id="pay-delivery-phone"
                        className="input mono"
                        placeholder="05XXXXXXXX"
                        value={customerPhone}
                        onChange={(e) => {
                          setPayError('');
                          setCustomerPhone(e.target.value);
                        }}
                      />
                    </div>
                    <div className="form-group">
                      <label className="form-label">{isAr ? 'اسم العميل' : 'Customer Name'}</label>
                      <input
                        id="pay-delivery-name"
                        className="input"
                        placeholder={isAr ? 'اسم العميل' : 'Customer Name'}
                        value={customerName}
                        onChange={(e) => setCustomerName(e.target.value)}
                      />
                    </div>

                    {!matchedCustomer && customerMatches.length > 0 && (
                      <div className="form-group full" id="pay-customer-matches">
                        <div className="row-gap" style={{ gap: 5 }}>
                          <span className="text-muted" style={{ fontSize: 11.5 }}>
                            {isAr ? 'عملاء مسجلون:' : 'Saved customers:'}
                          </span>
                          {customerMatches.slice(0, 4).map((m) => (
                            <button
                              key={m.id}
                              type="button"
                              className="btn btn-sm"
                              style={{ fontSize: 11.5, padding: '2px 8px' }}
                              onClick={() => applyCustomerMatch(m)}
                            >
                              {m.name} ({m.phone})
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="form-group full">
                      <label className="form-label">
                        <MapPin size={12} style={{ marginInlineEnd: 4 }} />
                        {isAr ? 'عنوان العميل بالتفصيل *' : 'Customer Delivery Address *'}
                      </label>
                      <input
                        id="pay-delivery-address"
                        className="input"
                        placeholder={isAr ? 'الحي، الشارع، رقم المبنى / الدور...' : 'District, Street, Building / Floor...'}
                        value={customerAddress}
                        onChange={(e) => {
                          setPayError('');
                          setCustomerAddress(e.target.value);
                        }}
                      />
                    </div>
                    <div className="form-group">
                      <label className="form-label">{t.deliveryApp}</label>
                      <select
                        id="pay-delivery-provider"
                        className="select"
                        value={deliveryProvider}
                        onChange={(e) => setDeliveryProvider(e.target.value)}
                      >
                        <option value="In-House Delivery">{isAr ? 'توصيل المطعم المباشر' : 'In-House Delivery'}</option>
                        <option value="HungerStation">HungerStation — هنقرستيشن</option>
                        <option value="Jahez">Jahez — جاهز</option>
                        <option value="Keeta">Keeta — كيتا</option>
                        <option value="Talabat">Talabat — طلبات</option>
                      </select>
                    </div>

                    {!settlingOrderId && (
                      <div className="form-group">
                        <label className="form-label">{isAr ? `رسوم التوصيل (${sym})` : `Delivery Fee (${sym})`}</label>
                        <input
                          id="pay-delivery-fee"
                          type="number"
                          min={0}
                          step="0.5"
                          className="input mono"
                          value={deliveryFee}
                          onChange={(e) => {
                            const nextFee = e.target.value;
                            setDeliveryFee(nextFee);
                          }}
                        />
                      </div>
                    )}

                    <div className="form-group full">
                      <label className="form-label">
                        <UserCheck size={12} style={{ marginInlineEnd: 4 }} />
                        {isAr ? 'تعيين السائق للطلب' : 'Assign Delivery Driver'}
                      </label>
                      <div className="row-gap" style={{ gap: 6 }}>
                        <select
                          id="pay-delivery-driver"
                          className="select"
                          style={{ flex: 1 }}
                          value={selectedDriverId}
                          onChange={(e) => setSelectedDriverId(e.target.value)}
                        >
                          <option value="">{isAr ? '— اختر السائق —' : '— Select Driver —'}</option>
                          {drivers.map((d) => (
                            <option key={d.id} value={d.id}>
                              {isAr ? d.name_ar : d.name_en} {d.phone ? `(${d.phone})` : ''}
                            </option>
                          ))}
                        </select>
                        <button
                          id="quick-add-driver-toggle"
                          type="button"
                          className="btn btn-sm"
                          title={isAr ? 'إضافة سائق سريعاً' : 'Quick Add Driver'}
                          onClick={() => setShowQuickDriver((v) => !v)}
                        >
                          <Plus size={14} />
                        </button>
                      </div>
                    </div>

                    {showQuickDriver && (
                      <div
                        className="form-group full"
                        style={{
                          padding: 10,
                          background: 'var(--bg-surface)',
                          borderRadius: 8,
                          border: '1px solid var(--border-color)',
                        }}
                      >
                        <div className="row-gap" style={{ gap: 6 }}>
                          <input
                            id="quick-driver-name"
                            className="input"
                            style={{ flex: 1 }}
                            placeholder={isAr ? 'اسم السائق الجديد' : 'New driver name'}
                            value={quickDriverName}
                            onChange={(e) => setQuickDriverName(e.target.value)}
                          />
                          <input
                            id="quick-driver-phone"
                            className="input mono"
                            style={{ width: 130 }}
                            placeholder={isAr ? 'رقم الجوال' : 'Phone'}
                            value={quickDriverPhone}
                            onChange={(e) => setQuickDriverPhone(e.target.value)}
                          />
                          <button
                            id="quick-add-driver-btn"
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={handleQuickAddDriver}
                          >
                            {isAr ? 'حفظ' : 'Add'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {paymentMethod === 'cash' && (
                <div className="stack-sm">
                  <div className="form-group">
                    <label className="form-label">{t.cashTendered}</label>
                    <input
                      id="pay-cash-tendered"
                      type="number"
                      step="0.5"
                      className="input mono"
                      value={cashTendered}
                      onChange={(e) => setCashTendered(e.target.value)}
                    />
                  </div>
                  <div className="row-gap">
                    {[50, 100, 200, 500].map((bill) => (
                      <button
                        key={bill}
                        className="btn btn-sm"
                        onClick={() => setCashTendered(String(bill))}
                      >
                        {bill}
                      </button>
                    ))}
                    <button
                      className="btn btn-sm"
                      onClick={() => setCashTendered(activeModalTotal.toFixed(2))}
                    >
                      {isAr ? 'مطابق' : 'Exact'}
                    </button>
                  </div>
                  <div className="row-between" style={{ padding: '8px 12px', background: 'var(--emerald-soft)', borderRadius: 8 }}>
                    <span style={{ fontWeight: 700, color: 'var(--emerald)' }}>{t.changeDue}</span>
                    <strong className="num text-emerald">{fmtMoney(changeDue, sym)}</strong>
                  </div>
                </div>
              )}

              {paymentMethod === 'split' && (
                <div className="form-grid">
                  <div className="form-group">
                    <label className="form-label">{t.cash}</label>
                    <input
                      type="number"
                      className="input mono"
                      value={splitCash}
                      onChange={(e) => setSplitCash(e.target.value)}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">{t.card}</label>
                    <input
                      type="number"
                      className="input mono"
                      disabled
                      value={Math.max(0, activeModalTotal - Number(splitCash || 0)).toFixed(2)}
                    />
                  </div>
                </div>
              )}
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setShowPayModal(false)}>
                {t.cancel}
              </button>
              <button
                id="confirm-pay-btn"
                className="btn btn-emerald"
                disabled={submitting}
                onClick={handleConfirmPayment}
              >
                <CheckCircle2 size={16} />
                {t.confirmPay}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* REUSABLE 80MM / A4 / KITCHEN PREP TICKET & PDF MODAL */}
      {receiptOrder && (
        <InvoiceModal
          order={receiptOrder}
          settings={settings}
          lang={lang}
          onClose={() => setReceiptOrder(null)}
          onToast={onToast}
        />
      )}

      {/* SIZES & MODIFIERS PICKER MODAL */}
      {modifierItem && (
        <ModifierPickerModal
          item={modifierItem}
          lang={lang}
          currencySymbol={sym || 'ر.س'}
          onCancel={() => setModifierItem(null)}
          onConfirm={(finalPrice, modNotes) => {
            pushCartItem(modifierItem, finalPrice, modNotes);
            setModifierItem(null);
            playChime('checkout');
          }}
        />
      )}

      {/* OCCUPIED TABLE ORDER MANAGER (SPLIT BILL / TRANSFER / MERGE / MANAGER-PIN VOID) */}
      {managingTable && (
        <TableOrderManagerModal
          table={managingTable}
          allTables={tables}
          lang={lang}
          currencySymbol={sym || 'ر.س'}
          currentUser={currentUser}
          onClose={() => setManagingTable(null)}
          onUpdated={async (splitOrd) => {
            await loadAll();
            onDataChanged();
            if (splitOrd) setReceiptOrder(splitOrd);
          }}
          onToast={onToast}
        />
      )}

      {/* REFUND CONFIRMATION MODAL */}
      {refundTarget && (
        <div className="modal-backdrop">
          <div className="modal modal-sm" id="refund-confirm-modal">
            <div className="modal-header">
              <h3 className="modal-title text-crimson">
                <RotateCcw size={16} style={{ marginInlineEnd: 6 }} />
                {isAr ? 'تأكيد إرجاع الفاتورة' : 'Confirm Invoice Refund'}
              </h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setRefundTarget(null)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body stack-md">
              <div style={{ fontSize: 13.5, lineHeight: 1.6 }}>
                {isAr ? (
                  <>
                    هل تريد بالتأكيد إرجاع الفاتورة <strong className="mono">{refundTarget.order_no}</strong> بقيمة{' '}
                    <strong className="num">{fmtMoney(refundTarget.total_amount, sym)}</strong>؟ سيتم عكس القيود المحاسبية تلقائياً.
                  </>
                ) : (
                  <>
                    Are you sure you want to refund invoice <strong className="mono">{refundTarget.order_no}</strong> (
                    <strong className="num">{fmtMoney(refundTarget.total_amount, sym)}</strong>)? Accounting entries will be reversed automatically.
                  </>
                )}
              </div>

              <label className="row-gap" style={{ cursor: 'pointer', padding: '10px 12px', background: 'var(--bg-subtle)', borderRadius: 8 }}>
                <input
                  id="refund-restock-checkbox"
                  type="checkbox"
                  checked={refundRestock}
                  onChange={(e) => setRefundRestock(e.target.checked)}
                />
                <span style={{ fontSize: 13, fontWeight: 600 }}>
                  {isAr ? 'إرجاع مكونات الفاتورة إلى المخزون (Restock)' : 'Restock recipe ingredients back to inventory'}
                </span>
              </label>
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setRefundTarget(null)}>
                {t.cancel}
              </button>
              <button
                id="confirm-refund-btn"
                className="btn btn-danger"
                disabled={refunding}
                onClick={handleConfirmRefund}
              >
                <RotateCcw size={15} />
                {refunding
                  ? isAr ? 'جاري الإرجاع...' : 'Refunding...'
                  : isAr ? 'تأكيد الإرجاع النهائي' : 'Confirm Refund'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TABLE QR SELF-ORDER TENT CARD MODAL */}
      {qrModalData && (
        <div className="modal-backdrop">
          <div className="modal modal-sm" id="table-qr-modal">
            <div className="modal-header no-print">
              <h3 className="modal-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <QrCode size={16} />
                {isAr
                  ? `كود المنيو الذاتي — ${qrModalData.table?.code}`
                  : `QR Self-Order Menu — ${qrModalData.table?.code}`}
              </h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setQrModalData(null)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body stack-md" style={{ textAlign: 'center' }}>
              <div
                className="receipt-paper printable-area"
                style={{ margin: '0 auto', padding: 18, textAlign: 'center' }}
              >
                <div style={{ fontSize: 16, fontWeight: 900, marginBottom: 4 }}>
                  {settings?.restaurant_name_ar || 'Mahmoud restaurant'}
                </div>
                <div style={{ fontSize: 14, fontWeight: 800, color: '#d97706', marginBottom: 10 }}>
                  {isAr
                    ? `امسح الكود للطلب من طاولة ${qrModalData.table?.code}`
                    : `Scan to Order — Table ${qrModalData.table?.code}`}
                </div>
                <div
                  style={{ display: 'inline-block', padding: 10, background: '#fff', borderRadius: 10 }}
                  dangerouslySetInnerHTML={{ __html: qrModalData.qr_svg || '' }}
                />
                <div className="mono" style={{ fontSize: 11, color: '#555', marginTop: 8, wordBreak: 'break-all' }}>
                  {qrModalData.url}
                </div>
              </div>
              <div className="row-gap no-print" style={{ justifyContent: 'center', gap: 8 }}>
                <a
                  href={`?qr=${encodeURIComponent(qrModalData.table?.code || '')}`}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-emerald btn-sm"
                >
                  <Smartphone size={14} />
                  {isAr ? 'معاينة شاشة الطلب' : 'Preview QR Menu'}
                </a>
                <button className="btn btn-primary btn-sm" onClick={() => window.print()}>
                  {isAr ? 'طباعة بطاقة الطاولة' : 'Print Table Card'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* NEW TABLE RESERVATION MODAL */}
      {showResModal && (
        <div className="modal-backdrop">
          <div className="modal modal-sm" id="reservation-modal">
            <div className="modal-header">
              <h3 className="modal-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Calendar size={16} />
                {isAr ? 'حجز طاولة جديد' : 'New Table Reservation'}
              </h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setShowResModal(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body stack-md">
              <div className="form-group">
                <label className="form-label">{isAr ? 'اسم العميل *' : 'Customer Name *'}</label>
                <input
                  id="res-customer-name"
                  className="input"
                  value={resForm.customer_name}
                  onChange={(e) => setResForm((p) => ({ ...p, customer_name: e.target.value }))}
                />
              </div>
              <div className="grid-2" style={{ gap: 8 }}>
                <div className="form-group">
                  <label className="form-label">{isAr ? 'رقم الجوال' : 'Phone'}</label>
                  <input
                    id="res-customer-phone"
                    className="input mono"
                    value={resForm.customer_phone}
                    onChange={(e) => setResForm((p) => ({ ...p, customer_phone: e.target.value }))}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">{isAr ? 'عدد الأفراد' : 'Party Size'}</label>
                  <input
                    id="res-party-size"
                    type="number"
                    min="1"
                    className="input num"
                    value={resForm.party_size}
                    onChange={(e) => setResForm((p) => ({ ...p, party_size: e.target.value }))}
                  />
                </div>
              </div>
              <div className="grid-2" style={{ gap: 8 }}>
                <div className="form-group">
                  <label className="form-label">{isAr ? 'الطاولة (اختياري)' : 'Table (optional)'}</label>
                  <select
                    id="res-table-select"
                    className="select"
                    value={resForm.table_id}
                    onChange={(e) => setResForm((p) => ({ ...p, table_id: e.target.value }))}
                  >
                    <option value="">{isAr ? '— اختياري —' : '— Optional —'}</option>
                    {tables.map((tb) => (
                      <option key={tb.id} value={tb.id}>
                        {tb.code} — {pickName(tb, lang)} ({tb.seats})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">{isAr ? 'موعد الحجز *' : 'Date & Time *'}</label>
                  <input
                    id="res-datetime"
                    type="datetime-local"
                    className="input mono"
                    value={resForm.reserved_at}
                    onChange={(e) => setResForm((p) => ({ ...p, reserved_at: e.target.value }))}
                  />
                </div>
              </div>
              <div className="form-group">
                <label className="form-label">{isAr ? 'ملاحظات' : 'Notes'}</label>
                <input
                  className="input"
                  placeholder={isAr ? 'مثال: قسم العائلات، مناسبة عيد ميلاد...' : 'Notes...'}
                  value={resForm.notes}
                  onChange={(e) => setResForm((p) => ({ ...p, notes: e.target.value }))}
                />
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setShowResModal(false)}>{t.cancel}</button>
              <button id="res-save-btn" className="btn btn-primary" onClick={handleSaveReservation}>
                {isAr ? 'تأكيد الحجز' : 'Confirm Reservation'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
