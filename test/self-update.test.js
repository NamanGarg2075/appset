const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { assetName, platformTarget, selectUpdate, createSelfUpdater } = require('../src/self-update');
const { installAppUpdate } = require('../src/app-update-install');

const content = Buffer.from('appset release payload');
const sha256 = createHash('sha256').update(content).digest('hex');
const version = '1.0.0';
const target = 'ubuntu-arm64';
const manifest = { schema: 1, version, revision: 2, assets: { [target]: { sha256, size: content.length } } };

test('same-version updates use a higher build revision and the right native asset', async () => {
  assert.equal(selectUpdate(manifest, { target, revision: 2 }), null);
  assert.equal(selectUpdate(manifest, { target, revision: 3 }), null);
  assert.equal(selectUpdate(manifest, { target, revision: 1 }).name, 'AppSet-1.0.0-linux-arm64.deb');
  assert.equal(assetName(version, 'fedora-arm64'), 'AppSet-1.0.0-linux-aarch64.rpm');
  assert.equal(assetName(version, 'windows-arm64'), 'AppSet-1.0.0-win-arm64-Setup.exe');
  assert.equal(assetName(version, 'mac-x64'), 'AppSet-1.0.0-mac-x64.dmg');
  assert.throws(() => assetName('../malicious', target));
  assert.throws(() => selectUpdate({ ...manifest, revision: 2.1 }, { target, revision: 1 }));
  assert.equal(await platformTarget('linux', 'arm64', async () => 'ID="fedora"\n'), 'fedora-arm64');
  assert.equal(await platformTarget('linux', 'arm64', async () => 'ID=unknown\n'), undefined);
});

async function setup(t, { contents = content, redirect = 'https://release-assets.githubusercontent.com/staged' } = {}) {
  const cachePath = await mkdtemp(path.join(tmpdir(), 'appset-update-test-'));
  t.after(() => rm(cachePath, { recursive: true, force: true }));
  const states = [];
  const calls = [];
  const installs = [];
  async function request(url) {
    calls.push(url);
    if (url.startsWith('https://raw.githubusercontent.com/')) return Response.json(manifest);
    if (url.startsWith('https://github.com/')) return Response.redirect(redirect);
    return new Response(contents);
  }
  const options = {
    target, revision: 1, cachePath, request, onState: state => states.push(state),
    install: async file => { installs.push(await readFile(file)); return 'restart'; }
  };
  return { options, states, calls, installs, updater: createSelfUpdater(options) };
}

test('background checks download once, preserve verified bytes across restart, and apply only on request', async t => {
  const { options, updater, calls, installs, states } = await setup(t);
  await Promise.all([updater.check(), updater.check()]);
  assert.equal(calls.length, 3);
  assert.equal(updater.state().phase, 'ready');
  assert.deepEqual(installs, []);
  const restarted = createSelfUpdater(options);
  await restarted.check();
  assert.equal(calls.length, 4);
  assert.equal(await restarted.apply(), 'restart');
  assert.deepEqual(installs, [content]);
  assert.ok(states.some(state => state.phase === 'downloading'));
});

test('an unsafe redirect or changed bytes are never applied', async t => {
  for (const input of [{ redirect: 'https://example.invalid/setup.exe' }, { contents: Buffer.alloc(content.length) }]) {
    const { updater, calls, installs } = await setup(t, input);
    await updater.check(true);
    assert.equal(updater.state().phase, 'error');
    await assert.rejects(updater.apply());
    assert.deepEqual(installs, []);
    assert.ok(!calls.includes(input.redirect));
  }
});

test('a cached package is checked again just before installation and can be downloaded again', async t => {
  const { options, updater, installs } = await setup(t);
  await updater.check();
  const file = path.join(options.cachePath, 'revision-2', assetName(version, target));
  await writeFile(file, Buffer.alloc(content.length));
  await assert.rejects(updater.apply(), /integrity/);
  assert.deepEqual(installs, []);
  assert.equal(updater.state().phase, 'error');
  await updater.check(true);
  assert.equal(await updater.apply(), 'restart');
});

test('Linux same-version updates use native packages with OS authorization', async () => {
  const commands = [];
  const run = async (binary, args) => { commands.push([binary, args]); return { code: 0 }; };
  await installAppUpdate('ubuntu-x64', '/cache/app.deb', { run });
  await installAppUpdate('fedora-arm64', '/cache/app.rpm', { run });
  assert.deepEqual(commands, [
    ['/usr/bin/pkexec', ['--disable-internal-agent', '/usr/bin/apt-get', 'install', '--reinstall', '--yes', '/cache/app.deb']],
    ['/usr/bin/pkexec', ['--disable-internal-agent', '/usr/bin/rpm', '--upgrade', '--replacepkgs', '/cache/app.rpm']]
  ]);
  await assert.rejects(installAppUpdate('ubuntu-x64', '/cache/app.deb', { run: async () => ({ code: 126 }) }), /canceled/);
});
