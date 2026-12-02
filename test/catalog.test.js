const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { catalog, createCatalogSync, parseCatalog } = require('../src/catalog-service');
const { writeProfile, readProfile } = require('../src/profiles');

const extra = { id: 'example-app', name: 'Example', mark: 'Ex', category: 'Utilities',
  summary: 'Example catalog app', color: 'blue', mac: 'example', windows: 'Example.App' };
const body = apps => JSON.stringify({ version: 1, apps });

test('validate published package IDs and reject malformed feeds', () => {
  const published = require('../catalog/v1.json');
  assert.equal(parseCatalog(JSON.stringify(published)).length, published.apps.length);
  for (const mac of ['--force', '../example', 'some/tap']) {
    assert.throws(() => parseCatalog(body([{ ...extra, mac }])), /Invalid catalog/);
  }
  assert.throws(() => parseCatalog(body([extra, extra])), /Invalid catalog/);
});

test('refresh adds entries to profiles and preserves validated additions offline', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'appset-catalog-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  assert.ok(!catalog.some(app => app.id === extra.id));
  const sync = createCatalogSync(dir, async () => new Response(body([extra, { ...extra, id: 'firefox' }])));
  assert.equal(await sync(), 'github');
  assert.equal(catalog.find(app => app.id === 'firefox').name, 'Firefox');
  assert.deepEqual(readProfile(writeProfile([extra.id])).ids, [extra.id]);
  const offline = createCatalogSync(dir, async () => { throw new Error('Offline'); });
  assert.equal(await offline(), 'offline');
  assert.ok(catalog.some(app => app.id === extra.id));
});
