const assert = require('node:assert/strict');
const { mkdtemp, rm, stat, writeFile } =
  (process.versions.electron ? require('original-fs') : require('node:fs')).promises;
const path = require('node:path');
const { tmpdir } = require('node:os');

async function main() {
  const [source, target, installer] = process.argv.slice(2);
  const { installAppUpdate } = require(path.join(source, 'app-update-install.js'));
  const { runCommand } = require(path.join(source, 'installer.js'));
  if (target.startsWith('windows-')) {
    assert.equal(await installAppUpdate(target, installer, {}), 'handoff');
    console.log('Started the automatic Windows update with NSIS.');
    return;
  }
  if (!target.startsWith('mac-')) {
    // CI already runs as root in a disposable container. Exercise the real
    // package manager without requiring a desktop authentication agent.
    const run = (command, [option, binary, ...args]) => {
      assert.equal(command, '/usr/bin/pkexec');
      assert.equal(option, '--disable-internal-agent');
      return runCommand(binary, args);
    };
    assert.equal(await installAppUpdate(target, installer, { run }), 'restart');
    console.log('The native package manager reapplied AppSet 1.0.0 successfully.');
    return;
  }
  const work = await mkdtemp(path.join(tmpdir(), 'appset-update-smoke-'));
  const bundle = path.join(work, 'AppSet.app');
  try {
    const original = path.resolve(source, '../../../..');
    const copy = await runCommand('/usr/bin/ditto', [original, bundle], { timeout: 120000 });
    assert.equal(copy.code, 0, copy.stderr);
    const marker = path.join(bundle, 'old-build');
    await writeFile(marker, 'placeholder for the previous build');
    assert.equal(await installAppUpdate(target, installer, { bundle, run: runCommand }), 'restart');
    await assert.rejects(stat(marker), { code: 'ENOENT' });
    const signature = await runCommand('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle], { timeout: 120000 });
    assert.equal(signature.code, 0, signature.stderr);
    console.log('The AppSet 1.0.0 disk image replaced the installed bundle in place.');
  } finally {
    await rm(work, { recursive: true, force: true, maxRetries: 3 });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
