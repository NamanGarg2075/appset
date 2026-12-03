const assert = require('node:assert/strict');
const path = require('node:path');

async function main() {
  const [source, downloadDir] = process.argv.slice(2);
  const { findManager, runCommand } = require(path.join(source, 'installer.js'));
  const { createInstallProgress } = require(path.join(source, 'install-progress.js'));
  const manager = await findManager();
  assert.ok(manager);
  const bundled = require(path.join(process.resourcesPath, 'node-pty'));
  assert.equal(typeof bundled.spawn, 'function');
  let measured;
  const monitor = createInstallProgress('windows', 'install', ({ transfer }) => {
    if (transfer?.bytes > 0 && transfer?.total > 0) measured = transfer;
  });
  try {
    const result = await runCommand(manager, [
      'download', '--id', '7zip.7zip', '--exact', '--source', 'winget',
      '--accept-source-agreements', '--accept-package-agreements', '--disable-interactivity',
      '--download-directory', downloadDir
    ], { terminal: true, onOutput: monitor.output });
    assert.equal(result.code, 0, result.stderr || result.stdout);
    assert.ok(measured, 'WinGet did not report download bytes. ' + result.stdout);
    console.log(`WinGet reported ${measured.bytes} of ${measured.total} bytes.`);
  } finally { monitor.finish(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
