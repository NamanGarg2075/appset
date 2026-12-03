const { spawn } = require('node:child_process');
const { mkdir, readlink, stat, symlink, unlink } = require('node:fs/promises');
const { homedir } = require('node:os');
const path = require('node:path');
const { isFlatpakId } = require('./flatpak');

async function updateFlatpakLauncher(id, installed, {
  dataHome = process.env.XDG_DATA_HOME, dataDirs = process.env.XDG_DATA_DIRS
} = {}) {
  if (!isFlatpakId(id)) return;
  const userData = path.isAbsolute(dataHome || '') ? dataHome : path.join(homedir(), '.local/share');
  const exports = path.join(userData, 'flatpak/exports/share');
  if (installed && (dataDirs || '').split(':').some(directory => path.resolve(directory) === exports)) return;
  const filename = id + '.desktop';
  const original = path.join(exports, 'applications', filename);
  const applications = path.join(userData, 'applications');
  const launcher = path.join(applications, filename);
  try {
    if (installed) {
      if (!(await stat(original)).isFile()) return;
      await mkdir(applications, { recursive: true });
      // Use the export maintained by Flatpak so updates apply to the launcher too.
      await symlink(original, launcher);
    } else if (await readlink(launcher) === original) {
      await unlink(launcher);
    }
  } catch (error) {
    if (!['ENOENT', 'EEXIST', 'EINVAL'].includes(error.code)) throw error;
  }
}

function openFlatpak(manager, record) {
  return new Promise((resolve, reject) => {
    const child = spawn(manager, ['run', `--${record.scope}`, record.ref], {
      stdio: 'ignore', detached: true
    });
    child.unref();
    const opening = setTimeout(resolve, 800);
    child.once('error', error => { clearTimeout(opening); reject(error); });
    child.once('exit', code => {
      clearTimeout(opening);
      if (code === 0) resolve();
      else reject(new Error('Flatpak could not open this app. Check that the desktop session is available.'));
    });
  });
}

module.exports = { updateFlatpakLauncher, openFlatpak };
