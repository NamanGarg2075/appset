const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readProfile, writeProfile } = require('../src/profiles');
const { runBatch, scanLibrary, parseWinGet } = require('../src/installer');

function output(code = 0, stdout = '', stderr = '') {
  return { code, stdout, stderr };
}

test('one profile round-trips selections for both operating systems', () => {
  const profile = writeProfile(['firefox', 'powertoys', 'keka', 'firefox']);
  assert.deepEqual(readProfile(profile), { ids: ['firefox', 'powertoys', 'keka'], unknown: [] });
});

test('profiles reject malformed IDs and never pass unrecognized IDs to installers', async () => {
  assert.throws(() => readProfile('{"format":"appset","version":1,"apps":["--command"]}'), /invalid app list/);
  const profile = '{"format":"appset","version":1,"apps":["firefox","future-app"]}';
  assert.deepEqual(readProfile(profile), { ids: ['firefox'], unknown: ['future-app'] });
  await assert.rejects(runBatch('install', ['future-app'], 'mac', { invoke: () => assert.fail() }), /catalog/);
});

test('macOS downloads overlap, failed downloads get a useful error, and installs stay sequential', async () => {
  const commands = [];
  const updates = [];
  let pendingFetch = 0;
  let peak = 0;
  let installing = 0;
  const invoke = async (args, options) => {
    commands.push(args);
    if (args[0] === '--cache') return output();
    if (args[0] === 'fetch') {
      assert.ok(args.includes('--retry'));
      peak = Math.max(peak, ++pendingFetch);
      await new Promise(resolve => setTimeout(resolve, 8));
      pendingFetch--;
      return args.at(-1) === 'vlc' ? output(1, '', 'curl: (56) Connection reset') : output();
    }
    assert.equal(++installing, 1);
    options.onOutput('Installing');
    await new Promise(resolve => setTimeout(resolve, 5));
    installing--;
    return output();
  };
  await runBatch('install', ['firefox', 'powertoys', 'vlc', 'obsidian', 'obs'], 'mac', {
    invoke, scan: { records: { firefox: { source: 'direct' } }, warnings: [] },
    emit: update => updates.push(update)
  });
  assert.equal(peak, 2);
  assert.deepEqual(commands.filter(args => args[0] === 'install').map(args => args.at(-1)), ['obsidian', 'obs']);
  assert.match(updates.find(update => update.id === 'vlc' && update.state === 'failed').detail, /connection was interrupted/);
  assert.equal(updates.find(update => update.id === 'firefox').state, 'present');
  assert.equal(updates.find(update => update.id === 'powertoys').state, 'skipped');
});

test('macOS inventory preserves App Store ownership and uses Homebrew update metadata', async () => {
  const invoke = async args => args[0] === 'list'
    ? output(0, 'notion 7.0\ntelegram-desktop 5.0\n')
    : output(0, JSON.stringify({ casks: [
      { name: 'notion', current_version: '8.0' },
      { name: 'telegram-desktop', current_version: '6.0' }
    ] }));
  const locate = async app => app.id === 'telegram'
    ? { bundle: '/Applications/Telegram.app', version: '13', source: 'store' } : null;
  const scan = await scanLibrary('mac', invoke, { locate });
  assert.deepEqual(scan.records.notion, { source: 'brew', version: '7.0', latest: '8.0' });
  assert.equal(scan.records.telegram.source, 'store');
  assert.equal(scan.records.telegram.latest, undefined);
  const trashed = [];
  const commands = [];
  const result = [];
  await runBatch('remove', ['telegram', 'notion', 'firefox'], 'mac', {
    scan, locate, trash: async bundle => { trashed.push(bundle); },
    invoke: async args => { commands.push(args); return output(); },
    emit: update => result.push(update.state)
  });
  assert.deepEqual(trashed, ['/Applications/Telegram.app']);
  assert.deepEqual(commands, [['uninstall', '--cask', 'notion']]);
  assert.deepEqual(result, ['removing', 'removed', 'removing', 'removed', 'skipped']);
});

test('Windows inventory recognizes exact IDs and batch actions target selected versions safely', async () => {
  const listed = 'Spotify Spotify.Spotify 1.0    2.0    winget\nVideoLAN unrelated.VideoLAN.VLC 4.0    winget';
  assert.deepEqual([...parseWinGet(listed, true)], [['spotify', { version: '1.0', latest: '2.0' }]]);
  const scan = { records: { spotify: { version: '1.0', latest: '2.0', source: 'winget' } }, warnings: [] };
  const calls = [];
  for (const operation of ['update', 'remove']) {
    await runBatch(operation, ['spotify', 'vlc'], 'windows', {
      scan, invoke: async args => { calls.push(args); return output(); }, emit: () => {}
    });
  }
  assert.deepEqual(calls.map(args => args.slice(0, 4)), [
    ['upgrade', '--id', 'Spotify.Spotify', '--exact'],
    ['uninstall', '--id', 'Spotify.Spotify', '--exact']
  ]);
});

test('macOS recognizes the App Store edition of Telegram by bundle identifier', { skip: process.platform !== 'darwin' }, async t => {
  const { mkdir, mkdtemp, rm, writeFile } = require('node:fs/promises');
  const { tmpdir } = require('node:os');
  const { join } = require('node:path');
  const { findMacApplication } = require('../src/installer');
  const telegram = require('../src/catalog.json').find(app => app.id === 'telegram');
  const directory = await mkdtemp(join(tmpdir(), 'appset-telegram-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const bundle = join(directory, 'Telegram.app', 'Contents');
  await mkdir(bundle, { recursive: true });
  const plist = join(bundle, 'Info.plist');
  const writeIdentifier = identifier => writeFile(plist,
    `<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${identifier}</string></dict></plist>`);

  await writeIdentifier('org.example.OtherApp');
  assert.equal(await findMacApplication(telegram, [directory]), false);
  await writeIdentifier('ru.keepcoder.Telegram');
  assert.equal(await findMacApplication(telegram, [directory]), true);
  const updates = [];
  await runBatch('install', ['telegram'], 'mac', {
    scan: { records: { telegram: { source: 'store' } }, warnings: [] },
    invoke: () => assert.fail('Telegram should not invoke Homebrew'),
    emit: update => updates.push(update)
  });
  assert.deepEqual(updates.map(update => update.state), ['present']);
});
