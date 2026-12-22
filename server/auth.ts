import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import type { SqliteStore } from './db.js';

export interface AuthUser {
  id: number;
  name_ar: string;
  name_en: string;
  role: 'admin' | 'accountant' | 'cashier' | 'kitchen';
  phone: string;
  monthly_salary: number;
  is_active: number;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      authUser?: AuthUser;
      sessionToken?: string;
    }
  }
}

/**
 * Hash a user PIN using Node's built-in scrypt with a per-PIN random 16-byte salt.
 * Output format: `scrypt:<saltHex>:<derivedKeyHex>`
 */
export function hashPin(pin: string): string {
  const clean = String(pin || '').trim();
  const salt = crypto.randomBytes(16).toString('hex');
  const key = crypto.scryptSync(clean, salt, 32).toString('hex');
  return `scrypt:${salt}:${key}`;
}

/**
 * Verify a candidate PIN against either a `scrypt:<salt>:<hash>` string or legacy plaintext PIN.
 */
export function verifyPinHash(candidatePin: string, storedHashOrPlain: string): boolean {
  const clean = String(candidatePin || '').trim();
  const stored = String(storedHashOrPlain || '');
  if (!clean || !stored) return false;
  if (stored.startsWith('scrypt:')) {
    const parts = stored.split(':');
    if (parts.length !== 3) return false;
    const [, salt, expectedHex] = parts;
    const derived = crypto.scryptSync(clean, salt, 32);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }
  // Legacy fallback (for databases upgraded before migration)
  const a = Buffer.from(clean);
  const b = Buffer.from(stored);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Migrate any unhashed plaintext PINs in `users` into `pin_hash` and redact plaintext `pin` column.
 */
export function migratePlaintextPins(store: SqliteStore): void {
  const rows = store.all<{ id: number; pin: string; pin_hash: string }>(
    'SELECT id, pin, pin_hash FROM users',
  );
  for (const r of rows) {
    const hasHash = Boolean(r.pin_hash && r.pin_hash.startsWith('scrypt:'));
    if (!hasHash && r.pin && r.pin !== '***') {
      const hashed = hashPin(r.pin);
      store.run("UPDATE users SET pin_hash = ?, pin = '***' WHERE id = ?", [hashed, r.id]);
    } else if (hasHash && r.pin && r.pin !== '***') {
      store.run("UPDATE users SET pin = '***' WHERE id = ?", [r.id]);
    }
  }
}

/** Strip sensitive fields (`pin`, `pin_hash`) from a user row before sending to clients. */
export function sanitizeUser<T extends Record<string, any>>(user: T | undefined): Omit<T, 'pin' | 'pin_hash'> | undefined {
  if (!user) return undefined;
  const copy = { ...user };
  delete copy.pin;
  delete copy.pin_hash;
  return copy;
}

/** Find an active user matching a given PIN (checks scrypt `pin_hash` and legacy fallback). */
export function findUserByPin(store: SqliteStore, pin: string, requiredRole?: string): AuthUser | null {
  const clean = String(pin || '').trim();
  if (!clean) return null;
  const sql = requiredRole
    ? 'SELECT id, name_ar, name_en, role, pin, pin_hash, phone, monthly_salary, is_active FROM users WHERE is_active = 1 AND role = ?'
    : 'SELECT id, name_ar, name_en, role, pin, pin_hash, phone, monthly_salary, is_active FROM users WHERE is_active = 1';
  const rows = store.all<Record<string, any>>(sql, requiredRole ? [requiredRole] : undefined);
  for (const r of rows) {
    const stored = String(r.pin_hash || r.pin || '');
    if (verifyPinHash(clean, stored)) {
      return {
        id: Number(r.id),
        name_ar: String(r.name_ar),
        name_en: String(r.name_en),
        role: r.role,
        phone: String(r.phone || ''),
        monthly_salary: Number(r.monthly_salary || 0),
        is_active: Number(r.is_active || 1),
      };
    }
  }
  return null;
}

/** Create a persistent session token valid for 30 days. */
export function createSession(store: SqliteStore, user: AuthUser): { token: string; expires_at: string } {
  const token = crypto.randomBytes(32).toString('hex');
  const now = new Date();
  const expires = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();
  store.run(
    `INSERT INTO auth_sessions (token, user_id, role, created_at, expires_at) VALUES (?, ?, ?, ?, ?)`,
    [token, user.id, user.role, now.toISOString(), expires],
  );
  return { token, expires_at: expires };
}

export function deleteSession(store: SqliteStore, token: string): void {
  if (!token) return;
  store.run('DELETE FROM auth_sessions WHERE token = ?', [token]);
}

export function extractTokenFromRequest(req: Request): string {
  const auth = String(req.headers.authorization || '');
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  const headerToken = String(req.headers['x-session-token'] || '').trim();
  if (headerToken) return headerToken;
  const queryToken = typeof req.query.token === 'string' ? req.query.token.trim() : '';
  return queryToken;
}

export function resolveSessionUser(store: SqliteStore, token: string): AuthUser | null {
  if (!token) return null;
  const row = store.get<Record<string, any>>(
    `SELECT s.token, s.expires_at, u.id, u.name_ar, u.name_en, u.role, u.phone, u.monthly_salary, u.is_active
     FROM auth_sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token = ? AND u.is_active = 1`,
    [token],
  );
  if (!row) return null;
  if (row.expires_at && new Date(String(row.expires_at)).getTime() < Date.now()) {
    store.run('DELETE FROM auth_sessions WHERE token = ?', [token]);
    return null;
  }
  return {
    id: Number(row.id),
    name_ar: String(row.name_ar),
    name_en: String(row.name_en),
    role: row.role,
    phone: String(row.phone || ''),
    monthly_salary: Number(row.monthly_salary || 0),
    is_active: Number(row.is_active || 1),
  };
}

export function isLoopbackRequest(req: Request): boolean {
  const ip = String(req.ip || req.socket?.remoteAddress || '');
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

/**
 * Simple in-memory sliding-window rate limiter (no external dependency).
 */
export function createRateLimiter(options: { windowMs: number; maxRequests: number; message?: string }) {
  const hits = new Map<string, number[]>();
  return (req: Request, res: Response, next: NextFunction): void => {
    const key = String(req.ip || req.socket?.remoteAddress || 'unknown');
    const now = Date.now();
    const cutoff = now - options.windowMs;
    const prev = (hits.get(key) || []).filter((ts) => ts > cutoff);
    if (prev.length >= options.maxRequests) {
      res.status(429).json({
        error: options.message || 'تم تجاوز الحد المسموح من الطلبات. حاول مجدداً بعد قليل.',
      });
      return;
    }
    prev.push(now);
    hits.set(key, prev);
    if (hits.size > 5000) {
      // Prune stale keys periodically
      for (const [k, arr] of hits.entries()) {
        if (!arr.some((ts) => ts > cutoff)) hits.delete(k);
      }
    }
    next();
  };
}

/**
 * Routes that are always publicly accessible without a session token.
 */
function isPublicApiRoute(method: string, path: string): boolean {
  if (path === '/api/health') return true;
  if (path === '/api/network-info') return true;
  if (path.startsWith('/api/public/')) return true;
  if (path.startsWith('/api/auth/')) return true;
  if (path === '/api/users/verify-pin' && method === 'POST') return true;
  if (path.startsWith('/api/setup/')) return true;
  if (path === '/api/settings' && method === 'GET') return true;
  return false;
}

/**
 * Admin/Accountant route guards (RBAC) enforced on the server.
 * Cashiers and Kitchen staff are blocked from sensitive financial, HR, and configuration mutations.
 */
const ADMIN_ONLY_PATTERNS: Array<{ methods: string[]; prefix: string }> = [
  { methods: ['POST', 'PATCH', 'DELETE'], prefix: '/api/users' },
  { methods: ['PUT', 'PATCH'], prefix: '/api/settings' },
  { methods: ['POST'], prefix: '/api/backup' },
  { methods: ['GET'], prefix: '/api/backup/export' },
  { methods: ['POST'], prefix: '/api/storage/' },
  { methods: ['POST', 'PATCH', 'DELETE'], prefix: '/api/kitchen-printers' },
  { methods: ['POST', 'PATCH', 'DELETE'], prefix: '/api/branches' },
  { methods: ['POST'], prefix: '/api/zatca/generate-keys' },
];

const ADMIN_OR_ACCOUNTANT_PATTERNS: Array<{ methods: string[]; prefix: string }> = [
  { methods: ['POST'], prefix: '/api/hr/payroll-run' },
  { methods: ['POST'], prefix: '/api/hr/adjustments' },
  { methods: ['POST'], prefix: '/api/treasury/transfers' },
  { methods: ['POST'], prefix: '/api/delivery-settlements' },
  { methods: ['POST'], prefix: '/api/journal-entries' },
  { methods: ['POST'], prefix: '/api/accounts' },
  { methods: ['POST', 'DELETE'], prefix: '/api/expenses' },
  { methods: ['POST'], prefix: '/api/purchases' },
  { methods: ['POST'], prefix: '/api/inventory/smart-po' },
  { methods: ['POST'], prefix: '/api/branch-transfers' },
];

function checkRolePermission(role: string, method: string, path: string): boolean {
  if (role === 'admin') return true;
  for (const rule of ADMIN_ONLY_PATTERNS) {
    if (rule.methods.includes(method) && path.startsWith(rule.prefix)) {
      return false;
    }
  }
  for (const rule of ADMIN_OR_ACCOUNTANT_PATTERNS) {
    if (rule.methods.includes(method) && path.startsWith(rule.prefix)) {
      return role === 'accountant';
    }
  }
  return true;
}

/**
 * Express middleware that attaches `req.authUser` if a valid Bearer/header token is present,
 * enforces authentication on all non-public `/api/*` routes, and enforces server-side RBAC.
 */
export function createAuthMiddleware(store: SqliteStore, options?: { enforceAuth?: boolean }) {
  const enforceAuth = options?.enforceAuth !== false;

  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.path.startsWith('/api/')) {
      next();
      return;
    }

    const token = extractTokenFromRequest(req);
    if (token) {
      const user = resolveSessionUser(store, token);
      if (user) {
        req.authUser = user;
        req.sessionToken = token;
      }
    }

    if (isPublicApiRoute(req.method, req.path)) {
      next();
      return;
    }

    if (!enforceAuth) {
      next();
      return;
    }

    if (!req.authUser) {
      res.status(401).json({
        error: 'غير مصرح — يرجى تسجيل الدخول برقم PIN للمتابعة',
        code: 'AUTH_REQUIRED',
      });
      return;
    }

    if (!checkRolePermission(req.authUser.role, req.method, req.path)) {
      res.status(403).json({
        error: 'ليس لديك صلاحية تنفيذ هذا الإجراء',
        code: 'FORBIDDEN',
      });
      return;
    }

    next();
  };
}
