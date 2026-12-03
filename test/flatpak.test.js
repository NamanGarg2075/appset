const { test } = require('node:test');
const assert = require('node:assert/strict');
const { scanLibrary, runBatch } = require('../src/installer');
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
  const invoke = async args => { commands.push(args); return response(''); };
  const run = (operation, records) => runBatch(operation, ids, 'linux', {
    invoke, scan: { records, warnings: [] }, emit: event => results.push(event)
  });
  await run('install', {});
  await run('update', { vlc: { scope: 'user', ref, latest: '4' } });
  await run('remove', { vlc: { scope: 'system', ref } });
  await run('remove', { vlc: { scope: 'user', ref } });
  assert.deepEqual(commands.map(([verb, scope, ...args]) => [verb, scope, args.at(-1)]), [
    ['install', '--user', id],
    ['update', '--user', 'app/' + ref],
    ['uninstall', '--user', 'app/' + ref]
  ]);
  assert.equal(results.filter(event => event.id === 'powertoys' && event.state === 'skipped').length, 4);
});
