const assert = require('node:assert/strict');
const { test } = require('node:test');
const { execFileSync } = require('node:child_process');
const { mkdtemp, mkdir, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { updateFlatpakLauncher } = require('../src/flatpak-launchers');

test('GLib discovers the launcher without Flatpak export paths in the desktop session', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'appset-gio-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const id = 'org.videolan.VLC';
  const desktop = path.join(root, 'flatpak/exports/share/applications');
  const config = path.join(root, 'config');
  await mkdir(desktop, { recursive: true });
  await mkdir(config);
  await writeFile(path.join(desktop, id + '.desktop'),
    '[Desktop Entry]\nType=Application\nName=VLC fixture\nExec=/bin/echo VLC\nMimeType=application/x-appset-test;\n');
  await writeFile(path.join(config, 'mimeapps.list'),
    '[Default Applications]\napplication/x-appset-test=' + id + '.desktop;\n');
  const env = { ...process.env, XDG_DATA_HOME: root, XDG_CONFIG_HOME: config, XDG_DATA_DIRS: '/usr/share' };
  const lookup = () => execFileSync('gio', ['mime', 'application/x-appset-test'], {
    env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']
  });
  assert.doesNotMatch(lookup(), /org\.videolan\.VLC\.desktop/);
  const options = { dataHome: root, dataDirs: env.XDG_DATA_DIRS };
  await updateFlatpakLauncher(id, true, options);
  assert.match(lookup(), /Default application.*org\.videolan\.VLC\.desktop/);
  await updateFlatpakLauncher(id, false, options);
  assert.doesNotMatch(lookup(), /org\.videolan\.VLC\.desktop/);
});
