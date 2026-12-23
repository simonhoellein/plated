# Installing and building

## Linux packages

Download a package from the [releases page](https://github.com/simonhoellein/plated/releases):

| System | File | Install |
| --- | --- | --- |
| Arch, CachyOS, Manjaro | `plated-<version>-x64.pacman` | `sudo pacman -U plated-<version>-x64.pacman` |
| Debian, Ubuntu | `plated-<version>-amd64.deb` | `sudo apt install ./plated-<version>-amd64.deb` |
| Fedora | `plated-<version>-x86_64.rpm` | `sudo dnf install ./plated-<version>-x86_64.rpm` |
| openSUSE | `plated-<version>-x86_64.rpm` | `sudo zypper install --allow-unsigned-rpm ./plated-<version>-x86_64.rpm` |
| Any distribution | `plated-<version>-x86_64.AppImage` | `chmod +x` the file and run it |

The packages install the app to `/opt/plated` and add the `plated` command and a menu entry. Remove it with `sudo pacman -R plated`, `sudo apt remove plated`, `sudo dnf remove plated` or `sudo zypper remove plated`. The rpm is not signed, which is why zypper needs `--allow-unsigned-rpm`; check the download against `SHA256SUMS.txt` first.

`SHA256SUMS.txt` on the release page lets you check a download:

```sh
sha256sum -c --ignore-missing SHA256SUMS.txt
```

## Updating

plated tells you when a newer release is out, and **Help → Update plated…** installs it for the way plated was installed (see [Updates](usage.md#updates)). To do it by hand, which the dialog also offers under **Update by hand**:

| Installed as | Update |
| --- | --- |
| pacman package | download the new `.pacman`, then `sudo pacman -U plated-<version>-x64.pacman` |
| deb package | download the new `.deb`, then `sudo apt install ./plated-<version>-amd64.deb` |
| rpm package | download the new `.rpm`, then `sudo dnf install ./plated-<version>-x86_64.rpm` (openSUSE: `sudo zypper install --allow-unsigned-rpm ./plated-<version>-x86_64.rpm`) |
| AppImage | download the new AppImage, `chmod +x` it, start it and delete the old file. The menu entry follows the new file on its first start. |
| macOS build | in the source folder `git fetch --tags && git checkout v<version> && npm ci && npm run dist:mac:app`, then quit plated and replace `plated.app` in Applications with the one from `dist/mac-arm64` (Apple Silicon) or `dist/mac` (Intel) |
| From source | `git fetch --tags && git checkout v<version> && npm ci`, then quit plated and run `npm start` |

Quit plated before you start the new version. Recipes and settings stay where they are.

The source updates check out the release tag, so you get exactly the version the update notice names rather than whatever is on `main`; git calls this a detached HEAD. To follow `main` instead, use `git switch main && git pull && npm ci`. `npm ci` installs exactly what `package-lock.json` lists and leaves the file alone, so the next checkout is not blocked by local changes.

## Run from source

You need Node.js 20 or newer and npm.

```sh
npm ci
npm start
```

`npm ci` installs the versions pinned in `package-lock.json` and also downloads the Electron runtime through the `postinstall` script.

To try plated without touching your recipes and settings, point it to another settings folder. The recipe folder is then set in that folder's Settings:

```sh
PLATED_USER_DATA=/tmp/plated-test npm start
```

## Build Linux packages

```sh
npm run dist           # AppImage, pacman, deb and rpm
npm run dist:appimage  # only the AppImage
```

The files end up in `dist/`. Every `npm run dist*` empties `dist/` first, so old builds do not pile up. The pacman package needs `bsdtar` (package `libarchive`), the rpm needs `rpmbuild` (package `rpm-tools` on Arch, `rpm` on Debian). electron-builder downloads everything else.

## Build for macOS

On a Mac, install the dependencies with `npm ci`, then choose an architecture:

```sh
npx electron-builder --mac --arm64      # Apple Silicon
npx electron-builder --mac --x64        # Intel
npx electron-builder --mac --universal  # Apple Silicon and Intel in one app
```

`npm run dist:mac` builds a DMG for the Mac's own architecture, `npm run dist:mac:app` only the `.app` bundle. The output goes into `dist/`. Apps built with these two scripts remember the source folder, so the in-app update can rebuild them there; keep the folder where it is. Add `--dir` to the `npx` commands above to build only the `.app` bundle. Copy the app from the `dist/mac*` folder to Applications.

The build is unsigned. macOS blocks unsigned apps from other sources the first time; right-click the app and choose **Open** to start it anyway. To hand the app to other Macs, sign and notarize it with an Apple Developer account.

Printing on macOS goes through CUPS like on Linux, so cards print at real size there too.

## Taskbar icon on Linux

Wayland taskbars find a window's icon through a `.desktop` file named after the app ID. The pacman, deb and rpm packages install it to `/usr/share/applications`. The AppImage and `npm start` have no installer, so on every start they install or refresh:

- `~/.local/share/applications/org.shoellein.Plated.desktop`
- `~/.local/share/icons/hicolor/<size>/apps/org.shoellein.Plated.png`

The entry starts the app the way it was last started. If you edit the entry and remove its `X-Plated-Managed=true` line, the app leaves it alone. Set `PLATED_NO_DESKTOP_ENTRY=1` to switch this off, and delete the files above to remove it.
