import { useState } from 'react';
import { Delete, Globe, Lock, ShieldCheck } from 'lucide-react';
import { api } from '../api';
import { DICT, pickName, type Lang } from '../i18n';

interface PinLockProps {
  lang: Lang;
  onChangeLang: (l: Lang) => void;
  settings: any;
  users: any[];
  onUnlocked: (user: any) => void;
}

export function PinLockView({ lang, onChangeLang, settings, users, onUnlocked }: PinLockProps) {
  const t = DICT[lang];
  const isAr = lang === 'ar';

  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [verifying, setVerifying] = useState(false);

  const submitPin = async (code: string) => {
    if (!code.trim()) return;
    setVerifying(true);
    setError('');
    try {
      const user = await api('/api/users/verify-pin', {
        method: 'POST',
        body: JSON.stringify({ pin: code.trim() }),
      });
      setPin('');
      onUnlocked(user);
    } catch {
      setError(isAr ? 'الرقم السري غير صحيح — حاول مرة أخرى' : 'Incorrect PIN — please try again');
      setPin('');
    } finally {
      setVerifying(false);
    }
  };

  const pressDigit = (d: string) => {
    setError('');
    setPin((prev) => (prev.length < 12 ? prev + d : prev));
  };

  return (
    <div className="wizard-screen" id="pin-lock-screen">
      <div className="pin-lock-card">
        <div className="row-between" style={{ marginBottom: 14 }}>
          <div className="row-gap">
            <img
              src="./logo.png"
              alt={t.brandName}
              className="brand-logo-img"
              style={{ width: 38, height: 38 }}
            />
            <div>
              <div style={{ fontWeight: 800, fontSize: 13.5 }}>
                {isAr ? settings?.restaurant_name_ar : settings?.restaurant_name_en}
              </div>
              <div className="text-muted" style={{ fontSize: 11 }}>{t.brandName}</div>
            </div>
          </div>
          <button className="btn btn-sm" onClick={() => onChangeLang(isAr ? 'en' : 'ar')}>
            <Globe size={13} />
            {isAr ? 'English' : 'العربية'}
          </button>
        </div>

        <div style={{ textAlign: 'center', marginBottom: 14 }}>
          <div style={{ position: 'relative', width: 68, height: 68, margin: '0 auto 10px' }}>
            <img
              src="./logo.png"
              alt={t.brandName}
              style={{ width: 68, height: 68, borderRadius: 16, boxShadow: '0 8px 20px rgba(28, 25, 23, 0.22)' }}
            />
            <span
              style={{
                position: 'absolute',
                bottom: -4,
                insetInlineEnd: -4,
                width: 24,
                height: 24,
                borderRadius: '50%',
                background: 'var(--accent)',
                color: '#fff',
                display: 'grid',
                placeItems: 'center',
                border: '2px solid #fff',
              }}
            >
              <Lock size={12} />
            </span>
          </div>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>
            {isAr ? 'أدخل الرقم السري للدخول' : 'Enter Your Passcode'}
          </h2>
          <p className="text-muted" style={{ margin: '4px 0 0', fontSize: 12.5 }}>
            {isAr
              ? 'أدخل الرقم السري الخاص بك لتسجيل الدخول بصلاحياتك'
              : 'Enter your personal PIN to unlock with your assigned role'}
          </p>
        </div>

        {error && <div className="wizard-error" role="alert">{error}</div>}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitPin(pin);
          }}
          className="stack-sm"
        >
          <input
            id="pin-lock-input"
            type="password"
            className="input mono"
            style={{ textAlign: 'center', fontSize: 22, letterSpacing: '0.35em', padding: '10px' }}
            placeholder="••••"
            value={pin}
            onChange={(e) => {
              setError('');
              setPin(e.target.value);
            }}
            autoFocus
          />

          <div className="pin-keypad">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
              <button
                key={d}
                type="button"
                className="pin-key"
                onClick={() => pressDigit(d)}
              >
                {d}
              </button>
            ))}
            <button
              type="button"
              className="pin-key muted"
              onClick={() => setPin('')}
            >
              C
            </button>
            <button type="button" className="pin-key" onClick={() => pressDigit('0')}>
              0
            </button>
            <button
              type="button"
              className="pin-key muted"
              onClick={() => setPin((p) => p.slice(0, -1))}
            >
              <Delete size={17} />
            </button>
          </div>

          <button
            id="pin-unlock-btn"
            type="submit"
            className="btn btn-primary btn-lg"
            style={{ width: '100%', marginTop: 4 }}
            disabled={verifying || pin.length < 4}
          >
            <ShieldCheck size={17} />
            {verifying
              ? isAr ? 'جاري التحقق...' : 'Verifying...'
              : isAr ? 'فتح النظام' : 'Unlock'}
          </button>
        </form>

        {users.length > 0 && (
          <div style={{ marginTop: 16, paddingTop: 12, borderTop: '1px solid var(--border-color)' }}>
            <div className="text-muted" style={{ fontSize: 11.5, marginBottom: 6, textAlign: 'center' }}>
              {isAr ? 'المستخدمون المسجلون بالنظام:' : 'Registered Users:'}
            </div>
            <div className="row-gap" style={{ justifyContent: 'center' }}>
              {users.filter((u) => u.is_active).map((u) => (
                <span key={u.id} className="badge badge-neutral">
                  {pickName(u, lang)} ({t[`role_${u.role}` as keyof typeof t] || u.role})
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
