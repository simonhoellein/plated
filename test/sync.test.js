import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { FolderLibrary } from '../src/main/storage/folder.js';
import { SyncEngine } from '../src/main/storage/sync.js';
import { createDavClient } from '../src/main/storage/webdav.js';
import { normalizeRecipe } from '../src/shared/model.js';
import { LIBRARY_CONFIG_FILE, normalizeLibraryConfig, libraryConfigJson } from '../src/shared/libraryConfig.js';
import { startFakeDav, USER, PASSWORD } from './helpers/fakeDav.js';

const json = (id, title, extra = {}) => `${JSON.stringify(normalizeRecipe({ id, title, ...extra }), null, 2)}\n`;

// One person's plated: a cache folder and a sync engine against the shared server folder.
async function setup(t) {
  const server = await startFakeDav();
  server.mkdir();
  t.after(() => server.close());
  const people = [];
  const person = async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'plated-sync-'));
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const library = await new FolderLibrary(path.join(tmp, 'files')).open();
    const engine = new SyncEngine({
      library,
      stateDir: path.join(tmp, 'state'),
      dav: createDavClient({ url: server.url, user: USER, password: PASSWORD, fetch }),
      copyTitle: (title) => `${title} (Konflikt)`,
    });
    const me = {
      library,
      engine,
      sync: () => engine.sync(),
      save: (recipe, file = null) => library.saveSync({ recipe, file }).file,
      names: () => fs.readdirSync(library.dir).filter((n) => !n.startsWith('.')).sort(),
      read: (name) => JSON.parse(fs.readFileSync(path.join(library.dir, name), 'utf8')),
    };
    people.push(me);
    return me;
  };
  return { server, person };
}

test('recipes travel both ways', async (t) => {
  const { server, person } = await setup(t);
  server.put('Suppe.plated.json', json('s1', 'Suppe'));
  const me = await person();
  let status = await me.sync();
  assert.equal(status.state, 'idle');
  assert.deepEqual(me.names(), ['Suppe.plated.json']);

  me.save(normalizeRecipe({ id: 'b1', title: 'Brot' }));
  assert.equal(me.engine.getStatus().pending, 1);
  status = await me.sync();
  assert.equal(status.pending, 0);
  assert.equal(JSON.parse(server.read('Brot.plated.json')).title, 'Brot');

  server.put('Suppe.plated.json', json('s1', 'Suppe', { notes: 'scharf' }));
  await me.sync();
  assert.equal(me.read('Suppe.plated.json').notes, 'scharf');

  server.remove('Suppe.plated.json');
  await me.sync();
  assert.deepEqual(me.names(), ['Brot.plated.json']);

  await me.library.delete('Brot.plated.json');
  await me.sync();
  assert.deepEqual(server.names(), []);
});

test('a rename moves the file on the server', async (t) => {
  const { server, person } = await setup(t);
  const me = await person();
  const file = me.save(normalizeRecipe({ id: 'k1', title: 'Kuchen' }));
  await me.sync();
  me.save({ ...me.read(file), title: 'Marmorkuchen' }, file);
  await me.sync();
  assert.deepEqual(server.names(), ['Marmorkuchen.plated.json']);
});

test('edits made offline are sent once the server is back', async (t) => {
  const { server, person } = await setup(t);
  const me = await person();
  await me.sync();
  const online = me.engine.dav;
  me.engine.setDav(createDavClient({ url: 'http://127.0.0.1:9/plated/', user: USER, password: PASSWORD, fetch }));
  me.save(normalizeRecipe({ id: 'o1', title: 'Offline' }));
  const status = await me.sync();
  assert.equal(status.state, 'offline');
  assert.equal(status.pending, 1);
  me.engine.setDav(online);
  await me.sync();
  assert.deepEqual(server.names(), ['Offline.plated.json']);
});

