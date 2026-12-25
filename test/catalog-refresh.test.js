const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, mkdir, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { catalog, createCatalogSync } = require('../src/catalog-service');

const feed = id => JSON.stringify({ version: 1, apps: [{
  id, name: 'Example', mark: 'Ex', category: 'Utilities',
  summary: 'Test app', color: 'blue', windows: 'Example.App'
}] });
const has = id => catalog.some(app => app.id === id);

test('an offline refresh keeps the latest catalog if its cache write failed', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'appset-refresh-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'catalog-v1.json');
  await writeFile(file, feed('old-app'));
  // Block writes to the temporary file without depending on OS permissions.
  await mkdir(file + '.tmp');
  let online = false;
  const sync = createCatalogSync(dir, async () => {
    if (!online) throw new Error('Offline');
    return new Response(feed('new-app'));
  });
  assert.equal(await sync(), 'offline');
  assert.ok(has('old-app'));

  online = true;
  assert.equal(await sync(), 'github');
  assert.ok(has('new-app'));
  assert.equal(await readFile(file, 'utf8'), feed('old-app'));

  online = false;
  assert.equal(await sync(), 'offline');
  assert.ok(has('new-app'));
  assert.ok(!has('old-app'));

  await rm(file + '.tmp', { recursive: true });
  online = true;
  assert.equal(await sync(), 'github');
  assert.equal(await readFile(file, 'utf8'), feed('new-app'));
});
