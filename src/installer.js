const { spawn } = require('node:child_process');
const { access, realpath, stat } = require('node:fs/promises');
const path = require('node:path');
const { homedir } = require('node:os');
const { catalog } = require('./catalog-service');
const { validateIds } = require('./profiles');
const { scanFlatpak, flatpakArgs, verifyFlatpakInstall } = require('./flatpak');
const { createInstallProgress } = require('./install-progress');
const { windowsTerminal, linuxTerminal } = require('./install-terminal');

const platform = { darwin: 'mac', win32: 'windows', linux: 'linux' }[process.platform];
const managerNames = { mac: 'Homebrew', windows: 'WinGet', linux: 'Flatpak' };
const macBrew = {
  '/opt/homebrew/bin/brew': '-arm64',
  '/usr/local/bin/brew': '-x86_64'
};
const noWindowsMatch = 0x8A150014;
const noWindowsUpgrade = 0x8A15002B;

function runCommand(file, args, { onOutput, timeout, signal, terminal, outputLimit = 8192 } = {}) {
  if (terminal && platform === 'windows' && !timeout && !signal) {
    return windowsTerminal(file, args, onOutput, outputLimit)
      .then(result => result || runCommand(file, args, { onOutput, outputLimit }));
  }
  const console = terminal && platform === 'linux' ? linuxTerminal(file, args) : null;
  return new Promise(resolve => {
    const architecture = platform === 'mac' && macBrew[file];
    // An Intel build running through Rosetta must still launch Apple Silicon Homebrew natively.
    const executable = console?.file || (architecture ? '/usr/bin/arch' : file);
    const commandArgs = console?.args || (architecture ? [architecture, file, ...args] : args);
    const child = spawn(executable, commandArgs, {
      cwd: path.dirname(file),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      detached: Boolean(architecture && (timeout || signal)),
      env: process.platform === 'darwin'
        ? { ...process.env, PATH: `${path.dirname(file)}:/usr/bin:/bin:/usr/sbin:/sbin`, HOMEBREW_NO_AUTO_UPDATE: '1', NONINTERACTIVE: '1' }
        : console?.env || process.env
    });
    let error;
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const stop = () => {
      timedOut = true;
      if (architecture && child.pid) {
        try { process.kill(-child.pid, 'SIGKILL'); } catch {}
      } else {
        child.kill();
      }
    };
    const timer = timeout && setTimeout(stop, timeout);
    if (signal?.aborted) stop();
    else signal?.addEventListener('abort', stop, { once: true });
    child.stdout.setEncoding('utf8').on('data', chunk => {
      stdout = (stdout + chunk).slice(-outputLimit);
      onOutput?.(chunk);
    });
    child.stderr.setEncoding('utf8').on('data', chunk => {
      stderr = (stderr + chunk).slice(-outputLimit);
      onOutput?.(chunk);
    });
    child.on('error', failure => { error = failure.message; });
    child.on('close', (code, exitSignal) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      resolve({ code, signal: exitSignal, error: timedOut ? 'The package manager timed out. Retry to continue.' : error, stdout, stderr });
    });
  });
}

async function findManager() {
  const windowsAlias = process.env.LOCALAPPDATA &&
    path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WindowsApps', 'winget.exe');
  const candidates = platform === 'mac'
    ? Object.keys(macBrew)
    : [platform === 'linux' ? '/usr/bin/flatpak' : windowsAlias];
  for (const file of candidates.filter(Boolean)) {
    if (!path.isAbsolute(file)) continue;
    try {
      // Windows execution aliases are reparse points. Test them by starting WinGet.
      if (platform === 'mac') await access(file);
      const version = await runCommand(file, ['--version'], { timeout: 10000 });
      if (version.code === 0) return file;
    } catch {
      // Try the other standard Homebrew location.
    }
  }
  return null;
}

function cleanOutput(value) {
  return value.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '')
    .trim();
}

function failureDetails(result) {
  const output = cleanOutput(result.stderr || result.stdout).slice(-2500);
  const code = result.code === null ? result.signal || 'unavailable'
    : platform === 'windows' ? `0x${(result.code >>> 0).toString(16).toUpperCase()}`
    : String(result.code);
  return [result.error || `Exit status: ${code}`, output].filter(Boolean).join('\n');
}

