import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  compareVersions, downloadUrl, isNewer, parseVersion, updateCommand,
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
