// Unwraps the { ok, data } answers of the main process into resolved values or thrown errors.
const unwrap = (name) => async (payload) => {
  const res = await window.bridge[name](payload);
  if (!res.ok) throw Object.assign(new Error(res.error), { code: res.code });
  return res.data;
};

export const api = {
  getSettings: unwrap('getSettings'),
  setSettings: unwrap('setSettings'),
  appInfo: unwrap('appInfo'),
  copyText: unwrap('copyText'),
  updateStatus: unwrap('updateStatus'),
  checkUpdates: unwrap('checkUpdates'),
  openUpdateLink: unwrap('openUpdateLink'),
  installUpdate: unwrap('installUpdate'),
  restartForUpdate: unwrap('restartForUpdate'),
  chooseUpdateSource: unwrap('chooseUpdateSource'),
  listRecipes: unwrap('listRecipes'),
  saveRecipe: unwrap('saveRecipe'),
  deleteRecipe: unwrap('deleteRecipe'),
  importRecipes: unwrap('importRecipes'),
  exportRecipeFile: unwrap('exportRecipeFile'),
  chooseLibrary: unwrap('chooseLibrary'),
  revealLibrary: unwrap('revealLibrary'),
  revealRecipe: unwrap('revealRecipe'),
  exportPdf: unwrap('exportPdf'),
  printers: unwrap('printers'),
  print: unwrap('print'),
  storageStatus: unwrap('storageStatus'),
  connectNextcloud: unwrap('connectNextcloud'),
  connectWebdav: unwrap('connectWebdav'),
  cancelLogin: unwrap('cancelLogin'),
  disconnect: unwrap('disconnect'),
  syncNow: unwrap('syncNow'),
  resolveConflict: unwrap('resolveConflict'),
  switchStorage: unwrap('switchStorage'),
  localRecipes: unwrap('localRecipes'),
  copyLocal: unwrap('copyLocal'),
  settingsDiff: unwrap('settingsDiff'),
  syncSettings: unwrap('syncSettings'),
  saveRecipeSync(payload) {
    const res = window.bridge.saveRecipeSync(payload);
    if (!res?.ok) throw new Error(res?.error || 'Saving failed');
    return res.data;
  },
  onMenu: (fn) => window.bridge.onMenu(fn),
  onLibraryChanged: (fn) => window.bridge.onLibraryChanged(fn),
  onLibrarySettings: (fn) => window.bridge.onLibrarySettings(fn),
  onStorageStatus: (fn) => window.bridge.onStorageStatus(fn),
  onStorageSwitched: (fn) => window.bridge.onStorageSwitched(fn),
  onUpdateStatus: (fn) => window.bridge.onUpdateStatus(fn),
};
