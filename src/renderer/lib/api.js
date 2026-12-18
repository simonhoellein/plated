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
  listRecipes: unwrap('listRecipes'),
  saveRecipe: unwrap('saveRecipe'),
  deleteRecipe: unwrap('deleteRecipe'),
  importRecipes: unwrap('importRecipes'),
  importExamples: unwrap('importExamples'),
  chooseLibrary: unwrap('chooseLibrary'),
  revealLibrary: unwrap('revealLibrary'),
  revealRecipe: unwrap('revealRecipe'),
  exportPdf: unwrap('exportPdf'),
  printers: unwrap('printers'),
  print: unwrap('print'),
  saveRecipeSync(payload) {
    const res = window.bridge.saveRecipeSync(payload);
    if (!res?.ok) throw new Error(res?.error || 'Saving failed');
    return res.data;
  },
  onMenu: (fn) => window.bridge.onMenu(fn),
  onLibraryChanged: (fn) => window.bridge.onLibraryChanged(fn),
};
