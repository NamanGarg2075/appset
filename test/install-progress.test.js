const assert = require('node:assert/strict');
const test = require('node:test');
const { createInstallProgress } = require('../src/install-progress');

test('WinGet reports observed download bytes and switches to the install phase', () => {
  let now = 0;
  const events = [];
  const monitor = createInstallProgress('windows', 'install', event => events.push(event), () => now);
  try {
    now = 3000;
    monitor.output('Downloading https://example.test/setup\r\n\x1b[1m████ 18.5 M');
    assert.equal(events.at(-1).transfer.phase, 'downloading');
    assert.equal(events.at(-1).transfer.elapsed, 3);
    monitor.output('B / 50.0 MB\x1b[0m\r');
    assert.deepEqual(events.at(-1).transfer, {
      phase: 'downloading', bytes: 18.5 * 1024 ** 2, total: 50 * 1024 ** 2,
      percent: 37, component: undefined, components: undefined, elapsed: 3
    });
    monitor.output('Successfully verified installer hash\r\nStarting package install...\r\n');
    assert.equal(events.at(-1).transfer.phase, 'installing');
    assert.equal(events.at(-1).transfer.total, undefined);
  } finally { monitor.finish(); }
});

test('Flatpak rows report the active component and preserve completed progress accuracy', () => {
  const events = [];
  const monitor = createInstallProgress('linux', 'update', event => events.push(event));
  try {
    monitor.output('\x1b[3A\r 1. [✓] Runtime 10.0 MB / 10.0 MB\r\n 2. [/] App 4,1 MB / 20,0 MB\r\nUpdating 2/3… ██ 20%\r');
    const status = events.at(-1).transfer;
    assert.equal(status.phase, 'downloading');
    assert.equal(status.bytes, 4.1e6);
    assert.equal(status.total, 20e6);
    assert.equal(status.component, 2);
    assert.equal(status.components, 3);
    monitor.output('3.     org.example.Runtime       stable     i      flathub      < 4.2 MB\rUpdating 3/3… ██ 9%\r');
    assert.equal(events.at(-1).transfer.component, 3);
    assert.equal(events.at(-1).transfer.bytes, undefined);
    assert.equal(events.at(-1).transfer.total, 4.2e6);
  } finally { monitor.finish(); }
});
