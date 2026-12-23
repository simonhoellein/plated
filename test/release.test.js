import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  checksumsUrl, compareVersions, downloadUrl, isNewer, isReplacedAppImage, packageInstall,
  parseChecksums, parseVersion, updateCommand,
} from '../src/shared/release.js';

test('versions are compared like semantic versions', () => {
  assert.ok(compareVersions('0.2.10', '0.2.9') > 0);
  assert.ok(compareVersions('v1.0.0', '0.9.9') > 0);
  assert.equal(compareVersions('v0.2.1', '0.2.1'), 0);
  assert.ok(compareVersions('1.0.0-beta.2', '1.0.0') < 0);
  assert.ok(compareVersions('1.0.0-beta.10', '1.0.0-beta.2') > 0);
  assert.ok(compareVersions('1.0.0-beta', '1.0.0-alpha.1') > 0);
  assert.ok(compareVersions('1.0.0-1', '1.0.0-alpha') < 0);
});

test('only a higher release counts as an update', () => {
  assert.equal(isNewer('0.3.0', '0.2.1'), true);
  assert.equal(isNewer('0.2.1', '0.2.1'), false);
  assert.equal(isNewer('0.2.0', '0.2.1'), false);
  assert.equal(isNewer('0.3.0', '0.3.0-rc.1'), true);
  assert.equal(isNewer('latest', '0.2.1'), false);
  assert.equal(parseVersion('1.2'), null);
});

test('each installation gets its own update command and download', () => {
  assert.equal(updateCommand('pacman', '0.3.0'), 'sudo pacman -U plated-0.3.0-x64.pacman');
  assert.equal(updateCommand('deb', '0.3.0'), 'sudo apt install ./plated-0.3.0-amd64.deb');
  assert.equal(updateCommand('rpm', '0.3.0'), 'sudo dnf install ./plated-0.3.0-x86_64.rpm');
  assert.equal(updateCommand('suse', '0.3.0'), 'sudo zypper install --allow-unsigned-rpm ./plated-0.3.0-x86_64.rpm');
  assert.equal(updateCommand('appimage', null), 'chmod +x plated-<version>-x86_64.AppImage');
  assert.equal(updateCommand('mac', 'v0.3.0'), 'git fetch --tags && git checkout v0.3.0 && npm ci && npm run dist:mac:app');
  assert.equal(updateCommand('source', null), 'git fetch --tags && git checkout v<version> && npm ci');
  assert.equal(downloadUrl('deb', '0.3.0'), 'https://github.com/simonhoellein/plated/releases/download/v0.3.0/plated-0.3.0-amd64.deb');
  assert.equal(downloadUrl('mac', '0.3.0'), null);
  assert.equal(downloadUrl('deb', null), null);
});

test('downloads are checked against the SHA256SUMS.txt of their release', () => {
  const a = 'a'.repeat(64);
  const b = 'B'.repeat(64);
  const sums = parseChecksums(`${a}  plated-0.5.0-x64.pacman\n${b} *plated-0.5.0-amd64.deb\r\nnot a checksum line\n`);
  assert.equal(sums.get('plated-0.5.0-x64.pacman'), a);
  assert.equal(sums.get('plated-0.5.0-amd64.deb'), 'b'.repeat(64));
  assert.equal(sums.size, 2);
  assert.equal(checksumsUrl('0.5.0'), 'https://github.com/simonhoellein/plated/releases/download/v0.5.0/SHA256SUMS.txt');
  assert.equal(checksumsUrl('latest'), null);
});

test('pkexec runs the package manager of each package without a shell', () => {
  const file = '/home/u/.config/plated/updates/plated-0.5.0-x86_64.rpm';
  assert.deepEqual(packageInstall('pacman', file), { programs: ['/usr/bin/pacman'], args: ['-U', '--noconfirm', file] });
  assert.deepEqual(packageInstall('deb', file).args, ['install', '-y', file]);
  assert.deepEqual(packageInstall('rpm', file).programs, ['/usr/bin/dnf', '/usr/bin/dnf5', '/usr/bin/yum']);
  assert.deepEqual(packageInstall('suse', file).args, ['--non-interactive', 'install', '--allow-unsigned-rpm', file]);
  assert.equal(packageInstall('appimage', file), null);
});

test('only an old plated AppImage is deleted after an AppImage update', () => {
  const running = '/home/u/Apps/plated-0.5.0-x86_64.AppImage';
  assert.equal(isReplacedAppImage('/home/u/Apps/plated-0.4.0-x86_64.AppImage', running), true);
  assert.equal(isReplacedAppImage(running, running), false);
  assert.equal(isReplacedAppImage('/home/u/.bashrc', running), false);
  assert.equal(isReplacedAppImage('plated-0.4.0-x86_64.AppImage', running), false);
  assert.equal(isReplacedAppImage('/home/u/../u/plated-0.4.0-x86_64.AppImage', running), false);
  assert.equal(isReplacedAppImage(undefined, running), false);
});
