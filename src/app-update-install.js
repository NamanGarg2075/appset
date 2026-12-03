const { spawn } = require('node:child_process');
// The previous bundle contains app.asar, which must be removed as a file.
const { lstat, mkdir, mkdtemp, realpath, rename, rm } =
  (process.versions.electron ? require('original-fs') : require('node:fs')).promises;
const path = require('node:path');

async function swapMacApp(file, bundle, run) {
  const installed = await realpath(bundle);
  if (path.basename(installed) !== 'AppSet.app' || installed.startsWith('/Volumes/') ||
    installed.includes('/AppTranslocation/')) {
    throw new Error('Move AppSet to Applications before applying an update.');
  }
  const working = await mkdtemp(path.join(path.dirname(installed), '.appset-update-')).catch(() => {
    throw new Error('AppSet cannot update this installation. Use a writable Applications folder or contact your administrator.');
  });
  const mounted = path.join(working, 'disk');
  const candidate = path.join(working, 'AppSet.app');
  const backup = path.join(working, 'Previous.app');
  let attached = false;
  let keepBackup = false;
  async function checked(command, args, message) {
    const result = await run(command, args, { timeout: 120000 });
    if (result.code !== 0) throw new Error(message);
    return result;
  }
  try {
    await mkdir(mounted);
    await checked('/usr/bin/hdiutil', ['attach', '-readonly', '-nobrowse', '-mountpoint', mounted, file],
      'macOS could not open the verified update disk image.');
    attached = true;
    const source = path.join(mounted, 'AppSet.app');
    if (!(await lstat(source)).isDirectory()) throw new Error('The update disk image contains no AppSet application.');
    await checked('/usr/bin/ditto', [source, candidate], 'AppSet could not copy the update.');
    const id = await checked('/usr/bin/plutil',
      ['-extract', 'CFBundleIdentifier', 'raw', path.join(candidate, 'Contents', 'Info.plist')],
      'AppSet could not read the updated application identity.');
    if (id.stdout.trim() !== 'org.appset.desktop') throw new Error('The update contains the wrong application.');
    await checked('/usr/bin/codesign', ['--verify', '--deep', '--strict', candidate],
      'The updated Mac application failed code signature verification.');
    const previousSignature = await checked('/usr/bin/codesign', ['-d', '--verbose=4', installed],
      'AppSet could not verify the identity of this installation.');
    const team = previousSignature.stderr.match(/^TeamIdentifier=([A-Z0-9]{10})$/m)?.[1];
    if (team) {
      await checked('/usr/bin/codesign', ['--verify', '-R', `anchor apple generic and certificate leaf[subject.OU] = "${team}"`, candidate],
        'The updated Mac application has a different publisher.');
    }
    await rename(installed, backup);
    try {
      await rename(candidate, installed);
    } catch (error) {
      try { await rename(backup, installed); }
      catch { keepBackup = true; throw new Error(`AppSet could not restore the previous installation from ${backup}.`); }
      throw error;
    }
  } finally {
    const detached = !attached || (await run('/usr/bin/hdiutil', ['detach', mounted], { timeout: 15000 })
      .catch(() => ({ code: null }))).code === 0;
    if (!keepBackup && detached) await rm(working, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
  return 'restart';
}

function launchWindowsUpdate(file, start = spawn) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = start(file, ['/S', '--updated', '--force-run'], {
      cwd: path.dirname(file), detached: true, stdio: 'ignore', env
    });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve('handoff'); });
  });
}

async function installAppUpdate(target, file, { run, bundle }) {
  if (target.startsWith('mac-')) return swapMacApp(file, bundle, run);
  if (target.startsWith('windows-')) return launchWindowsUpdate(file);
  const args = target.startsWith('ubuntu-')
    ? ['/usr/bin/apt-get', 'install', '--reinstall', '--yes', file]
    : ['/usr/bin/rpm', '--upgrade', '--replacepkgs', file];
  const result = await run('/usr/bin/pkexec', ['--disable-internal-agent', ...args]);
  if (result.code === 126) throw new Error('Update approval was canceled.');
  if (result.code !== 0) throw new Error(result.error || result.stderr?.trim().slice(-1500) ||
    'The system package installer could not apply the update.');
  return 'restart';
}

module.exports = { installAppUpdate, swapMacApp, launchWindowsUpdate };
