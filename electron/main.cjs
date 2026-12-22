const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

let mainWindow = null;
let serverHandle = null;

function getConfigPath() {
  return path.join(app.getPath('userData'), 'mahmoud-config.json');
}

function readDesktopConfig() {
  try {
    const p = getConfigPath();
    if (fs.existsSync(p)) {
      return JSON.parse(fs.readFileSync(p, 'utf8'));
    }
  } catch {
    // ignore corrupt config
  }
  return {};
}

function writeDesktopConfig(patch) {
  const userDataDir = app.getPath('userData');
  fs.mkdirSync(userDataDir, { recursive: true });
  const next = { ...readDesktopConfig(), ...patch };
  fs.writeFileSync(getConfigPath(), JSON.stringify(next, null, 2), 'utf8');
  return next;
}

async function startEmbeddedServer() {
  const userDataDir = app.getPath('userData');
  const defaultDbPath = path.join(userDataDir, 'mahmoud-restaurant.db');
  const cfg = readDesktopConfig();
  let dbPath = cfg.dbPath && typeof cfg.dbPath === 'string' ? cfg.dbPath : defaultDbPath;

  // If custom dbPath directory does not exist anymore, fall back safely to defaultDbPath
  try {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  } catch {
    dbPath = defaultDbPath;
  }

  // Seamless DB migration for users upgrading from previous builds
  if (dbPath === defaultDbPath && !fs.existsSync(dbPath)) {
    const legacyCandidates = [
      path.join(userDataDir, 'laser-restraint.db'),
      path.join(app.getPath('appData'), 'Laser Restraint', 'laser-restraint.db'),
    ];
    for (const legacyPath of legacyCandidates) {
      if (fs.existsSync(legacyPath)) {
        fs.mkdirSync(userDataDir, { recursive: true });
        fs.copyFileSync(legacyPath, dbPath);
        break;
      }
    }
  }

  const staticDistDir = path.join(__dirname, '..', 'dist');
  const serverEntry = path.join(__dirname, '..', 'dist-server', 'index.js');

  const mod = await import(pathToFileURL(serverEntry).href);
  serverHandle = await mod.startServer({
    port: Number(process.env.PORT || 3456),
    host: '0.0.0.0',
    dbPath,
    staticDistDir,
  });
  return serverHandle.port;
}