const macDirectories = ['/Applications', path.join(homedir(), 'Applications')];

async function locateMacApplication(app, directories = macDirectories) {
  if (!app.macBundle) return null;
  const editions = [[app.macBundle, null], ...Object.entries(app.macBundleAliases ?? {})];
  for (const directory of directories) {
    for (const [name, expectedId] of editions) {
      const bundle = path.join(directory, name);
      const plist = path.join(bundle, 'Contents', 'Info.plist');
      try {
        // Only manage bundles directly inside Applications, including when a lookalike is a symlink.
        if (await realpath(bundle) !== path.join(await realpath(directory), name)) continue;
        await access(plist);
      } catch {
        continue;
      }
      const field = async key => {
        const result = await runCommand('/usr/bin/plutil', ['-extract', key, 'raw', plist], { timeout: 3000 });
        return result.code === 0 ? result.stdout.trim() : '';
      };
      if (expectedId && await field('CFBundleIdentifier') !== expectedId) continue;
      let store = false;
      try {
        await access(path.join(bundle, 'Contents', '_MASReceipt', 'receipt'));
        store = true;
      } catch {}
      return { bundle, version: await field('CFBundleShortVersionString') || await field('CFBundleVersion'),
        source: store || expectedId ? 'store' : 'direct' };
    }
  }
  return null;
}

async function findMacApplication(app, directories) {
  return Boolean(await locateMacApplication(app, directories));
}

const windowsOptions = ['--source', 'winget', '--accept-source-agreements', '--disable-interactivity'];

function parseWinGet(output, upgradeList = false) {
  const packages = new Map();
  // WinGet pads the Name, ID, and version columns. Match complete catalog IDs,
  // independent of the language used for the headings.
  for (const line of cleanOutput(output).split(/[\r\n]/)) {
    for (const app of catalog) {
      if (!app.windows) continue;
      const index = line.toLowerCase().lastIndexOf(app.windows.toLowerCase());
      if (index < 1 || !/\s$/.test(line.slice(0, index))) continue;
      const afterId = line.slice(index + app.windows.length);
      if (!/^\s+\S/.test(afterId)) continue;
      const [version, next] = afterId.trim().split(/\s+/);
      packages.set(app.id, {
        version: version ?? '',
        ...(upgradeList && next && next.toLowerCase() !== 'winget' ? { latest: next } : {})
      });
    }
  }
  return packages;
}

function succeeded(result) {
  return result.code === 0 || (result.code >>> 0) === noWindowsMatch;
}

async function scanLibrary(target, invoke, { locate = locateMacApplication, checkUpdates = true, checkAvailability = false } = {}) {
  if (target === 'linux') return scanFlatpak(catalog, invoke, { checkUpdates, checkAvailability }, failureDetails);
  const records = {};
  const warnings = [];
  if (target === 'mac') {
    const local = await Promise.all(catalog.filter(app => app.mac).map(async app => [app.id, await locate(app)]));
    for (const [id, record] of local) if (record) records[id] = record;
    if (!invoke) return { records, warnings };
    const installed = await invoke(['list', '--cask', '--versions'], { timeout: 18000, outputLimit: 262144 });
    if (installed.code !== 0) {
      warnings.push('Homebrew could not read its installed apps. ' + failureDetails(installed));
      return { records, warnings };
    }
    const tracked = new Map(installed.stdout.trim().split(/\r?\n/).map(line => line.trim().split(/\s+/, 2)));
    for (const app of catalog) {
      if (!tracked.has(app.mac) || records[app.id]?.source === 'store') continue;
      records[app.id] = { ...records[app.id], version: tracked.get(app.mac) || records[app.id]?.version || '', source: 'brew' };
    }
    if (checkUpdates && Object.values(records).some(record => record.source === 'brew')) {
      const outdated = await invoke(['outdated', '--cask', '--greedy-auto-updates', '--json=v2'],
        { timeout: 35000, outputLimit: 524288 });
      try {
        if (outdated.code !== 0) throw new Error(failureDetails(outdated));
        for (const item of JSON.parse(outdated.stdout).casks) {
          const app = catalog.find(entry => entry.mac === item.name);
          if (app && records[app.id]?.source === 'brew' && item.current_version) {
            records[app.id].latest = String(item.current_version);
          }
        }
      } catch (error) {
        warnings.push('Homebrew could not check for updates. ' + error.message);
      }
    }
  } else if (target === 'windows' && invoke) {
    const listOptions = { timeout: 35000, outputLimit: 524288 };
    const installed = await invoke(['list', ...windowsOptions], listOptions);
    if (succeeded(installed)) {
      for (const [id, record] of parseWinGet(installed.stdout)) records[id] = { ...record, source: 'winget' };
    } else {
      warnings.push('WinGet could not read its installed apps. ' + failureDetails(installed));
    }
    if (checkUpdates) {
      const outdated = await invoke(['list', '--upgrade-available', ...windowsOptions], listOptions);
      if (succeeded(outdated)) {
        for (const [id, record] of parseWinGet(outdated.stdout, true)) records[id] = { ...record, source: 'winget' };
      } else {
        warnings.push('WinGet could not check for updates. ' + failureDetails(outdated));
      }
    }
  }
  return { records, warnings };
}