test('a wrong login stops syncing until a new one is given', async (t) => {
  const { person, server } = await setup(t);
  const me = await person();
  me.engine.setDav(createDavClient({ url: server.url, user: USER, password: 'revoked', fetch }));
  assert.equal((await me.sync()).state, 'auth');
});

test('both sides edit the same recipe: a conflict, resolved with theirs, mine or a copy', async (t) => {
  for (const action of ['theirs', 'mine', 'copy']) {
    const { server, person } = await setup(t);
    const me = await person();
    const file = me.save(normalizeRecipe({ id: 'r1', title: 'Rezept' }));
    await me.sync();
    server.put(file, json('r1', 'Rezept', { notes: 'von Bob' }));
    me.save({ ...me.read(file), notes: 'von mir' }, file);
    const status = await me.sync();
    assert.equal(status.conflicts.length, 1, action);
    assert.equal(status.conflicts[0].kind, 'edit');
    assert.equal(status.conflicts[0].recipeId, 'r1');
    assert.equal(JSON.parse(server.read(file)).notes, 'von Bob', 'nothing is overwritten before the user decides');

    await me.engine.resolve(status.conflicts[0].id, action);
    await me.sync();
    assert.equal(me.engine.getStatus().conflicts.length, 0);
    if (action === 'theirs') {
      assert.equal(me.read(file).notes, 'von Bob');
      assert.deepEqual(server.names(), [file]);
    } else if (action === 'mine') {
      assert.equal(JSON.parse(server.read(file)).notes, 'von mir');
    } else {
      assert.deepEqual(server.names(), ['Rezept (Konflikt).plated.json', file]);
      assert.equal(JSON.parse(server.read(file)).notes, 'von Bob');
      const copy = JSON.parse(server.read('Rezept (Konflikt).plated.json'));
      assert.equal(copy.notes, 'von mir');
      assert.notEqual(copy.id, 'r1');
    }
  }
});

test('an edited recipe that was deleted on the server', async (t) => {
  const { server, person } = await setup(t);
  const me = await person();
  const file = me.save(normalizeRecipe({ id: 'd1', title: 'Weg' }));
  await me.sync();
  server.remove(file);
  me.save({ ...me.read(file), notes: 'noch gebraucht' }, file);
  const status = await me.sync();
  assert.equal(status.conflicts[0].kind, 'deleted-remote');
  await me.engine.resolve(status.conflicts[0].id, 'mine');
  assert.equal(JSON.parse(server.read(file)).notes, 'noch gebraucht');
});

test('a deleted recipe that was edited on the server', async (t) => {
  const { server, person } = await setup(t);
  const me = await person();
  const file = me.save(normalizeRecipe({ id: 'd2', title: 'Weg' }));
  await me.sync();
  server.put(file, json('d2', 'Weg', { notes: 'Bob hat es verbessert' }));
  await me.library.delete(file);
  const status = await me.sync();
  assert.equal(status.conflicts[0].kind, 'deleted-local');
  assert.equal(status.conflicts[0].title, 'Weg');
  await me.engine.resolve(status.conflicts[0].id, 'theirs');
  assert.equal(me.read(file).notes, 'Bob hat es verbessert');
});

test('a renamed recipe that was edited on the server is a conflict on the same recipe', async (t) => {
  const { server, person } = await setup(t);
  const me = await person();
  const file = me.save(normalizeRecipe({ id: 'n1', title: 'Alt' }));
  await me.sync();
  server.put(file, json('n1', 'Alt', { notes: 'Bob' }));
  me.save({ ...me.read(file), title: 'Neu' }, file);
  const status = await me.sync();
  assert.equal(status.conflicts.length, 1);
  assert.deepEqual([status.conflicts[0].name, status.conflicts[0].remoteName], ['Neu.plated.json', 'Alt.plated.json']);
  assert.deepEqual(server.names(), ['Alt.plated.json']);
  await me.engine.resolve(status.conflicts[0].id, 'mine');
  await me.sync();
  assert.deepEqual(server.names(), ['Neu.plated.json']);
});

