const flatpakId = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)(?:\.[A-Za-z_][A-Za-z0-9_-]*)+$/;
const remoteList = ['remotes', '--user', '--columns=name,options'];
const flathubRepo = 'https://dl.flathub.org/repo/flathub.flatpakrepo';
const queryOptions = { timeout: 35000, outputLimit: 1024 * 1024 };

function isFlatpakId(value) {
  return typeof value === 'string' && value.length <= 160 && flatpakId.test(value);
}

function fullRef(value, id) {
  const segments = value?.replace(/^app\//, '').split('/');
  if (segments?.length !== 3 || segments[0] !== id ||
      !segments.slice(1).every(segment => /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(segment))) return null;
  return 'app/' + segments.join('/');
}

function rows(output) {
  return output.split(/\r?\n/).map(line => line.split('\t'));
}

function flathubOptions(output) {
  const remote = rows(output).find(([name]) => name === 'flathub');
  return remote ? (remote[1] || '').split(',') : null;
}

async function prepareFlathub(invoke, onSetup) {
  const remotes = await invoke(remoteList, queryOptions);
  if (remotes.code !== 0) throw new Error('AppSet could not read your Flatpak repositories.');
  const options = flathubOptions(remotes.stdout);
  if (options?.includes('disabled')) throw new Error('Flathub is disabled for this account.');
  if (options) return;
  onSetup();
  const result = await invoke(['remote-add', '--user', '--if-not-exists', '--noninteractive', 'flathub', flathubRepo],
    { timeout: 120000 });
  if (result.code !== 0) {
    const message = result.error || result.stderr?.trim();
    throw new Error('AppSet could not enable Flathub.' + (message ? ' ' + message : ' Check your connection and try again.'));
  }
}

async function scanFlatpak(catalog, invoke, checkUpdates, failureDetails) {
  const records = {};
  const warnings = [];
  if (!invoke) return { records, warnings, ready: false };

  const byPackage = new Map(catalog.filter(app => app.linux).map(app => [app.linux, app.id]));
  const [system, user, remotes] = await Promise.all([
    invoke(['list', '--system', '--app', '--columns=application,version,ref'], queryOptions),
    invoke(['list', '--user', '--app', '--columns=application,version,ref'], queryOptions),
    invoke(remoteList, queryOptions)
  ]);
  for (const [scope, result] of [['system', system], ['user', user]]) {
    if (result.code !== 0) {
      warnings.push(`Flatpak could not read ${scope} apps. ${failureDetails(result)}`);
      continue;
    }
    for (const [id, version, ref] of rows(result.stdout)) {
      const app = byPackage.get(id);
      const reference = fullRef(ref, id);
      if (!app || !reference) continue;
      const prior = records[app];
      if (prior?.scope === scope && prior.ref.endsWith('/stable')) continue;
      records[app] = { source: 'flatpak', scope, ref: reference, version: version || '' };
    }
  }
  const options = remotes.code === 0 && flathubOptions(remotes.stdout);
  const ready = Boolean(options && !options.includes('disabled'));

  const installedByRef = new Map(Object.values(records)
    .filter(record => record.scope === 'user').map(record => [record.ref, record]));
  if (checkUpdates && installedByRef.size) {
    const updates = await invoke(['remote-ls', '--user', '--app', '--updates', '--columns=application,version,ref'], queryOptions);
    if (updates.code !== 0) warnings.push('Flatpak could not check for updates. ' + failureDetails(updates));
    else {
      for (const [id, version, ref] of rows(updates.stdout)) {
        const installed = installedByRef.get(fullRef(ref, id));
        if (installed) installed.latest = version || 'Available';
      }
    }
  }
  return { records, warnings, ready };
}

function flatpakArgs(operation, app, record) {
  const common = ['--user', '--noninteractive', '--assumeyes'];
  if (operation === 'install') return ['install', ...common, '--app', 'flathub', app.linux];
  const verb = operation === 'remove' ? 'uninstall' : 'update';
  const ref = record?.scope === 'user' && fullRef(record.ref, app.linux);
  if (!ref) throw new Error('This Flatpak is outside the current user installation.');
  return [verb, ...common, ref];
}

module.exports = { isFlatpakId, scanFlatpak, flatpakArgs, prepareFlathub };