async function fetchCask(id, invoke, progress) {
  const cache = await invoke(['--cache', '--cask', id], { timeout: 18000 });
  const cacheFile = cache.stdout.trim();
  const started = Date.now();
  const stalled = new AbortController();
  let lastBytes;
  let lastChange = started;
  let reading = false;
  let active = true;
  const timer = setInterval(async () => {
    if (reading) return;
    reading = true;
    let bytes = 0;
    let cached = false;
    if (cache.code === 0 && path.isAbsolute(cacheFile)) {
      try {
        bytes = (await stat(cacheFile + '.incomplete')).size;
      } catch {
        try {
          bytes = (await stat(cacheFile)).size;
          cached = true;
        } catch {}
      }
    }
    if (!active) return;
    if (lastBytes !== bytes) {
      lastBytes = bytes;
      lastChange = Date.now();
    }
    if (cache.code === 0 && path.isAbsolute(cacheFile) && Date.now() - lastChange > 120000) stalled.abort();
    progress({ bytes, cached, elapsed: Math.floor((Date.now() - started) / 1000) });
    reading = false;
  }, 1000);
  try {
    return await invoke(['fetch', '--cask', '--retry', id], {
      timeout: 20 * 60 * 1000, signal: stalled.signal, onOutput: output => progress({ output })
    });
  } finally {
    active = false;
    clearInterval(timer);
  }
}

function explainFailure(result) {
  const detail = failureDetails(result);
  if (/checksum mismatch|sha-?256 mismatch/i.test(detail)) {
    return 'The download did not match the published checksum. Try again after the package source is refreshed.\n' + detail;
  }
  if (/curl: \((5|6|7|18|28|35|52|55|56)\)/i.test(detail)) {
    return 'The server connection was interrupted. Retry to resume or download again.\n' + detail;
  }
  return detail;
}

