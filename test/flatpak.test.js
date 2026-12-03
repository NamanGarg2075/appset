const { test } = require('node:test');
const assert = require('node:assert/strict');
const { scanLibrary, runBatch } = require('../src/installer');
const { mkdtemp, mkdir, readFile, readlink, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { updateFlatpakLauncher } = require('../src/flatpak-launchers');
const { isFlatpakId } = require('../src/flatpak');
const { readProfile, writeProfile } = require('../src/profiles');

const id = 'org.videolan.VLC';
const ref = `${id}/x86_64/stable`;
const response = stdout => ({ code: 0, stdout, stderr: '' });

test('Flatpak IDs cannot be command options or paths', () => {
  for (const name of [id, 'fr.handbrake.ghb', 'org.libreoffice.LibreOffice']) assert.ok(isFlatpakId(name));
  for (const name of ['--all', '../VLC', 'app/org.videolan.VLC/x86_64/stable', '']) assert.equal(isFlatpakId(name), false);
});

test('Flatpak inventory prefers per-user apps and matches updates by full ref', async () => {
  const invoke = async args => {
    if (args[0] === 'remotes') return response('flathub\tuser\n');
    if (args[0] === 'remote-ls') return response(`${id}\t4.0\t${ref}\n${id}\t5.0\t${id}/x86_64/beta\n`);
    if (args[1] === '--system') return response(`${id}\t2.0\t${ref}\n`);
    return response(`${id}\t3.0\t${ref}\n`);
  };
  const tracked = await scanLibrary('linux', invoke);
  assert.equal(tracked.ready, true);
  assert.deepEqual(tracked.records.vlc, { source: 'flatpak', scope: 'user', version: '3.0',
    ref: 'app/' + ref, latest: '4.0' });
});

test('a saved setup reuses stable IDs and Linux actions touch only user Flatpaks', async () => {
  const ids = readProfile(writeProfile(['vlc', 'powertoys'])).ids;
  const commands = [];
  const results = [];
  const invoke = async args => { commands.push(args); return response(args[0] === 'info' ? 'app/' + ref : ''); };
  const run = (operation, records) => runBatch(operation, ids, 'linux', {
    invoke, scan: { records, warnings: [] }, emit: event => results.push(event)
  });
  await run('install', {});
  await run('update', { vlc: { scope: 'user', ref, latest: '4' } });
  await run('remove', { vlc: { scope: 'system', ref } });
  await run('remove', { vlc: { scope: 'user', ref } });
  assert.deepEqual(commands.map(([verb, scope, ...args]) => [verb, scope, args.at(-1)]), [
    ['install', '--user', id],
    ['info', '--user', id],
    ['update', '--user', 'app/' + ref],
    ['uninstall', '--user', 'app/' + ref]
  ]);
  assert.equal(results.filter(event => event.id === 'powertoys' && event.state === 'skipped').length, 4);
});


test('availability checks native architecture, treats a failed query as unknown, and uses the exact ref', async () => {
  const commands = [];
  const vlc = `${id}/aarch64/stable`;
  let offline = false;
  const invoke = async args => {
    commands.push(args);
    if (args[0] === '--default-arch') return response('aarch64\n');
    if (args[0] === 'remotes') return response('flathub\tuser\n');
    if (args[0] === 'remote-ls') return offline ? { code: 1, stdout: '' } :
      response(`com.obsproject.Studio/x86_64/stable\n${id}/aarch64/beta\n${vlc}\n`);
    if (args[0] === 'info') return response('app/' + vlc);
    return response('');
  };
  const scan = await scanLibrary('linux', invoke, { checkAvailability: true });
  assert.deepEqual(scan.availability, { arch: 'aarch64', refs: { vlc: 'app/' + vlc } });
  assert.deepEqual(commands.find(([verb]) => verb === 'remote-ls'),
    ['remote-ls', '--user', '--app', '--arch=aarch64', '--columns=ref', 'flathub']);
  const events = [];
  await runBatch('install', ['obs', 'vlc'], 'linux', { scan, invoke, emit: event => events.push(event) });
  assert.equal(events.find(event => event.id === 'obs').state, 'skipped');
  assert.equal(events.at(-1).state, 'installed');
  assert.deepEqual(commands.find(([verb]) => verb === 'install').slice(-2), ['flathub', 'app/' + vlc]);
  offline = true;
  assert.equal((await scanLibrary('linux', invoke, { checkAvailability: true })).availability, null);
});

test('Flatpak exit status zero is not enough to report an app installed', async () => {
  const events = [];
  await runBatch('install', ['vlc'], 'linux', {
    scan: { records: {}, warnings: [] }, invoke: async () => response(''), emit: event => events.push(event)
  });
  assert.equal(events.at(-1).state, 'failed');
  assert.match(events.at(-1).detail, /could not confirm/);
});

test('an older Sublime Flatpak remains detected and removable after the catalog migration', async () => {
  const old = 'com.sublimetext.three/x86_64/stable';
  const commands = [];
  const invoke = async args => {
    commands.push(args);
    return response(args[0] === 'list' && args[1] === '--user' ? `com.sublimetext.three\t3\t${old}` : '');
  };
  const scan = await scanLibrary('linux', invoke, { checkUpdates: false });
  assert.equal(scan.records.sublime.ref, 'app/' + old);
  await runBatch('remove', ['sublime'], 'linux', { scan, invoke, emit: () => {} });
  assert.equal(commands.at(-1).at(-1), 'app/' + old);
});

test('the launcher fallback exposes Flatpak exports and preserves an existing user shortcut', {
  skip: process.platform === 'win32'
}, async t => {
  const dataHome = await mkdtemp(path.join(tmpdir(), 'appset-launcher-test-'));
  t.after(() => rm(dataHome, { recursive: true, force: true }));
  const dir = path.join(dataHome, 'flatpak/exports/share');
  await mkdir(path.join(dir, 'applications'), { recursive: true });
  const original = path.join(dir, 'applications', id + '.desktop');
  const launcher = path.join(dataHome, 'applications', id + '.desktop');
  await writeFile(original, '[Desktop Entry]\nName=VLC\n');
  await updateFlatpakLauncher(id, true, { dataHome, dataDirs: dir });
  await assert.rejects(readlink(launcher), { code: 'ENOENT' });
  const environment = { dataHome, dataDirs: '/usr/share' };
  await updateFlatpakLauncher(id, true, environment);
  await updateFlatpakLauncher(id, true, environment);
  assert.equal(await readlink(launcher), original);
  await updateFlatpakLauncher(id, false, environment);
  await assert.rejects(readlink(launcher), { code: 'ENOENT' });
  await writeFile(launcher, 'custom shortcut');
  await updateFlatpakLauncher(id, true, environment);
  await updateFlatpakLauncher(id, false, environment);
  assert.equal(await readFile(launcher, 'utf8'), 'custom shortcut');
});