test('two new recipes with the same title both survive', async (t) => {
  const { server, person } = await setup(t);
  const me = await person();
  await me.sync();
  server.put('Salat.plated.json', json('bob-salat', 'Salat'));
  me.save(normalizeRecipe({ id: 'my-salat', title: 'Salat' }));
  await me.sync();
  assert.deepEqual(server.names(), ['Salat 2.plated.json', 'Salat.plated.json']);
  assert.equal(JSON.parse(server.read('Salat 2.plated.json')).id, 'my-salat');
  assert.deepEqual(me.names(), ['Salat 2.plated.json', 'Salat.plated.json']);
});

test('two people edit the library settings: the changes are merged', async (t) => {
  const { server, person } = await setup(t);
  const me = await person();
  const bob = await person();
  me.library.writeConfig(normalizeLibraryConfig({}));
  await me.sync();
  await bob.sync();

  const mine = me.library.readConfig();
  mine.units = [...mine.units, 'Becher'];
  mine.style.colors.accent = '#112233';
  me.library.writeConfig(mine);
  const theirs = bob.library.readConfig();
  theirs.categories = theirs.categories.filter((c) => c.id !== 'drinks');
  theirs.style.colors.primary = '#445566';
  bob.library.writeConfig(theirs);

  await bob.sync();
  const status = await me.sync();
  assert.equal(status.conflicts.length, 0);
  await bob.sync();
  for (const cfg of [me.library.readConfig(), bob.library.readConfig(), normalizeLibraryConfig(JSON.parse(server.read(LIBRARY_CONFIG_FILE)))]) {
    assert.ok(cfg.units.includes('Becher'));
    assert.ok(!cfg.categories.some((c) => c.id === 'drinks'));
    assert.equal(cfg.style.colors.accent, '#112233');
    assert.equal(cfg.style.colors.primary, '#445566');
  }
});

test('a broken local copy of the library settings never overwrites the shared one', async (t) => {
  const { server, person } = await setup(t);
  const shared = normalizeLibraryConfig({ units: ['g', 'Becher'] });
  server.put(LIBRARY_CONFIG_FILE, libraryConfigJson(shared));
  const me = await person();
  await me.sync();
  fs.writeFileSync(path.join(me.library.dir, LIBRARY_CONFIG_FILE), '{ broken');
  server.put(LIBRARY_CONFIG_FILE, libraryConfigJson({ ...shared, units: ['g', 'Becher', 'Tasse'] }));
  await me.sync();
  assert.deepEqual(normalizeLibraryConfig(JSON.parse(server.read(LIBRARY_CONFIG_FILE))).units, ['g', 'Becher', 'Tasse']);
  assert.deepEqual(me.library.readConfig().units, ['g', 'Becher', 'Tasse']);
});

test('ETags changed by a compressing proxy do not block writes', async (t) => {
  const { server, person } = await setup(t);
  server.state.gzipEtags = true;
  server.put(LIBRARY_CONFIG_FILE, libraryConfigJson(normalizeLibraryConfig({ units: ['g'] })));
  const me = await person();
  await me.sync();
  me.library.writeConfig(normalizeLibraryConfig({ units: ['g', 'Becher'] }));
  const status = await me.sync();
  assert.equal(status.pending, 0);
  assert.deepEqual(normalizeLibraryConfig(JSON.parse(server.read(LIBRARY_CONFIG_FILE))).units, ['g', 'Becher']);
});

test('the sync state survives a restart', async (t) => {
  const { server, person } = await setup(t);
  const me = await person();
  me.save(normalizeRecipe({ id: 'p1', title: 'Persist' }));
  await me.sync();
  const again = new SyncEngine({ library: me.library, stateDir: me.engine.stateDir, dav: me.engine.dav });
  assert.equal(again.getStatus().pending, 0);
  const before = server.state.requests.filter((r) => r.method === 'PUT').length;
  await again.sync();
  assert.equal(server.state.requests.filter((r) => r.method === 'PUT').length, before);
});
