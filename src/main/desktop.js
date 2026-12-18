import { app, nativeImage } from 'electron';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

// Taskbars on Wayland find a window's icon through its app_id, which Electron takes from
// `desktopName` in package.json. They look up a .desktop file of that name, so a run from
// source or an AppImage installs one into the user's data folder, together with its icon.

export const APP_ID = 'org.shoellein.Plated';
const MARKER = 'X-Plated-Managed=true';
const ICON_SIZES = [512, 256, 128, 64, 48, 32];

// Desktop Entry Exec quoting: quote each argument, then escape backslashes for the string value.
function execArg(value) {
  const quoted = `"${String(value).replace(/(["`$\\])/g, '\\$1')}"`;
  return quoted.replace(/\\/g, '\\\\');
}

function launchCommand() {
  if (process.env.APPIMAGE) return [process.env.APPIMAGE];
  if (app.isPackaged) return [process.execPath];
  return [process.execPath, app.getAppPath()];
}

export function desktopEntry(command) {
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=plated',
    'Comment=Recipe cards you write once and print in one fixed style',
    `Exec=${command.map(execArg).join(' ')}`,
    `Icon=${APP_ID}`,
    'Terminal=false',
    'Categories=Office;',
    'Keywords=recipe;cooking;baking;Rezept;Kochen;Backen;',
    `StartupWMClass=${APP_ID}`,
    MARKER,
    '',
  ].join('\n');
}

async function writeIfChanged(file, data) {
  try {
    const current = await fs.readFile(file);
    if (Buffer.compare(current, Buffer.from(data)) === 0) return false;
  } catch {
    // Missing file: write it.
  }
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, data);
  return true;
}

export async function ensureDesktopIntegration(iconPath) {
  if (process.platform !== 'linux' || process.env.PLATED_NO_DESKTOP_ENTRY) return;
  // Installed packages (pacman, deb, rpm) bring their own menu entry and icons.
  if (app.isPackaged && !process.env.APPIMAGE) return;
  const dataHome = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  const desktopFile = path.join(dataHome, 'applications', `${APP_ID}.desktop`);
  try {
    const existing = await fs.readFile(desktopFile, 'utf8');
    // An entry without our marker was written or edited by the user; leave it alone.
    if (!existing.includes(MARKER)) return;
  } catch {
    // Not installed yet.
  }

  const icon = nativeImage.createFromPath(iconPath);
  if (!icon.isEmpty()) {
    for (const size of ICON_SIZES) {
      const png = size === icon.getSize().width ? icon.toPNG() : icon.resize({ width: size, height: size, quality: 'best' }).toPNG();
      await writeIfChanged(path.join(dataHome, 'icons', 'hicolor', `${size}x${size}`, 'apps', `${APP_ID}.png`), png);
    }
  }
  await writeIfChanged(desktopFile, desktopEntry(launchCommand()));
}
