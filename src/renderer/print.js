// Hidden print window: lays out the job's recipes on sheets and tells the main process
// when Chromium can write the PDF or print.
import { renderSheets } from './lib/render.js';
import { normalizeRecipe } from '../shared/model.js';

async function run() {
  const job = await window.bridge.printJob();
  if (!job.ok) throw new Error(job.error);
  const { recipes, options } = job.data;
  const ctx = { style: options.style, categories: options.categories, author: options.author };
  const result = await renderSheets(recipes.map(normalizeRecipe), ctx, options, document.getElementById('measure'));
  const style = document.createElement('style');
  style.textContent = `@page { size: ${result.sheet.w}mm ${result.sheet.h}mm; margin: 0; }`;
  document.head.append(style);
  document.getElementById('sheets').append(...result.sheets);
  await document.fonts.ready;
  window.bridge.printReady({ ok: true, pages: result.pages, sheets: result.sheets.length, papers: result.papers, sheet: result.sheet, warnings: result.warnings });
}

run().catch((err) => window.bridge.printReady({ ok: false, error: err.message || String(err) }));
