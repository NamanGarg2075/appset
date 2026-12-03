const assert = require('node:assert/strict');
const path = require('node:path');

async function main() {
  const source = process.argv[2];
  const { platform, findManager, runCommand } = require(path.join(source, 'installer.js'));
  const { createPrerequisiteSetup } = require(path.join(source, 'prerequisites.js'));
  const before = await findManager();
  const prepare = createPrerequisiteSetup({
    platform, findManager, run: runCommand, isBusy: () => false,
    notify: message => { if (message) console.log(message); }
  });
  const result = await prepare();
  assert.ok(result.manager, result.error);
  if (before) assert.equal(result.manager, before);
  const version = await runCommand(result.manager, ['--version'], { timeout: 15000 });
  assert.equal(version.code, 0, version.stderr);
  console.log(before ? 'The packaged app retained the existing package manager.' : 'The packaged app automatically prepared its package manager.');
  console.log(version.stdout.trim());
}

main().catch(error => { console.error(error); process.exitCode = 1; });
