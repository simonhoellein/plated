// Renders src/assets/icon.svg to the 1024 px src/assets/icon.png with Chromium, which draws the
// gradients and drop shadows exactly like the app. Run: npm run icon
import { app, BrowserWindow } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';

const SIZE = 1024;
const assets = path.join(import.meta.dirname, '..', 'src', 'assets');

app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.disableHardwareAcceleration();

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: SIZE, height: SIZE, useContentSize: true, show: false, frame: false, transparent: true,
    webPreferences: { offscreen: true },
  });
  const svg = await fs.readFile(path.join(assets, 'icon.svg'));
  const html = `<!doctype html><style>html,body{margin:0;background:transparent;overflow:hidden}img{display:block}</style>`
    + `<img src="data:image/svg+xml;base64,${svg.toString('base64')}" width="${SIZE}" height="${SIZE}">`;
  await win.loadURL(`data:text/html;base64,${Buffer.from(html).toString('base64')}`);
  await win.webContents.executeJavaScript('document.querySelector("img").decode()');
  let image = await win.webContents.capturePage();
  if (image.getSize().width !== SIZE) image = image.resize({ width: SIZE, height: SIZE, quality: 'best' });
  await fs.writeFile(path.join(assets, 'icon.png'), image.toPNG());
  console.log(`Wrote src/assets/icon.png (${SIZE} x ${SIZE})`);
  app.quit();
});
