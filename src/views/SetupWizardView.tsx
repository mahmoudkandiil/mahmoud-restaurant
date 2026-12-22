import { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Coffee,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Network,
  Plus,
  Rocket,
  ShieldCheck,
  Store,
  Trash2,
  Truck,
  UserPlus,
  UtensilsCrossed,
} from 'lucide-react';
import { api, setServerBaseUrl, testServerConnection } from '../api';
import { DICT, type Lang } from '../i18n';

interface ExtraUserDraft {
  name_ar: string;
  name_en: string;
  role: 'cashier' | 'accountant' | 'chef' | 'waiter' | 'admin';
  pin: string;
  phone: string;
  monthly_salary: string;
}

interface SetupWizardProps {
  lang: Lang;
  onChangeLang: (lang: Lang) => void;
  initialSettings?: any;
  onCompleted: (result: { settings: any; adminUser: any; users: any[]; token?: string }) => void;
}

const SYSTEM_TYPES = [
  {
    id: 'full_restaurant' as const,
    icon: UtensilsCrossed,
    title_ar: 'مطعم متكامل (صالة + سفري + توصيل)',
    title_en: 'Full-Service Restaurant',
    desc_ar: 'يشمل خريطة الطاولات، طلبات الصالة، السفري، وتطبيقات التوصيل',
    desc_en: 'Floor plan tables, dine-in service, takeaway & delivery apps',
  },
  {
    id: 'fast_food' as const,
    icon: Store,
    title_ar: 'مطعم وجبات سريعة (سفري وتوصيل)',
    title_en: 'Fast Food / Quick Service',
    desc_ar: 'نقطة بيع سريعة افتراضياً للسفري والتوصيل مع إصدار فوري للفاتورة',
    desc_en: 'Rapid counter takeaway & delivery checkout workflow',
  },
  {
    id: 'cafe' as const,
    icon: Coffee,
    title_ar: 'كافيه ومخبوزات (Café)',
    title_en: 'Café & Bakery',
    desc_ar: 'بيع سريع للمشروبات والمخبوزات مع إدارة الطاولات والوصفات',
    desc_en: 'Quick drinks & pastry POS with optional tables & recipe COGS',
  },
  {
    id: 'cloud_kitchen' as const,
    icon: Truck,
    title_ar: 'مطبخ سحابي (توصيل فقط)',
    title_en: 'Cloud Kitchen (Delivery Only)',
    desc_ar: 'مصمم لطلبات تطبيقات التوصيل (هنقرستيشن، جاهز، كيتا، طلبات)',
    desc_en: 'Optimized for delivery aggregators & multi-brand fulfillment',
  },
];

const PRESET_OPTIONS = [
  { key: 'saudi', label_ar: 'السعودية (SAR • 15% + ZATCA QR)', label_en: 'Saudi Arabia (SAR • 15% + ZATCA QR)', code: 'SAR', symAr: 'ر.س', symEn: 'SAR', tax: 15, inc: true, qr: true },
  { key: 'egypt', label_ar: 'مصر (EGP • 14% ضريبة)', label_en: 'Egypt (EGP • 14% VAT)', code: 'EGP', symAr: 'ج.م', symEn: 'EGP', tax: 14, inc: false, qr: false },
  { key: 'uae', label_ar: 'الإمارات (AED • 5% ضريبة)', label_en: 'UAE (AED • 5% VAT)', code: 'AED', symAr: 'د.إ', symEn: 'AED', tax: 5, inc: true, qr: false },
  { key: 'custom', label_ar: 'عملة وضريبة مخصصة', label_en: 'Custom Currency & Tax', code: 'USD', symAr: '$', symEn: '$', tax: 0, inc: false, qr: false },
];

