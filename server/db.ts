import fs from 'node:fs';
import path from 'node:path';
import initSqlJs, { type Database, type SqlValue } from 'sql.js';

export type BindParams = SqlValue[] | Record<string, SqlValue>;

export class SqliteStore {
  private db!: Database;
  private dbPath: string | null;
  private inTransaction = false;
  private dirty = false;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private debounceMs: number;

  constructor(dbPath: string | null, options?: { debounceMs?: number }) {
    this.dbPath = dbPath;
    this.debounceMs = options?.debounceMs ?? 150;
  }

  async init(): Promise<void> {
    const SQL = await initSqlJs();
    if (this.dbPath && fs.existsSync(this.dbPath)) {
      const fileBuffer = fs.readFileSync(this.dbPath);
      this.db = new SQL.Database(fileBuffer);
    } else {
      this.db = new SQL.Database();
    }
    this.db.run('PRAGMA foreign_keys = ON;');
  }

  /** Immediately write database to disk atomically (used on commits, backups, and shutdown). */
  flushNow(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (!this.dbPath || this.inTransaction || !this.dirty) return;
    const dir = path.dirname(this.dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const data = this.db.export();
    const tmpPath = `${this.dbPath}.tmp`;
    fs.writeFileSync(tmpPath, Buffer.from(data));
    fs.renameSync(tmpPath, this.dbPath);
    this.dirty = false;
  }

  /** Schedule an atomic disk write, coalescing rapid successive writes for high POS throughput. */
  persist(immediate = false): void {
    if (!this.dbPath) return;
    this.dirty = true;
    if (this.inTransaction) return;
    if (immediate || this.debounceMs <= 0) {
      this.flushNow();
      return;
    }
    if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        this.flushNow();
      }, this.debounceMs);
      if (typeof (this.flushTimer as any).unref === 'function') {
        (this.flushTimer as any).unref();
      }
    }
  }

  exec(sql: string): void {
    this.db.exec(sql);
    this.persist();
  }

  all<T = Record<string, unknown>>(sql: string, params?: BindParams): T[] {
    const stmt = this.db.prepare(sql);
    try {
      if (params) stmt.bind(params);
      const rows: T[] = [];
      while (stmt.step()) {
        rows.push(stmt.getAsObject() as T);
      }
      return rows;
    } finally {
      stmt.free();
    }
  }

  get<T = Record<string, unknown>>(sql: string, params?: BindParams): T | undefined {
    const rows = this.all<T>(sql, params);
    return rows[0];
  }

  run(sql: string, params?: BindParams): { lastInsertRowid: number; changes: number } {
    const stmt = this.db.prepare(sql);
    try {
      if (params) stmt.bind(params);
      stmt.step();
    } finally {
      stmt.free();
    }
    const idRow = this.get<{ id: number }>('SELECT last_insert_rowid() as id');
    const changes = this.db.getRowsModified();
    this.persist();
    return {
      lastInsertRowid: Number(idRow?.id ?? 0),
      changes,
    };
  }

  transaction<T>(fn: () => T): T {
    if (this.inTransaction) {
      return fn();
    }
    this.inTransaction = true;
    this.db.run('BEGIN TRANSACTION;');
    try {
      const result = fn();
      this.db.run('COMMIT;');
      this.inTransaction = false;
      this.persist(true);
      return result;
    } catch (err) {
      try {
        this.db.run('ROLLBACK;');
      } catch {
        // Ignore rollback errors if transaction already ended
      }
      this.inTransaction = false;
      throw err;
    }
  }

  exportBuffer(): Buffer {
    return Buffer.from(this.db.export());
  }

  async restoreBuffer(buffer: Buffer): Promise<void> {
    const SQL = await initSqlJs();
    const nextDb = new SQL.Database(buffer);
    // Validate it is a genuine Mizan database
    const check = nextDb.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='accounts'");
    if (!check.length || !check[0].values.length) {
      nextDb.close();
      throw new Error('Invalid backup file: missing accounts table');
    }
    this.db.close();
    this.db = nextDb;
    this.db.run('PRAGMA foreign_keys = ON;');
    this.persist(true);
  }

  getDbPath(): string | null {
    return this.dbPath;
  }

  moveDatabaseTo(newDbPath: string): string {
    this.flushNow();
    const resolved = path.resolve(newDbPath);
    const dir = path.dirname(resolved);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const data = this.db.export();
    const tmpPath = `${resolved}.tmp`;
    fs.writeFileSync(tmpPath, Buffer.from(data));
    fs.renameSync(tmpPath, resolved);
    this.dbPath = resolved;
    this.dirty = false;
    return resolved;
  }

  close(): void {
    this.flushNow();
    this.db.close();
  }
}