async function runBatch(operation, ids, target, { invoke, scan, emit, trash, updateLauncher, locate = locateMacApplication }) {
  const selection = validateIds(ids);
  if (selection.unknown.length || !selection.ids.length) throw new Error('Choose apps from the catalog.');
  const catalogById = new Map(catalog.map(app => [app.id, app]));
  const { records, warnings, availability } = scan;
  if (operation === 'remove' && warnings.length) throw new Error('Refresh the library before removing apps. ' + warnings[0]);

  const tasks = selection.ids.map(id => ({ id, app: catalogById.get(id), record: records[id] }));
  const downloads = new Map();
  const downloadable = tasks.filter(({ app, record }) => target === 'mac' && invoke && app.mac &&
    ((operation === 'install' && !record) || (operation === 'update' && record?.source === 'brew' && record.latest)));
  function startDownload(task) {
    const { id, app } = task;
    emit({ id, state: 'downloading' });
    const send = update => {
      if (update.output) update.output = cleanOutput(update.output).slice(-1500);
      emit({ id, ...update });
    };
    downloads.set(id, fetchCask(app.mac, invoke, send).then(result => {
      if (result.code === 0) emit({ id, state: 'ready' });
      return result;
    }).catch(error => ({ code: null, error: error.message, stdout: '', stderr: '' })));
  }
  let nextDownload = Math.min(2, downloadable.length);
  downloadable.slice(0, nextDownload).forEach(startDownload);

  for (const { id, app, record } of tasks) {
    const send = (state, detail) => emit({ id, state, detail });
    if (!app[target]) { send('skipped', 'Unavailable on this platform.'); continue; }
    if (target === 'linux' && operation !== 'install' && record?.scope === 'system') {
      send('skipped', 'This Flatpak is installed system-wide.'); continue;
    }
    if (operation === 'install' && record) { send('present'); continue; }
    const installRef = operation === 'install' && availability?.refs[id];
    if (target === 'linux' && operation === 'install' && availability && !installRef) {
      send('skipped', 'Flathub has no build for this architecture.');
      continue;
    }
    if (operation === 'update' && !record?.latest) { send('skipped', 'No package manager update available.'); continue; }
    if (operation === 'remove' && !record) { send('skipped', 'The app is no longer installed.'); continue; }
    const download = downloads.get(id);
    try {
      if (download) {
        const result = await download;
        if (nextDownload < downloadable.length) startDownload(downloadable[nextDownload++]);
        if (result.code !== 0) { send('failed', explainFailure(result)); continue; }
      }
      let monitor;
      const onOutput = chunk => {
        const text = target === 'linux' ? chunk.replace(/(?:lseek error in child setup)+/g, '') : chunk;
        if (monitor) { monitor.output(text); return; }
        const output = cleanOutput(text).slice(-1500);
        if (output) emit({ id, output });
      };
      if (operation === 'remove' && target === 'mac' && record.bundle && record.source !== 'brew') {
        const current = await locate(app);
        if (!current || current.bundle !== record.bundle || current.source !== record.source) {
          send('skipped', 'The application changed since it was selected. Refresh the library.');
          continue;
        }
        send('removing');
        await trash(current.bundle);
        send('removed');
        continue;
      }
      if (!invoke) { send('failed', 'The package manager is unavailable.'); continue; }
      let args;
      if (target === 'linux') {
        args = flatpakArgs(operation, app, record, installRef);
      } else if (target === 'mac') {
        args = {
          install: ['install', '--cask', app.mac],
          update: ['upgrade', '--cask', '--greedy-auto-updates', app.mac],
          remove: ['uninstall', '--cask', app.mac]
        }[operation];
      } else {
        const verb = { install: 'install', update: 'upgrade', remove: 'uninstall' }[operation];
        args = [verb, '--id', app.windows, '--exact', ...windowsOptions, '--silent'];
        if (operation === 'install') args.push('--no-upgrade');
      }
      const terminal = operation !== 'remove' && (target === 'windows' || target === 'linux');
      if (terminal) monitor = createInstallProgress(target, operation, update => emit({ id, ...update }));
      else send({ install: 'installing', update: 'updating', remove: 'removing' }[operation]);
      let result;
      try { result = await invoke(args, { onOutput, terminal }); }
      finally { monitor?.finish(); }
      if (result.code === 0) {
        if (target === 'linux') {
          if (operation === 'install' && !await verifyFlatpakInstall(invoke, app.linux, installRef)) {
            send('failed', 'Flatpak finished, but AppSet could not confirm the app is installed.');
            continue;
          }
          if ((result.stderr?.includes('lseek error in child setup') || result.stdout?.includes('lseek error in child setup'))) {
            emit({ id, output: 'Flatpak reported a seek warning and completed the operation.' });
          }
          const packageId = record?.ref?.split('/')[1] || app.linux;
          try { await updateLauncher?.(packageId, operation !== 'remove'); }
          catch { emit({ id, output: 'The desktop launcher could not be updated. Use Open in AppSet.' }); }
        }
        send({ install: 'installed', update: 'updated', remove: 'removed' }[operation]);
      } else if (target === 'windows' && operation !== 'remove' && (result.code >>> 0) === noWindowsUpgrade) {
        send(operation === 'install' ? 'present' : 'skipped');
      } else send('failed', explainFailure(result));
    } catch (error) {
      send('failed', error.message);
    }
  }
}

module.exports = { platform, managerNames, runCommand, findManager, findMacApplication, locateMacApplication,
  scanLibrary, parseWinGet, runBatch };