function registerDesktopIpc() {
  // 1. List installed Windows/macOS/Linux printers
  ipcMain.handle('laser:get-printers', async () => {
    if (!mainWindow || mainWindow.isDestroyed()) return [];
    try {
      const printers = await mainWindow.webContents.getPrintersAsync();
      return printers.map((p) => ({
        name: p.name,
        displayName: p.displayName || p.name,
        isDefault: Boolean(p.isDefault),
        status: p.status,
      }));
    } catch {
      return [];
    }
  });

  // 2. Print directly to selected printer (or show system dialog if no printer configured)
  ipcMain.handle('laser:print', async (_event, options = {}) => {
    if (!mainWindow || mainWindow.isDestroyed()) return { ok: false };
    const printerName = String(options.printerName || '').trim();
    const silent = Boolean(options.silent && printerName);
    return new Promise((resolve) => {
      mainWindow.webContents.print(
        {
          silent,
          printBackground: true,
          deviceName: printerName || undefined,
        },
        (success, failureReason) => {
          resolve({ ok: success, error: failureReason || '' });
        },
      );
    });
  });

  // 3. Export high-res Arabic/English PDF directly using Chromium's native PDF renderer
  ipcMain.handle('laser:export-pdf', async (_event, options = {}) => {
    if (!mainWindow || mainWindow.isDestroyed()) return { ok: false };
    const defaultName = String(options.filename || 'Mahmoud-Restaurant-Invoice.pdf');
    const format = options.format === '80mm' ? '80mm' : 'a4';

    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: 'Save Invoice PDF / حفظ الفاتورة PDF',
      defaultPath: path.join(app.getPath('documents'), defaultName),
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (canceled || !filePath) return { ok: false, canceled: true };

    try {
      const pdfBuffer = await mainWindow.webContents.printToPDF({
        printBackground: true,
        marginsType: 0,
        pageSize: format === '80mm' ? { width: 3.15, height: 11.0 } : 'A4',
      });
      fs.writeFileSync(filePath, pdfBuffer);
      shell.openPath(filePath);
      return { ok: true, filePath };
    } catch (err) {
      return { ok: false, error: err?.message || 'PDF export failed' };
    }
  });

  // 4. Native Folder Picker (used for Daily Auto-Backup folder selection)
  ipcMain.handle('laser:choose-folder', async (_event, options = {}) => {
    if (!mainWindow || mainWindow.isDestroyed()) return { canceled: true };
    const res = await dialog.showOpenDialog(mainWindow, {
      title: String(options.title || 'اختر المجلد / Choose Folder'),
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || !res.filePaths?.length) return { canceled: true };
    return { canceled: false, dirPath: res.filePaths[0] };
  });

  // 5. Choose & Move Database Folder (saves config for future launches + moves live DB immediately)
  ipcMain.handle('laser:choose-db-folder', async () => {
    if (!mainWindow || mainWindow.isDestroyed()) return { ok: false, canceled: true };
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'اختر موقع حفظ قاعدة البيانات / Choose Database Folder',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || !res.filePaths?.length) return { ok: false, canceled: true };
    const targetDir = res.filePaths[0];
    const newDbPath = path.join(targetDir, 'mahmoud-restaurant.db');
    try {
      if (serverHandle?.store?.moveDatabaseTo) {
        serverHandle.store.moveDatabaseTo(newDbPath);
      }
      writeDesktopConfig({ dbPath: newDbPath });
      return { ok: true, dbPath: newDbPath, dbDir: targetDir };
    } catch (err) {
      return { ok: false, error: err?.message || 'Failed to move database' };
    }
  });

  // 6. Open a folder in Windows Explorer / OS File Manager
  ipcMain.handle('laser:open-folder', async (_event, dirPath) => {
    const p = String(dirPath || '').trim();
    if (!p) return { ok: false };
    try {
      const target = fs.existsSync(p) && fs.statSync(p).isFile() ? path.dirname(p) : p;
      await shell.openPath(target);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err?.message || 'Failed to open folder' };
    }
  });

  // 7. Export a copy of the SQLite DB to any chosen path (USB, Desktop, External drive)
  ipcMain.handle('laser:export-db-copy', async () => {
    if (!mainWindow || mainWindow.isDestroyed()) return { ok: false, canceled: true };
    const today = new Date().toISOString().slice(0, 10);
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: 'حفظ نسخة من قاعدة البيانات / Save Database Copy',
      defaultPath: path.join(app.getPath('documents'), `mahmoud-restaurant-${today}.db`),
      filters: [{ name: 'SQLite Database', extensions: ['db'] }],
    });
    if (canceled || !filePath) return { ok: false, canceled: true };
    try {
      if (!serverHandle?.store?.exportBuffer) {
        return { ok: false, error: 'Database handle unavailable' };
      }
      const buf = serverHandle.store.exportBuffer();
      fs.writeFileSync(filePath, buf);
      shell.showItemInFolder(filePath);
      return { ok: true, filePath };
    } catch (err) {
      return { ok: false, error: err?.message || 'Failed to export database copy' };
    }
  });

  // 8. Silent Offscreen HTML Print (supports simultaneous Cashier Receipt + Multi-Kitchen Printers!)
  ipcMain.handle('laser:print-html', async (_event, options = {}) => {
    const html = String(options.html || '');
    const printerName = String(options.printerName || '').trim();
    const silent = options.silent !== false;
    if (!html) return { ok: false, error: 'Empty HTML' };

    return new Promise((resolve) => {
      const printWin = new BrowserWindow({
        show: false,
        width: 420,
        height: 800,
        webPreferences: { nodeIntegration: false, contextIsolation: true },
      });
      printWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
      printWin.webContents.once('did-finish-load', () => {
        printWin.webContents.print(
          {
            silent: Boolean(silent && printerName),
            printBackground: true,
            deviceName: printerName || undefined,
          },
          (success, failureReason) => {
            try {
              printWin.close();
            } catch {
              // ignore
            }
            resolve({ ok: success, error: failureReason || '' });
          },
        );
      });
      printWin.webContents.once('did-fail-load', (_e, _code, desc) => {
        try {
          printWin.close();
        } catch {
          // ignore
        }
        resolve({ ok: false, error: desc || 'Load failed' });
      });
    });
  });

  // 9. Cash Drawer Kick (sends minimal silent print pulse on thermal printer connected to RJ11 cash drawer)
  ipcMain.handle('laser:open-cash-drawer', async (_event, options = {}) => {
    const printerName = String(options.printerName || '').trim();
    if (!printerName) return { ok: false, error: 'No receipt printer configured' };
    // Most Windows thermal drivers trigger the RJ11 cash drawer automatically on print job start
    const pulseHtml = '<!doctype html><html><body style="margin:0;padding:0;font-size:1px;">&nbsp;</body></html>';
    return new Promise((resolve) => {
      const win = new BrowserWindow({ show: false, width: 100, height: 100 });
      win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(pulseHtml)}`);
      win.webContents.once('did-finish-load', () => {
        win.webContents.print({ silent: true, deviceName: printerName }, (ok, err) => {
          try {
            win.close();
          } catch {
            // ignore
          }
          resolve({ ok, error: err || '' });
        });
      });
    });
  });

  // 10. Open Second-Screen Customer Display Window (auto-places on 2nd monitor if detected!)
  let customerDisplayWin = null;
  ipcMain.handle('laser:open-customer-display', async () => {
    try {
      if (customerDisplayWin && !customerDisplayWin.isDestroyed()) {
        customerDisplayWin.focus();
        return { ok: true };
      }
      const { screen } = require('electron');
      const displays = screen.getAllDisplays();
      const external = displays.find((d) => d.bounds.x !== 0 || d.bounds.y !== 0) || displays[0];
      const baseUrl = mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents.getURL().split('?')[0] : 'http://127.0.0.1:3456';
      customerDisplayWin = new BrowserWindow({
        x: external ? external.bounds.x + 40 : undefined,
        y: external ? external.bounds.y + 40 : undefined,
        width: 960,
        height: 680,
        title: 'Mahmoud restaurant — شاشة عرض العميل',
        autoHideMenuBar: true,
        webPreferences: { contextIsolation: true, nodeIntegration: false },
      });
      await customerDisplayWin.loadURL(`${baseUrl}?display=customer`);
      customerDisplayWin.on('closed', () => {
        customerDisplayWin = null;
      });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err?.message || 'Failed to open customer display' };
    }
  });
}

async function createWindow() {
  const isDev = Boolean(process.env.ELECTRON_DEV_URL);
  let targetUrl = process.env.ELECTRON_DEV_URL;

  if (!isDev) {
    const port = await startEmbeddedServer();
    targetUrl = `http://127.0.0.1:${port}`;
  }

  const iconIco = path.join(__dirname, '..', 'build', 'icon.ico');
  const iconPng = path.join(__dirname, '..', 'build', 'icon.png');
  const windowIcon = process.platform === 'win32' && fs.existsSync(iconIco) ? iconIco : iconPng;

  mainWindow = new BrowserWindow({
    width: 1400,
    height: 880,
    minWidth: 1024,
    minHeight: 680,
    title: 'Mahmoud restaurant — Restaurant Accounting',
    icon: fs.existsSync(windowIcon) ? windowIcon : undefined,
    autoHideMenuBar: true,
    backgroundColor: '#F7F5F0',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  await mainWindow.loadURL(targetUrl);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  registerDesktopIpc();
  createWindow();
});

app.on('window-all-closed', () => {
  if (serverHandle?.store) {
    try {
      serverHandle.store.close();
    } catch {
      // ignore
    }
  }
  if (serverHandle?.server) {
    serverHandle.server.close();
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});
