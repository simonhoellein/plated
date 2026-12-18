const { contextBridge, ipcRenderer } = require('electron');

// Calls resolve to { ok, data } or { ok: false, error, code }. src/renderer/lib/api.js unwraps them.
const invoke = (channel) => (payload) => ipcRenderer.invoke(channel, payload);

contextBridge.exposeInMainWorld('bridge', {
  getSettings: invoke('settings:get'),
  setSettings: invoke('settings:set'),
  appInfo: invoke('app:info'),
  listRecipes: invoke('library:list'),
  saveRecipe: invoke('library:save'),
  saveRecipeSync: (payload) => ipcRenderer.sendSync('library:saveSync', payload),
  deleteRecipe: invoke('library:delete'),
  importRecipes: invoke('library:import'),
  importExamples: invoke('library:examples'),
  chooseLibrary: invoke('library:choose'),
  revealLibrary: invoke('library:reveal'),
  revealRecipe: invoke('library:revealFile'),
  exportPdf: invoke('pdf:export'),
  printers: invoke('print:printers'),
  print: invoke('print:run'),
  onMenu: (callback) => ipcRenderer.on('menu', (_event, action) => callback(action)),
  onLibraryChanged: (callback) => ipcRenderer.on('library:changed', () => callback()),
  printJob: invoke('print:job'),
  printReady: (result) => ipcRenderer.send('print:ready', result),
});
