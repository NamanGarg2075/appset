const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, readFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { catalog, createCatalogSync, parseCatalog } = require('../src/catalog-service');
const { writeProfile, readProfile } = require('../src/profiles');

const extra = { id: 'example-app', name: 'Example', mark: 'Ex', category: 'Utilities',
  summary: 'Example catalog app', color: 'blue', mac: 'example', windows: 'Example.App' };
const body = apps => JSON.stringify({ version: 1, apps });

test('the published catalog passes the download parser with its original formatting', async () => {
  const text = await readFile(path.join(__dirname, '../catalog/v1.json'), 'utf8');
  assert.equal(parseCatalog(text).length, JSON.parse(text).apps.length);
});

test('the catalog size limit counts UTF-8 bytes including whitespace', () => {
  const text = body([{ ...extra, name: 'Café' }]);
  const atLimit = text + ' '.repeat(256 * 1024 - Buffer.byteLength(text));
  assert.equal(parseCatalog(atLimit).length, 1);
  assert.throws(() => parseCatalog(atLimit + '\n'), /size limit/);
});

test('catalog errors identify the invalid field and its position', () => {
  const second = { ...extra, id: 'second' };
  for (const [field, value] of Object.entries({
    id: 'Uppercase', name: ' ', mark: 'ABCDE', color: 'pink', category: null,
    summary: 'x'.repeat(151), windows: 'App', linux: 'org.example'
  })) {
    assert.throws(() => parseCatalog(body([extra, { ...second, [field]: value }])),
      error => error.message.includes(`apps[1].${field}`));
  }
  for (const mac of ['--force', '../example', 'some/tap']) {
    assert.throws(() => parseCatalog(body([{ ...extra, mac }])), /apps\[0\]\.mac/);
  }
  assert.throws(() => parseCatalog(body([extra, extra])), /apps\[1\]\.id.*apps\[0\]\.id/);
  assert.throws(() => parseCatalog(body([{ ...extra, mac: undefined, windows: undefined }])),
    /apps\[0\].*package ID/);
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
