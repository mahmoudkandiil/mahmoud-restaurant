const SERVER_URL_KEY = 'laser_restraint_server_url';
const AUTH_TOKEN_KEY = 'mahmoud_auth_token';

export function getAuthToken(): string {
  try {
    return sessionStorage.getItem(AUTH_TOKEN_KEY) || localStorage.getItem(AUTH_TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setAuthToken(token: string): void {
  const clean = String(token || '').trim();
  try {
    if (!clean) {
      sessionStorage.removeItem(AUTH_TOKEN_KEY);
      localStorage.removeItem(AUTH_TOKEN_KEY);
    } else {
      sessionStorage.setItem(AUTH_TOKEN_KEY, clean);
      localStorage.setItem(AUTH_TOKEN_KEY, clean);
    }
  } catch {
    // ignore storage errors
  }
}

export function clearAuthToken(): void {
  setAuthToken('');
}

export function getServerBaseUrl(): string {
  try {
    const raw = localStorage.getItem(SERVER_URL_KEY) || '';
    return raw.trim().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function setServerBaseUrl(url: string): void {
  const cleaned = url.trim().replace(/\/+$/, '');
  if (!cleaned) {
    localStorage.removeItem(SERVER_URL_KEY);
  } else {
    localStorage.setItem(SERVER_URL_KEY, cleaned);
  }
}

export function resolveApiUrl(path: string): string {
  const base = getServerBaseUrl();
  if (!base) return path;
  if (path.startsWith('http://') || path.startsWith('https://')) return path;
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

export function resolveAuthDownloadUrl(path: string): string {
  const url = resolveApiUrl(path);
  const token = getAuthToken();
  if (!token) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}token=${encodeURIComponent(token)}`;
}

export async function testServerConnection(url: string): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
  const cleaned = url.trim().replace(/\/+$/, '');
  const t0 = performance.now();
  try {
    const res = await fetch(`${cleaned}/api/health`, { method: 'GET' });
    if (!res.ok) return { ok: false, latencyMs: 0, error: `HTTP ${res.status}` };
    const data = await res.json();
    return { ok: Boolean(data?.ok), latencyMs: Math.round(performance.now() - t0) };
  } catch (err: any) {
    return { ok: false, latencyMs: 0, error: err?.message || 'Connection failed' };
  }
}

export async function api<T = any>(url: string, options?: RequestInit): Promise<T> {
  const target = resolveApiUrl(url);
  const token = getAuthToken();
  const baseHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) {
    baseHeaders.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(target, {
    ...options,
    headers: { ...baseHeaders, ...(options?.headers as Record<string, string> | undefined) },
  });
  if (!res.ok) {
    let errMsg = `HTTP ${res.status}`;
    let errCode = '';
    try {
      const data = await res.json();
      if (data?.error) errMsg = data.error;
      if (data?.code) errCode = data.code;
    } catch {
      // ignore
    }
    if (res.status === 401 && errCode === 'AUTH_REQUIRED' && typeof window !== 'undefined') {
      clearAuthToken();
      window.dispatchEvent(new CustomEvent('mahmoud-auth-expired'));
    }
    throw new Error(errMsg);
  }
  return res.json();
}

export function fmtMoney(val: number | string | null | undefined, symbol = ''): string {
  const n = Number(val ?? 0);
  const absFormatted = Math.abs(n).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const signed = n < 0 ? `\u200E-${absFormatted}` : `\u200E${absFormatted}`;
  return symbol ? `${signed} ${symbol}` : signed;
}

export function fmtPct(val: number | string | null | undefined): string {
  const n = Number(val ?? 0);
  const abs = Math.abs(n);
  return n < 0 ? `\u200E-${abs}%` : `\u200E${abs}%`;
}

export function exportRowsToCsv(filename: string, headers: string[], rows: Array<Array<string | number>>) {
  const escapeCell = (c: string | number) => {
    const str = String(c ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csv = '\uFEFF' + [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Reads an image File from disk and resizes it to a compact JPEG Data URL (max 480x360)
 * so product photos store cleanly inside local SQLite and persist in .db backups.
 */
export function compressImageFile(file: File, maxW = 480, maxH = 360): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file'));
      img.onload = () => {
        const ratio = Math.min(maxW / img.width, maxH / img.height, 1);
        const w = Math.max(1, Math.round(img.width * ratio));
        const h = Math.max(1, Math.round(img.height * ratio));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result || ''));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Synthesizes a pleasant, zero-dependency hospitality bell chime via Web Audio API.
 */
export function playChime(kind: 'new_order' | 'ready' | 'checkout' = 'checkout'): void {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const freqs =
      kind === 'new_order'
        ? [587.33, 880] // D5 -> A5 double kitchen bell
        : kind === 'ready'
          ? [659.25, 783.99, 1046.5] // E5 -> G5 -> C6 ready chime
          : [523.25, 659.25]; // C5 -> E5 soft POS confirmation

    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now + idx * 0.11);
      gain.gain.setValueAtTime(0.001, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.14, now + idx * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.11 + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.3);
    });
    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 900);
  } catch {
    // Ignore audio autoplay restrictions
  }
}

export const ROLE_PAGE_ACCESS: Record<string, string[]> = {
  admin: [
    'dashboard',
    'pos',
    'kds',
    'catalog',
    'tables',
    'customers',
    'reports',
    'accounting',
    'inventory',
    'purchases',
    'shifts',
    'operations',
    'branches',
    'settings',
  ],
  accountant: [
    'dashboard',
    'pos',
    'kds',
    'catalog',
    'tables',
    'customers',
    'operations',
    'branches',
    'reports',
    'accounting',
    'inventory',
    'purchases',
    'shifts',
  ],
  cashier: ['pos', 'tables', 'kds', 'customers', 'shifts'],
  chef: ['kds', 'inventory', 'catalog'],
  waiter: ['pos', 'tables', 'kds'],
};

export function canAccessPage(role: string | undefined, pageId: string): boolean {
  if (!role || role === 'admin') return true;
  const allowed = ROLE_PAGE_ACCESS[role];
  return allowed ? allowed.includes(pageId) : true;
}

export function getDefaultPageForRole(role: string | undefined): string {
  if (role === 'chef') return 'kds';
  if (role === 'cashier' || role === 'waiter') return 'pos';
  return 'dashboard';
}
