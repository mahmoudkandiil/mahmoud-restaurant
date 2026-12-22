import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SqliteStore } from './db.js';
import { initSchema } from './schema.js';
import { seedDatabaseIfEmpty } from './seed.js';
import { createApp, runDailyBackupIfDue } from './app.js';
import { runCloudBackupSync } from './v40-routes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export async function startServer(options?: {
  port?: number;
  host?: string;
  dbPath?: string;
  staticDistDir?: string;
}) {
  const preferredPort = options?.port ?? Number(process.env.PORT || 3456);
  const host = options?.host ?? (process.env.HOST || '0.0.0.0');
  const dbPath =
    options?.dbPath ??
    process.env.MIZAN_DB_PATH ??
    path.resolve(__dirname, '../data/mahmoud-restaurant.db');
  const staticDistDir =
    options?.staticDistDir ??
    (process.env.MIZAN_STATIC_DIR || path.resolve(__dirname, '../dist'));

  const store = new SqliteStore(dbPath);
  await store.init();
  initSchema(store);
  seedDatabaseIfEmpty(store);

  // Flush debounced writes cleanly on exit
  const flushSafely = () => {
    try {
      store.flushNow();
    } catch {
      // ignore
    }
  };
  process.once('beforeExit', flushSafely);
  process.once('SIGINT', () => {
    flushSafely();
    process.exit(0);
  });
  process.once('SIGTERM', () => {
    flushSafely();
    process.exit(0);
  });

  // Run daily automatic backup & optional cloud folder sync on startup and once per hour
  const checkDailyBackup = () => {
    try {
      const res = runDailyBackupIfDue(store);
      if (res.ran) {
        console.log(`[Mahmoud restaurant Backup] Daily backup saved: ${res.filePath}`);
        const cloudSettings = store.get<{ cloud_sync_enabled?: number; cloud_sync_path?: string }>(
          'SELECT cloud_sync_enabled, cloud_sync_path FROM settings WHERE id = 1',
        );
        if (Number(cloudSettings?.cloud_sync_enabled || 0) === 1 && cloudSettings?.cloud_sync_path) {
          const cloudRes = runCloudBackupSync(store);
          if (cloudRes.synced) {
            console.log(`[Mahmoud restaurant Cloud Sync] Synced to: ${cloudRes.filePath}`);
          }
        }
      }
    } catch (err) {
      console.warn('[Mahmoud restaurant Backup] Daily backup failed:', (err as Error).message);
    }
  };
  checkDailyBackup();
  const backupTimer = setInterval(checkDailyBackup, 60 * 60 * 1000);
  if (typeof backupTimer.unref === 'function') backupTimer.unref();

  const app = createApp(store, staticDistDir);

  const listenOn = (port: number) =>
    new Promise<{ server: ReturnType<typeof app.listen>; port: number; store: SqliteStore }>((resolve, reject) => {
      const server = app.listen(port, host, () => {
        const addr = server.address();
        const boundPort = typeof addr === 'object' && addr ? addr.port : port;
        app.locals.serverPort = boundPort;
        app.locals.serverHost = host;
        console.log(`[Mahmoud restaurant Server] Running on http://${host}:${boundPort} (DB: ${dbPath})`);
        resolve({ server, port: boundPort, store });
      });
      server.once('error', (err: NodeJS.ErrnoException) => {
        reject(err);
      });
    });

  try {
    return await listenOn(preferredPort);
  } catch (err: any) {
    if (err?.code === 'EADDRINUSE' && preferredPort !== 0) {
      console.warn(`[Mahmoud restaurant Server] Port ${preferredPort} in use, binding to an available port...`);
      return await listenOn(0);
    }
    throw err;
  }
}

// Run directly when executed as main module
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  startServer().catch((err) => {
    console.error('[Mahmoud restaurant Server] Fatal startup error:', err);
    process.exit(1);
  });
}
