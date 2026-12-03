const test = require('node:test');
const assert = require('node:assert/strict');
const { createPrerequisiteSetup } = require('../src/prerequisites');

function testSetup(remote) {
  const calls = [];
  const messages = [];
  const manager = '/usr/bin/flatpak';
  let connected = true;
  const prepare = createPrerequisiteSetup({
    platform: 'linux',
    findManager: async () => manager,
    isBusy: () => false,
    notify: message => messages.push(message),
    run: async (executable, args) => {
      assert.equal(executable, manager);
      calls.push(args);
      if (args[0] === 'remotes') return { code: 0, stdout: remote };
      if (!connected) return { code: 1, stderr: 'Offline' };
      remote = 'flathub\tuser';
      return { code: 0 };
    }
  });
  return { prepare, calls, messages, manager, disconnect: () => { connected = false; },
    reconnect: () => { connected = true; } };
}

test('first launch automatically adds Flathub once for the user, including concurrent requests', async () => {
  const { prepare, calls, messages, manager } = testSetup('');
  assert.deepEqual(await Promise.all([prepare(), prepare()]), [{ manager }, { manager }]);
  assert.deepEqual(calls[1], ['remote-add', '--user', '--if-not-exists', '--noninteractive', 'flathub',
    'https://dl.flathub.org/repo/flathub.flatpakrepo']);
  await prepare(true);
  assert.equal(calls.filter(([command]) => command === 'remote-add').length, 1);
  assert.equal(messages.filter(Boolean).length, 1);
});

test('a failed remote download keeps Flatpak usable and can be retried explicitly', async () => {
  const { prepare, calls, manager, disconnect, reconnect } = testSetup('');
  disconnect();
  const first = await prepare();
  assert.equal(first.manager, manager);
  assert.match(first.error, /Offline/);
  assert.deepEqual(await prepare(), first);
  reconnect();
  assert.deepEqual(await prepare(true), { manager });
  assert.equal(calls.filter(([command]) => command === 'remote-add').length, 2);
});

test('automatic setup respects a Flathub remote that the user disabled', async () => {
  const { prepare, calls } = testSetup('flathub\tuser,disabled');
  assert.match((await prepare()).error, /disabled/);
  assert.equal(calls.length, 1);
});

test('healthy Homebrew and WinGet skip provisioning', async () => {
  for (const platform of ['mac', 'windows']) {
    const prepare = createPrerequisiteSetup({
      platform, isBusy: () => false, findManager: async () => 'existing-manager',
      run: () => assert.fail('Setup should not alter an existing package manager'),
      notify: () => {}
    });
    assert.deepEqual(await prepare(), { manager: 'existing-manager' });
  }
});
