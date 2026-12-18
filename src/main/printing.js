import { BrowserWindow, ipcMain } from 'electron';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { mediaName, pickMediaType, PAPER_WEIGHTS } from '../shared/paper.js';

// A job renders print.html in a hidden window with the same card renderer as the preview.
// Chromium then writes a PDF or sends the sheets to a printer. Jobs are keyed by the
// hidden window's webContents id.
const jobs = new Map();

ipcMain.handle('print:job', (event) => {
  const job = jobs.get(event.sender.id);
  if (!job) return { ok: false, error: 'No print job for this window' };
  return { ok: true, data: job.data };
});

ipcMain.on('print:ready', (event, result) => {
  const job = jobs.get(event.sender.id);
  if (job) job.done(result || { ok: false, error: 'Empty print result' });
});

// The page size goes in inches: with preferCSSPageSize Chromium rounds the @page size to
// whole CSS pixels, which makes an A5 page 148.17 × 209.89 mm.
const pdfOptions = (sheet) => ({
  printBackground: true,
  margins: { top: 0, bottom: 0, left: 0, right: 0 },
  pageSize: { width: sheet.w / 25.4, height: sheet.h / 25.4 },
});

// Paper thickness becomes the printer's media type, so it feeds and fuses card stock
// correctly. Printers with a PPD list their own names under MediaType, matched by
// pickMediaType(); driverless IPP printers take the IPP keywords.
const IPP_MEDIA_TYPES = { plain: 'stationery', heavy: 'stationery-heavyweight', card: 'cardstock' };
function runLpoptions(printer) {
  return new Promise((resolve) => {
    const args = printer ? ['-p', printer, '-l'] : ['-l'];
    execFile('lpoptions', args, { timeout: 10000 }, (err, stdout) => resolve(err ? '' : stdout));
  });
}

async function mediaTypeArgs(printer, weight) {
  if (!PAPER_WEIGHTS.includes(weight)) return [];
  const line = (await runLpoptions(printer)).split('\n').find((l) => /^MediaType\//.test(l));
  if (line) {
    const choices = line.slice(line.indexOf(':') + 1).trim().split(/\s+/).map((c) => c.replace(/^\*/, ''));
    const choice = pickMediaType(choices, weight);
    return choice ? ['-o', `MediaType=${choice}`] : [];
  }
  return weight === 'plain' ? [] : ['-o', `media-type=${IPP_MEDIA_TYPES[weight]}`];
}

const CUPS_SIDES = { off: 'one-sided', long: 'two-sided-long-edge', short: 'two-sided-short-edge' };
const ELECTRON_DUPLEX = { off: 'simplex', long: 'longEdge', short: 'shortEdge' };

function runLp(args) {
  return new Promise((resolve, reject) => {
    execFile('lp', args, { timeout: 60000 }, (err, stdout, stderr) => {
      if (!err) {
        resolve(stdout.trim());
        return;
      }
      if (err.code === 'ENOENT') reject(Object.assign(new Error('lp is not installed'), { code: 'NO_LP' }));
      else if (/no default destination/i.test(stderr)) reject(new Error('No default printer is set. Pick a printer in the Print tab.'));
      else reject(new Error((stderr || err.message).trim().replace(/^lp: (Error - )?/, '')));
    });
  });
}

// CUPS queues default to print-scaling=auto, which shrinks a full-page PDF to the printable
// area. The PDF goes to CUPS with scaling switched off and the paper size set, so the card
// keeps its real size. The file goes into a fresh private folder, never a predictable name
// in the shared temp folder.
async function printWithCups(pdf, { printer, sheet, duplex, paperWeight }) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'plated-print-'));
  const file = path.join(dir, 'job.pdf');
  try {
    await fs.writeFile(file, pdf, { mode: 0o600, flag: 'wx' });
    const args = ['-t', 'plated', '-o', 'print-scaling=none', '-o', `media=${mediaName(sheet)}`,
      '-o', `sides=${CUPS_SIDES[duplex] || CUPS_SIDES.off}`, ...(await mediaTypeArgs(printer, paperWeight))];
    if (printer) args.unshift('-d', printer);
    await runLp([...args, '--', file]);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

function sendToPrinter(contents, { printer, systemDialog, sheet, duplex }) {
  return new Promise((resolve, reject) => {
    const landscape = sheet.w > sheet.h;
    const options = {
      silent: !systemDialog,
      printBackground: true,
      color: true,
      margins: { marginType: 'none' },
      scaleFactor: 100,
      landscape,
      copies: 1,
      duplexMode: ELECTRON_DUPLEX[duplex] || 'simplex',
      pageSize: {
        width: Math.round(Math.min(sheet.w, sheet.h) * 1000),
        height: Math.round(Math.max(sheet.w, sheet.h) * 1000),
      },
    };
    if (printer) options.deviceName = printer;
    contents.print(options, (success, reason) => {
      if (success) resolve();
      else if (/cancel/i.test(reason || '')) reject(Object.assign(new Error('Printing was cancelled'), { code: 'CANCELLED' }));
      else reject(new Error(reason || 'The printer did not accept the job'));
    });
  });
}

// data: { recipes, options } as understood by src/renderer/print.js
// output: { type: 'pdf', path } or { type: 'print', printer, systemDialog }
export async function runPrintJob({ data, output, preload, printPage, timeoutMs = 120000 }) {
  const win = new BrowserWindow({
    show: false,
    width: 1200,
    height: 1400,
    webPreferences: {
      preload,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  const id = win.webContents.id;
  try {
    const ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out while laying out the pages')), timeoutMs);
      jobs.set(id, {
        data,
        done: (result) => {
          clearTimeout(timer);
          if (result.ok) resolve(result);
          else reject(new Error(result.error || 'Layout failed'));
        },
      });
    });
    await win.loadFile(printPage);
    const result = await ready;
    const summary = { pages: result.pages, sheets: result.sheets, papers: result.papers, sheet: result.sheet, warnings: result.warnings || [] };
    if (output.type === 'print') {
      if (!output.systemDialog && process.platform !== 'win32') {
        try {
          await printWithCups(await win.webContents.printToPDF(pdfOptions(result.sheet)), { ...output, sheet: result.sheet });
          return summary;
        } catch (err) {
          if (err.code !== 'NO_LP') throw err;
        }
      }
      await sendToPrinter(win.webContents, { ...output, sheet: result.sheet });
      return summary;
    }
    const pdf = await win.webContents.printToPDF(pdfOptions(result.sheet));
    await fs.writeFile(output.path, pdf);
    return { ...summary, path: output.path };
  } finally {
    jobs.delete(id);
    if (!win.isDestroyed()) win.destroy();
  }
}
