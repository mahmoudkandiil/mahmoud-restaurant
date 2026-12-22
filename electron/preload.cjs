const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('laserDesktop', {
  isElectron: true,
  platform: process.platform,
  getPrinters: () => ipcRenderer.invoke('laser:get-printers'),
  printInvoice: (options) => ipcRenderer.invoke('laser:print', options),
  exportPdf: (options) => ipcRenderer.invoke('laser:export-pdf', options),
  chooseFolder: (options) => ipcRenderer.invoke('laser:choose-folder', options),
  chooseDbFolder: () => ipcRenderer.invoke('laser:choose-db-folder'),
  openFolder: (dirPath) => ipcRenderer.invoke('laser:open-folder', dirPath),
  exportDbCopy: () => ipcRenderer.invoke('laser:export-db-copy'),
  printHtml: (options) => ipcRenderer.invoke('laser:print-html', options),
  openCashDrawer: (options) => ipcRenderer.invoke('laser:open-cash-drawer', options),
  openCustomerDisplay: () => ipcRenderer.invoke('laser:open-customer-display'),
});
