const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { chmodSync, mkdirSync, mkdtempSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const source = process.argv[2];
const { platform, findManager, runCommand, runBatch, scanLibrary } = require(path.join(source, 'installer.js'));
const { readProfile, writeProfile } = require(path.join(source, 'profiles.js'));
const { createPrerequisiteSetup } = require(path.join(source, 'prerequisites.js'));

const work = mkdtempSync(path.join(os.tmpdir(), 'appset-flatpak-'));
const repo = path.join(work, 'repo');
const runtimeId = 'org.appset.TestPlatform';
const appId = 'org.videolan.VLC';
const arch = execFileSync('flatpak', ['--default-arch'], { encoding: 'utf8' }).trim();
const runtime = `${runtimeId}/${arch}/stable`;

function command(...args) {
  return execFileSync('flatpak', args, { encoding: 'utf8' }).trim();
}

function exportRuntime() {
  const directory = path.join(work, 'runtime');
  mkdirSync(path.join(directory, 'usr', 'lib'), { recursive: true });
  mkdirSync(path.join(directory, 'files'));
  writeFileSync(path.join(directory, 'usr', 'lib', 'appset-ci-fixture'), 'test runtime\n');
  writeFileSync(path.join(directory, 'metadata'), `[Runtime]\nname=${runtimeId}\nruntime=${runtime}\nsdk=${runtime}\n`);
  command('build-export', '--runtime', repo, directory, 'stable');
}

function exportApp(version) {
  const directory = path.join(work, 'app');
  mkdirSync(path.join(directory, 'files', 'bin'), { recursive: true });
  mkdirSync(path.join(directory, 'export'), { recursive: true });
  const executable = path.join(directory, 'files', 'bin', 'vlc');
  writeFileSync(executable, `#!/bin/sh\necho ${version}\n`);
  chmodSync(executable, 0o755);
  writeFileSync(path.join(directory, 'metadata'), `[Application]\nname=${appId}\nruntime=${runtime}\nsdk=${runtime}\ncommand=vlc\n`);
  command('build-export', repo, directory, 'stable');
}

async function main() {
  assert.equal(platform, 'linux');
  const manager = await findManager();
  assert.ok(manager);
  const invoke = (args, options) => runCommand(manager, args, options);
  const inventory = (checkUpdates = true) => scanLibrary(platform, invoke, { checkUpdates });
  async function batch(operation, ids, expected) {
    const events = [];
    await runBatch(operation, ids, platform, {
      invoke, scan: await inventory(operation === 'update'), emit: event => events.push(event)
    });
    const finished = events.filter(event => ['installed','updated','removed','skipped','present','failed'].includes(event.state));
    assert.deepEqual(finished, expected.map(([id, state]) => ({ id, state,
      detail: state === 'skipped' ? 'Unavailable on this platform.' : undefined })), JSON.stringify(events));
  }

  assert.equal((await inventory(false)).ready, false);
  const messages = [];
  const prepare = createPrerequisiteSetup({
    platform, findManager, run: runCommand, isBusy: () => false, notify: message => messages.push(message)
  });
  assert.deepEqual(await prepare(), { manager });
  assert.equal((await inventory(false)).ready, true);
  assert.equal(command('remotes', '--user', '--columns=url'), 'https://dl.flathub.org/repo/');
  assert.equal(messages.filter(Boolean).length, 1);
  assert.deepEqual(await prepare(true), { manager });
  assert.equal(messages.filter(Boolean).length, 1);
  command('remote-delete', '--user', 'flathub');
  exportRuntime();
  exportApp('1.0');
  // The fixture repo is private to this test user. The app itself uses the configured Flathub remote.
  command('remote-add', '--user', '--no-gpg-verify', 'flathub', repo);

  const windowsSetup = JSON.stringify({ format: 'appset', version: 1, apps: ['vlc', 'powertoys'] });
  const { ids, unknown } = readProfile(windowsSetup);
  assert.deepEqual(unknown, []);
  assert.deepEqual(readProfile(writeProfile(ids)).ids, ['vlc', 'powertoys']);
  assert.equal((await inventory(false)).ready, true);
  await batch('install', ids, [['vlc', 'installed'], ['powertoys', 'skipped']]);
  await batch('install', ['vlc'], [['vlc', 'present']]);
  const first = command('info', '--user', '--show-commit', appId);
  assert.equal((await inventory(false)).records.vlc.scope, 'user');

  exportApp('2.0');
  const available = await inventory();
  assert.deepEqual(available.warnings, []);
  assert.ok(available.records.vlc.latest, JSON.stringify(available));
  await batch('update', ['vlc'], [['vlc', 'updated']]);
  assert.notEqual(command('info', '--user', '--show-commit', appId), first);
  assert.equal((await inventory()).records.vlc.latest, undefined);

  await batch('remove', ['vlc'], [['vlc', 'removed']]);
  assert.equal((await inventory(false)).records.vlc, undefined);
  console.log('Automatic Flathub setup, saved setup, Flatpak installation, duplicate skip, update detection, update, and uninstall verified.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