export function SetupWizardView({ lang, onChangeLang, initialSettings, onCompleted }: SetupWizardProps) {
  const t = DICT[lang];
  const isAr = lang === 'ar';
  const totalSteps = 6;

  const [step, setStep] = useState(1);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Step 2: System Type & Data Mode (default = 'clean' -> start from ZERO with 0 products!)
  const [businessType, setBusinessType] = useState<'full_restaurant' | 'fast_food' | 'cafe' | 'cloud_kitchen'>(
    initialSettings?.business_type || 'full_restaurant',
  );
  const [dataMode, setDataMode] = useState<'demo' | 'clean'>('clean');

  // Optional Client-Server LAN connect right from Step 1
  const [showClientConnect, setShowClientConnect] = useState(false);
  const [clientServerIp, setClientServerIp] = useState('http://192.168.1.10:3456');
  const [testingClient, setTestingClient] = useState(false);

  // Step 3: Restaurant Identity & Tax/Currency
  const [restaurantNameAr, setRestaurantNameAr] = useState(initialSettings?.restaurant_name_ar || '');
  const [restaurantNameEn, setRestaurantNameEn] = useState(initialSettings?.restaurant_name_en || '');
  const [phone, setPhone] = useState(initialSettings?.phone || '');
  const [vatNumber, setVatNumber] = useState(initialSettings?.vat_number || '');
  const [presetKey, setPresetKey] = useState(initialSettings?.preset_key || 'saudi');
  const [taxEnabled, setTaxEnabled] = useState<boolean>(initialSettings?.tax_enabled !== 0);
  const [customCurrencyCode, setCustomCurrencyCode] = useState('SAR');
  const [customCurrencySym, setCustomCurrencySym] = useState('ر.س');
  const [customTaxRate, setCustomTaxRate] = useState('15');

  // Step 4: Master Admin & PIN
  const [adminNameAr, setAdminNameAr] = useState(isAr ? 'المدير الرئيسي' : 'System Admin');
  const [adminNameEn, setAdminNameEn] = useState('System Admin');
  const [adminPin, setAdminPin] = useState('');
  const [adminPinConfirm, setAdminPinConfirm] = useState('');
  const [showPin, setShowPin] = useState(false);

  // Step 5: Additional Users
  const [extraUsers, setExtraUsers] = useState<ExtraUserDraft[]>([]);
  const [draftUser, setDraftUser] = useState<ExtraUserDraft>({
    name_ar: '',
    name_en: '',
    role: 'cashier',
    pin: '',
    phone: '',
    monthly_salary: '4000',
  });

  const NextIcon = isAr ? ArrowLeft : ArrowRight;
  const BackIcon = isAr ? ArrowRight : ArrowLeft;

  const handleNext = () => {
    setError('');
    if (step === 3) {
      if (!restaurantNameAr.trim()) {
        setError(isAr ? 'يرجى إدخال اسم المطعم للمتابعة' : 'Please enter your restaurant name');
        return;
      }
    }
    if (step === 4) {
      if (!adminNameAr.trim()) {
        setError(isAr ? 'يرجى إدخال اسم المستخدم الرئيسي' : 'Please enter the master admin name');
        return;
      }
      if (adminPin.trim().length < 4) {
        setError(isAr ? 'الرقم السري يجب أن يتكون من 4 أرقام/أحرف على الأقل' : 'Master PIN must be at least 4 characters');
        return;
      }
      if (adminPin !== adminPinConfirm) {
        setError(isAr ? 'الرقم السري وتأكيده غير متطابقين' : 'PIN confirmation does not match');
        return;
      }
    }
    setStep((s) => Math.min(totalSteps, s + 1));
  };

  const handleAddExtraUser = () => {
    setError('');
    if (!draftUser.name_ar.trim()) {
      setError(isAr ? 'يرجى إدخال اسم المستخدم الإضافي' : 'Enter the additional user name');
      return;
    }
    if (draftUser.pin.trim().length < 4) {
      setError(isAr ? 'الرقم السري للمستخدم يجب أن يكون 4 خانات على الأقل' : 'User PIN must be at least 4 characters');
      return;
    }
    if (draftUser.pin.trim() === adminPin.trim() || extraUsers.some((u) => u.pin.trim() === draftUser.pin.trim())) {
      setError(isAr ? 'هذا الرقم السري مستخدم بالفعل — اختر رقماً مختلفاً' : 'This PIN is already assigned to another user');
      return;
    }
    setExtraUsers((prev) => [
      ...prev,
      { ...draftUser, name_en: draftUser.name_en.trim() || draftUser.name_ar.trim() },
    ]);
    setDraftUser({ name_ar: '', name_en: '', role: 'cashier', pin: '', phone: '', monthly_salary: '4000' });
  };

  const handleFinish = async () => {
    setError('');
    setSubmitting(true);
    try {
      const selectedPreset = PRESET_OPTIONS.find((p) => p.key === presetKey) || PRESET_OPTIONS[0];
      const payload: Record<string, unknown> = {
        business_type: businessType,
        data_mode: dataMode,
        tax_enabled: taxEnabled,
        restaurant_name_ar: restaurantNameAr.trim(),
        restaurant_name_en: restaurantNameEn.trim() || restaurantNameAr.trim(),
        phone: phone.trim(),
        vat_number: taxEnabled ? vatNumber.trim() : '',
        preset_key: presetKey,
        admin: {
          name_ar: adminNameAr.trim(),
          name_en: adminNameEn.trim() || adminNameAr.trim(),
          pin: adminPin.trim(),
          phone: phone.trim(),
        },
        extra_users: extraUsers.map((u) => ({
          name_ar: u.name_ar.trim(),
          name_en: u.name_en.trim() || u.name_ar.trim(),
          role: u.role,
          pin: u.pin.trim(),
          phone: u.phone.trim(),
          monthly_salary: Number(u.monthly_salary || 0),
        })),
      };

      if (presetKey === 'custom') {
        payload.currency_code = customCurrencyCode.trim() || 'USD';
        payload.currency_symbol_ar = customCurrencySym.trim() || '$';
        payload.currency_symbol_en = customCurrencySym.trim() || '$';
        payload.tax_rate = taxEnabled ? Number(customTaxRate || 0) : 0;
        payload.tax_inclusive = false;
        payload.enable_zatca_qr = false;
      } else {
        payload.currency_code = selectedPreset.code;
        payload.currency_symbol_ar = selectedPreset.symAr;
        payload.currency_symbol_en = selectedPreset.symEn;
        payload.tax_rate = taxEnabled ? selectedPreset.tax : 0;
        payload.tax_inclusive = taxEnabled ? selectedPreset.inc : false;
        payload.enable_zatca_qr = taxEnabled ? selectedPreset.qr : false;
      }

      const res = await api('/api/setup/complete', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      onCompleted(res);
    } catch (e: any) {
      setError(e.message || 'Setup failed');
    } finally {
      setSubmitting(false);
    }
  };

  const selectedTypeObj = SYSTEM_TYPES.find((s) => s.id === businessType) || SYSTEM_TYPES[0];
  const selectedPresetObj = PRESET_OPTIONS.find((p) => p.key === presetKey) || PRESET_OPTIONS[0];

  return (
    <div className="wizard-screen" id="setup-wizard-screen">
      <div className="wizard-card">
        {/* Top Progress Header */}
        <div className="wizard-header">
          <div className="row-gap">
            <img src="./logo.png" alt={t.brandName} className="brand-logo-img" style={{ width: 38, height: 38 }} />
            <div>
              <div style={{ fontWeight: 800, fontSize: 14 }}>{t.brandName}</div>
              <div className="text-muted" style={{ fontSize: 11.5 }}>
                {isAr ? `الخطوة ${step} من ${totalSteps}` : `Step ${step} of ${totalSteps}`}
              </div>
            </div>
          </div>

          <div className="wizard-dots" aria-label="Setup progress">
            {Array.from({ length: totalSteps }).map((_, i) => (
              <span
                key={i}
                className={`wizard-dot ${i + 1 === step ? 'active' : i + 1 < step ? 'done' : ''}`}
              />
            ))}
          </div>

          <button
            id="wizard-lang-btn"
            className="btn btn-sm"
            onClick={() => onChangeLang(isAr ? 'en' : 'ar')}
          >
            <Globe size={14} />
            {isAr ? 'English' : 'العربية'}
          </button>
        </div>

        {/* Thin Progress Bar */}
        <div className="wizard-progress-track">
          <div className="wizard-progress-fill" style={{ width: `${(step / totalSteps) * 100}%` }} />
        </div>

        {/* Body */}
        <div className="wizard-body" key={`step-${step}`}>
          {error && (
            <div className="wizard-error" role="alert">
              {error}
            </div>
          )}

          {/* STEP 1: WELCOME & LANGUAGE (PHONE HELLO SCREEN) */}
          {step === 1 && (
            <div className="wizard-welcome">
              <img
                src="./logo.png"
                alt="Mahmoud restaurant"
                style={{
                  width: 82,
                  height: 82,
                  borderRadius: 20,
                  boxShadow: '0 10px 26px rgba(28, 25, 23, 0.24)',
                  marginBottom: 4,
                }}
              />
              <h1 className="wizard-title">
                {isAr ? 'مرحباً بك في Mahmoud restaurant' : 'Welcome to Mahmoud restaurant'}
              </h1>
              <p className="wizard-subtitle">
                {isAr
                  ? 'دعنا نجهز نظام مطعمك المحاسبي في خطوات سريعة — تماماً مثل إعداد هاتفك الجديد.'
                  : "Let's configure your restaurant accounting & POS system in a few quick steps — just like setting up a new phone."}
              </p>

              <div className="wizard-lang-grid">
                <button
                  id="wizard-select-ar"
                  className={`wizard-option-card ${lang === 'ar' ? 'selected' : ''}`}
                  onClick={() => onChangeLang('ar')}
                >
                  <div className="wizard-option-top">
                    <strong style={{ fontSize: 16 }}>العربية (RTL)</strong>
                    {lang === 'ar' && <CheckCircle2 size={18} className="text-emerald" />}
                  </div>
                  <span className="text-muted" style={{ fontSize: 12.5 }}>
                    واجهة عربية كاملة متوافقة مع الفوترة الإلكترونية
                  </span>
                </button>

                <button
                  id="wizard-select-en"
                  dir="ltr"
                  className={`wizard-option-card ${lang === 'en' ? 'selected' : ''}`}
                  onClick={() => onChangeLang('en')}
                >
                  <div className="wizard-option-top">
                    <strong style={{ fontSize: 16 }}>English (LTR)</strong>
                    {lang === 'en' && <CheckCircle2 size={18} className="text-emerald" />}
                  </div>
                  <span className="text-muted" style={{ fontSize: 12.5 }}>
                    Full English interface with instant Arabic switch
                  </span>
                </button>
              </div>

              <div className="wizard-checklist-pills">
                <span className="badge badge-neutral">1. {isAr ? 'نوع النظام' : 'System Type'}</span>
                <span className="badge badge-neutral">2. {isAr ? 'اسم المطعم والضريبة' : 'Restaurant & Tax'}</span>
                <span className="badge badge-neutral">3. {isAr ? 'الرقم السري الرئيسي' : 'Master PIN'}</span>
                <span className="badge badge-neutral">4. {isAr ? 'إضافة المستخدمين' : 'Add Staff'}</span>
              </div>

              {/* Client-Server Quick Connect for Secondary Terminals */}
              <div style={{ width: '100%', maxWidth: 520, marginTop: 6 }}>
                <button
                  id="wizard-client-mode-toggle"
                  type="button"
                  className="btn btn-sm"
                  style={{ width: '100%' }}
                  onClick={() => setShowClientConnect((v) => !v)}
                >
                  <Network size={14} />
                  {isAr
                    ? 'هل هذا جهاز عميل (كاشير إضافي)؟ اتصل بالسيرفر الرئيسي مباشرة'
                    : 'Secondary Cashier PC? Connect to Main Server (LAN Client Mode)'}
                </button>
                {showClientConnect && (
                  <div className="wizard-subbox stack-sm" style={{ marginTop: 8, textAlign: 'start' }}>
                    <label className="form-label">
                      {isAr ? 'أدخل عنوان السيرفر الرئيسي على الشبكة:' : 'Enter Main Server LAN URL:'}
                    </label>
                    <div className="row-gap">
                      <input
                        id="wizard-client-ip-input"
                        className="input mono"
                        style={{ flex: 1 }}
                        value={clientServerIp}
                        onChange={(e) => setClientServerIp(e.target.value)}
                      />
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={testingClient}
                        onClick={async () => {
                          setError('');
                          setTestingClient(true);
                          const check = await testServerConnection(clientServerIp);
                          setTestingClient(false);
                          if (!check.ok) {
                            setError(
                              isAr
                                ? `تعذر الاتصال بالسيرفر (${check.error || 'تأكد من تشغيل الجهاز الرئيسي'})`
                                : `Could not reach Main Server (${check.error || 'check IP'})`,
                            );
                            return;
                          }
                          setServerBaseUrl(clientServerIp);
                          window.location.reload();
                        }}
                      >
                        {testingClient
                          ? isAr ? 'جاري الفحص...' : 'Checking...'
                          : isAr ? 'اتصال الآن' : 'Connect'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* STEP 2: SYSTEM TYPE */}
          {step === 2 && (
            <div className="stack-md">
              <div>
                <h2 className="wizard-step-title">
                  {isAr ? 'ما نوع نشاط مطعمك؟' : 'Choose Your Restaurant System Type'}
                </h2>
                <p className="wizard-step-desc">
                  {isAr
                    ? 'سنضبط شاشة نقطة البيع والطلبات الافتراضية بناءً على طبيعة عملك.'
                    : 'We will tailor the POS default channel and workspace layout to match your operations.'}
                </p>
              </div>

              <div className="grid-2">
                {SYSTEM_TYPES.map((st) => {
                  const Icon = st.icon;
                  const active = businessType === st.id;
                  return (
                    <button
                      key={st.id}
                      id={`wizard-type-${st.id}`}
                      className={`wizard-option-card ${active ? 'selected' : ''}`}
                      onClick={() => setBusinessType(st.id)}
                    >
                      <div className="wizard-option-top">
                        <span className="kpi-icon" style={{ width: 36, height: 36 }}>
                          <Icon size={18} />
                        </span>
                        {active && <CheckCircle2 size={18} style={{ color: 'var(--accent)' }} />}
                      </div>
                      <div style={{ fontWeight: 800, fontSize: 14, marginTop: 6 }}>
                        {isAr ? st.title_ar : st.title_en}
                      </div>
                      <div className="text-muted" style={{ fontSize: 12 }}>
                        {isAr ? st.desc_ar : st.desc_en}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="wizard-subbox">
                <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 8 }}>
                  {isAr ? 'بيانات ومنتجات البداية:' : 'Initial Products & Data:'}
                </div>
                <div className="grid-2" style={{ gap: 10 }}>
                  <button
                    id="wizard-data-clean"
                    className={`wizard-mini-choice ${dataMode === 'clean' ? 'selected' : ''}`}
                    onClick={() => setDataMode('clean')}
                  >
                    <strong>{isAr ? 'ابدأ من الصفر بدون أي منتجات (موصى به)' : 'Start from Zero — No Products (Recommended)'}</strong>
                    <span className="text-muted" style={{ fontSize: 11.5 }}>
                      {isAr
                        ? 'قائمة فارغة وأرصدة صفرية لتضيف منتجاتك وأسعارك وصورك بنفسك'
                        : 'Empty menu & zero balances so you add your own products & photos'}
                    </span>
                  </button>
                  <button
                    id="wizard-data-demo"
                    className={`wizard-mini-choice ${dataMode === 'demo' ? 'selected' : ''}`}
                    onClick={() => setDataMode('demo')}
                  >
                    <strong>{isAr ? 'تحميل منتجات وبيانات افتراضية جاهزة' : 'Load Default Sample Products & Data'}</strong>
                    <span className="text-muted" style={{ fontSize: 11.5 }}>
                      {isAr
                        ? '14 منتج جاهز بالصور والوصفات والمخزون وفواتير للتجربة السريعة'
                        : '14 sample dishes with photos, recipes, stock & sample reports'}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* STEP 3: RESTAURANT NAME & TAX/CURRENCY */}
          {step === 3 && (
            <div className="stack-md">
              <div>
                <h2 className="wizard-step-title">
                  {isAr ? 'بيانات المطعم والدولة' : 'Restaurant Identity & Tax Profile'}
                </h2>
                <p className="wizard-step-desc">
                  {isAr
                    ? 'ستظهر هذه البيانات أعلى الفواتير الضريبية والتقارير المحاسبية.'
                    : 'These details appear on printed thermal receipts, ZATCA QR codes, and financial reports.'}
                </p>
              </div>

              <div className="form-grid">
                <div className="form-group">
                  <label className="form-label">
                    {isAr ? 'اسم المطعم (بالعربية) *' : 'Restaurant Name (Arabic / Primary) *'}
                  </label>
                  <input
                    id="wizard-rest-name-ar"
                    className="input"
                    placeholder={isAr ? 'مثال: مطعم مذاق الأصالة' : 'e.g. Asala Taste Restaurant'}
                    value={restaurantNameAr}
                    onChange={(e) => setRestaurantNameAr(e.target.value)}
                    autoFocus
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">
                    {isAr ? 'اسم المطعم (بالإنجليزية — اختياري)' : 'Restaurant Name (English — Optional)'}
                  </label>
                  <input
                    id="wizard-rest-name-en"
                    className="input"
                    placeholder="e.g. Asala Taste Restaurant"
                    value={restaurantNameEn}
                    onChange={(e) => setRestaurantNameEn(e.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">{isAr ? 'رقم الجوال / الهاتف' : 'Phone Number'}</label>
                  <input
                    id="wizard-rest-phone"
                    className="input mono"
                    placeholder="+966 55 000 0000"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">{isAr ? 'الرقم الضريبي (اختياري)' : 'VAT Number (Optional)'}</label>
                  <input
                    id="wizard-rest-vat"
                    className="input mono"
                    disabled={!taxEnabled}
                    placeholder={taxEnabled ? '310000000000003' : isAr ? 'غير مطلوب (بدون ضريبة)' : 'Not required (Tax-Free)'}
                    value={taxEnabled ? vatNumber : ''}
                    onChange={(e) => setVatNumber(e.target.value)}
                  />
                </div>
              </div>

              <div className="wizard-subbox">
                <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 8 }}>
                  {isAr ? 'هل محلك خاضع للضريبة؟' : 'Does your shop charge VAT / Sales Tax?'}
                </div>
                <div className="grid-2" style={{ gap: 8 }}>
                  <button
                    id="wizard-tax-on"
                    type="button"
                    className={`wizard-mini-choice ${taxEnabled ? 'selected' : ''}`}
                    onClick={() => setTaxEnabled(true)}
                  >
                    <strong>{isAr ? 'نعم — المحل خاضع للضريبة' : 'Yes — Tax Enabled'}</strong>
                    <span className="text-muted" style={{ fontSize: 11.5 }}>
                      {isAr ? 'احتساب الضريبة تلقائياً على الفواتير والتقارير' : 'Calculate tax & show VAT breakdown on invoices'}
                    </span>
                  </button>
                  <button
                    id="wizard-tax-off"
                    type="button"
                    className={`wizard-mini-choice ${!taxEnabled ? 'selected' : ''}`}
                    onClick={() => setTaxEnabled(false)}
                  >
                    <strong>{isAr ? 'لا — بدون ضريبة (0%)' : 'No — Tax-Free Shop (0%)'}</strong>
                    <span className="text-muted" style={{ fontSize: 11.5 }}>
                      {isAr ? 'إصدار فواتير مبيعات بدون ضريبة أو رقم ضريبي' : 'Issue clean sales invoices with 0% tax'}
                    </span>
                  </button>
                </div>
              </div>

              <div className="stack-sm">
                <label className="form-label">
                  {taxEnabled
                    ? isAr ? 'العملة ونظام الضريبة:' : 'Currency & Tax Preset:'
                    : isAr ? 'اختر العملة:' : 'Select Currency:'}
                </label>
                <div className="grid-2" style={{ gap: 8 }}>
                  {PRESET_OPTIONS.map((p) => (
                    <button
                      key={p.key}
                      id={`wizard-preset-${p.key}`}
                      className={`wizard-mini-choice ${presetKey === p.key ? 'selected' : ''}`}
                      onClick={() => setPresetKey(p.key)}
                    >
                      <strong>{isAr ? p.label_ar : p.label_en}</strong>
                    </button>
                  ))}
                </div>
                {presetKey === 'custom' && (
                  <div className={taxEnabled ? 'grid-3' : 'grid-2'} style={{ marginTop: 6 }}>
                    <div className="form-group">
                      <label className="form-label">{isAr ? 'رمز العملة' : 'Currency Code'}</label>
                      <input className="input mono" value={customCurrencyCode} onChange={(e) => setCustomCurrencyCode(e.target.value)} />
                    </div>
                    <div className="form-group">
                      <label className="form-label">{isAr ? 'اختصار العملة' : 'Symbol'}</label>
                      <input className="input" value={customCurrencySym} onChange={(e) => setCustomCurrencySym(e.target.value)} />
                    </div>
                    {taxEnabled && (
                      <div className="form-group">
                        <label className="form-label">{isAr ? 'الضريبة (%)' : 'Tax (%)'}</label>
                        <input type="number" className="input mono" value={customTaxRate} onChange={(e) => setCustomTaxRate(e.target.value)} />
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* STEP 4: MASTER ADMIN & PIN / PASSWORD */}
          {step === 4 && (
            <div className="stack-md">
              <div className="row-gap">
                <span className="kpi-icon emerald" style={{ width: 42, height: 42 }}>
                  <ShieldCheck size={22} />
                </span>
                <div>
                  <h2 className="wizard-step-title">
                    {isAr ? 'حساب المدير الرئيسي والرقم السري' : 'Master Admin & Security PIN'}
                  </h2>
                  <p className="wizard-step-desc">
                    {isAr
                      ? 'المدير الرئيسي يمتلك صلاحية كاملة على المحاسبة والإعدادات وقفل الشاشة.'
                      : 'The Master Admin holds full access to accounting, settings, staff, and screen lock.'}
                  </p>
                </div>
              </div>

              <div className="form-grid">
                <div className="form-group">
                  <label className="form-label">{isAr ? 'اسم المدير الرئيسي *' : 'Master Admin Name *'}</label>
                  <input
                    id="wizard-admin-name"
                    className="input"
                    value={adminNameAr}
                    onChange={(e) => setAdminNameAr(e.target.value)}
                    autoFocus
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">{isAr ? 'الاسم بالإنجليزية (اختياري)' : 'English Name (Optional)'}</label>
                  <input
                    className="input"
                    value={adminNameEn}
                    onChange={(e) => setAdminNameEn(e.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">
                    <KeyRound size={13} style={{ marginInlineEnd: 4 }} />
                    {isAr ? 'الرقم السري (4 خانات فأكثر) *' : 'Master PIN / Passcode (4+ chars) *'}
                  </label>
                  <div style={{ position: 'relative' }}>
                    <input
                      id="wizard-admin-pin"
                      type={showPin ? 'text' : 'password'}
                      className="input mono"
                      placeholder="••••"
                      value={adminPin}
                      onChange={(e) => setAdminPin(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ position: 'absolute', top: 3, insetInlineEnd: 4 }}
                      onClick={() => setShowPin((v) => !v)}
                    >
                      {showPin ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                  </div>
                </div>
                <div className="form-group">
                  <label className="form-label">
                    {isAr ? 'تأكيد الرقم السري *' : 'Confirm Master PIN *'}
                  </label>
                  <input
                    id="wizard-admin-pin-confirm"
                    type={showPin ? 'text' : 'password'}
                    className="input mono"
                    placeholder="••••"
                    value={adminPinConfirm}
                    onChange={(e) => setAdminPinConfirm(e.target.value)}
                  />
                </div>
              </div>

              {adminPin.length >= 4 && adminPin === adminPinConfirm && (
                <div className="badge badge-emerald" style={{ padding: '8px 12px', alignSelf: 'flex-start' }}>
                  <Check size={14} />
                  {isAr ? 'الرقم السري متطابق وآمن' : 'Master PIN matched and ready'}
                </div>
              )}
            </div>
          )}

          {/* STEP 5: ADD ADDITIONAL USERS */}
          {step === 5 && (
            <div className="stack-md">
              <div className="row-gap">
                <span className="kpi-icon blue" style={{ width: 42, height: 42 }}>
                  <UserPlus size={22} />
                </span>
                <div>
                  <h2 className="wizard-step-title">
                    {isAr ? 'إضافة مستخدم آخر (اختياري)' : 'Add Additional Users (Optional)'}
                  </h2>
                  <p className="wizard-step-desc">
                    {isAr
                      ? 'أضف كاشير أو محاسب أو شيف برقم سري مستقل — أو اضغط التالي للتخطي والإضافة لاحقاً.'
                      : 'Add cashiers, accountants, or kitchen staff with their own PINs — or click Next to skip.'}
                  </p>
                </div>
              </div>

              <div className="wizard-subbox stack-sm">
                <div className="form-grid">
                  <div className="form-group">
                    <label className="form-label">{isAr ? 'اسم المستخدم' : 'Staff Name'}</label>
                    <input
                      id="wizard-extra-name"
                      className="input"
                      placeholder={isAr ? 'مثال: محمد الكاشير' : 'e.g. Mohamed Cashier'}
                      value={draftUser.name_ar}
                      onChange={(e) => setDraftUser({ ...draftUser, name_ar: e.target.value })}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">{isAr ? 'الدور / الصلاحية' : 'Role'}</label>
                    <select
                      id="wizard-extra-role"
                      className="select"
                      value={draftUser.role}
                      onChange={(e) => setDraftUser({ ...draftUser, role: e.target.value as any })}
                    >
                      <option value="cashier">{t.role_cashier}</option>
                      <option value="accountant">{t.role_accountant}</option>
                      <option value="chef">{t.role_chef}</option>
                      <option value="waiter">{t.role_waiter}</option>
                      <option value="admin">{t.role_admin}</option>
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label">{isAr ? 'الرقم السري (PIN)' : 'User PIN (4+ chars)'}</label>
                    <input
                      id="wizard-extra-pin"
                      className="input mono"
                      placeholder="5555"
                      value={draftUser.pin}
                      onChange={(e) => setDraftUser({ ...draftUser, pin: e.target.value })}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">{isAr ? 'الراتب الشهري (اختياري)' : 'Monthly Salary (Optional)'}</label>
                    <input
                      type="number"
                      className="input mono"
                      value={draftUser.monthly_salary}
                      onChange={(e) => setDraftUser({ ...draftUser, monthly_salary: e.target.value })}
                    />
                  </div>
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button id="wizard-add-user-btn" type="button" className="btn btn-primary btn-sm" onClick={handleAddExtraUser}>
                    <Plus size={14} />
                    {isAr ? 'إضافة المستخدم للقائمة' : 'Add User to List'}
                  </button>
                </div>
              </div>

              {extraUsers.length > 0 && (
                <div className="stack-sm">
                  <div style={{ fontWeight: 700, fontSize: 13 }}>
                    {isAr ? `المستخدمون المضافون (${extraUsers.length}):` : `Added Users (${extraUsers.length}):`}
                  </div>
                  {extraUsers.map((u, idx) => (
                    <div key={idx} className="cart-row">
                      <div className="row-gap">
                        <UserPlus size={15} style={{ color: 'var(--accent)' }} />
                        <strong>{u.name_ar}</strong>
                        <span className="badge badge-blue">{t[`role_${u.role}` as keyof typeof t] || u.role}</span>
                        <span className="badge badge-neutral mono">PIN: {u.pin}</span>
                      </div>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => setExtraUsers((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* STEP 6: ALL SET / SUMMARY */}
          {step === 6 && (
            <div className="stack-md">
              <div style={{ textAlign: 'center' }}>
                <div className="wizard-hero-icon emerald" style={{ margin: '0 auto 12px' }}>
                  <Rocket size={30} />
                </div>
                <h2 className="wizard-step-title">
                  {isAr ? 'نظامك جاهز للانطلاق!' : 'Your System Is Ready!'}
                </h2>
                <p className="wizard-step-desc">
                  {isAr
                    ? 'راجع ملخص الإعدادات أدناه ثم اضغط "إنهاء الإعداد وفتح النظام".'
                    : 'Review your configuration summary below and launch Mahmoud restaurant.'}
                </p>
              </div>

              <div className="wizard-summary-grid">
                <div className="wizard-summary-item">
                  <span className="text-muted">{isAr ? 'نوع النظام' : 'System Type'}</span>
                  <strong>{isAr ? selectedTypeObj.title_ar : selectedTypeObj.title_en}</strong>
                </div>
                <div className="wizard-summary-item">
                  <span className="text-muted">{isAr ? 'اسم المطعم' : 'Restaurant Name'}</span>
                  <strong>{restaurantNameAr}</strong>
                </div>
                <div className="wizard-summary-item">
                  <span className="text-muted">{isAr ? 'العملة والضريبة' : 'Currency & Tax'}</span>
                  <strong>
                    {!taxEnabled
                      ? `${presetKey === 'custom' ? customCurrencyCode : selectedPresetObj.code} • ${isAr ? 'بدون ضريبة (0%)' : 'Tax-Free (0%)'}`
                      : presetKey === 'custom'
                        ? `${customCurrencyCode} • ${customTaxRate}%`
                        : isAr
                          ? selectedPresetObj.label_ar
                          : selectedPresetObj.label_en}
                  </strong>
                </div>
                <div className="wizard-summary-item">
                  <span className="text-muted">{isAr ? 'المستخدم الرئيسي' : 'Master Admin'}</span>
                  <strong>{adminNameAr} ({isAr ? 'محمي برقم سري ✓' : 'PIN Protected ✓'})</strong>
                </div>
                <div className="wizard-summary-item">
                  <span className="text-muted">{isAr ? 'المستخدمون الإضافيون' : 'Additional Users'}</span>
                  <strong>
                    {extraUsers.length > 0
                      ? extraUsers.map((u) => u.name_ar).join('، ')
                      : isAr
                        ? 'لا يوجد (يمكن الإضافة لاحقاً)'
                        : 'None (can add later)'}
                  </strong>
                </div>
                <div className="wizard-summary-item">
                  <span className="text-muted">{isAr ? 'وضع البيانات' : 'Initial Data'}</span>
                  <strong>
                    {dataMode === 'demo'
                      ? isAr
                        ? 'بيانات تجريبية جاهزة'
                        : 'Sample Demo Data'
                      : isAr
                        ? 'بدء نظيف للعمل الفعلي'
                        : 'Clean Production Start'}
                  </strong>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer Controls */}
        <div className="wizard-footer">
          {step > 1 ? (
            <button id="wizard-back-btn" className="btn" onClick={() => { setError(''); setStep((s) => s - 1); }}>
              <BackIcon size={15} />
              {isAr ? 'السابق' : 'Back'}
            </button>
          ) : (
            <div />
          )}

          {step < totalSteps ? (
            <button id="wizard-next-btn" className="btn btn-primary btn-lg" onClick={handleNext}>
              {step === 1
                ? isAr ? 'ابدأ الإعداد' : 'Start Setup'
                : step === 5 && extraUsers.length === 0
                  ? isAr ? 'تخطي والمتابعة' : 'Skip & Continue'
                  : isAr ? 'التالي' : 'Continue'}
              <NextIcon size={16} />
            </button>
          ) : (
            <button
              id="wizard-finish-btn"
              className="btn btn-emerald btn-lg"
              disabled={submitting}
              onClick={handleFinish}
            >
              <CheckCircle2 size={17} />
              {submitting
                ? isAr ? 'جاري حفظ الإعدادات...' : 'Finalizing...'
                : isAr ? 'إنهاء الإعداد وفتح النظام' : 'Finish & Launch System'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
