const flatpakId = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)(?:\.[A-Za-z_][A-Za-z0-9_-]*)+$/;
const remoteList = ['remotes', '--user', '--columns=name,options'];
const flathubRepo = 'https://dl.flathub.org/repo/flathub.flatpakrepo';
const legacyFlatpaks = { sublime: 'com.sublimetext.three' };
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
  const result = await invoke(['remote-add', '--user', '--if-not-exists', 'flathub', flathubRepo],
    { timeout: 120000 });
  if (result.code !== 0) {
    const message = result.error || result.stderr?.trim();
    throw new Error('AppSet could not enable Flathub.' + (message ? ' ' + message : ' Check your connection and try again.'));
  }
}

async function flathubAvailability(catalog, invoke) {
  const detected = await invoke(['--default-arch'], { timeout: 5000 });
  const arch = detected.stdout?.trim();
  if (detected.code !== 0 || !/^[a-z0-9_]+$/.test(arch || '')) return null;
  const result = await invoke(['remote-ls', '--user', '--app', `--arch=${arch}`, '--columns=ref', 'flathub'],
    { timeout: 15000, outputLimit: 1024 * 1024 });
  if (result.code !== 0) return null;
  const packages = new Map();
  for (const line of result.stdout.split(/\r?\n/)) {
    const [id, refArch, branch] = line.trim().replace(/^app\//, '').split('/');
    const reference = fullRef(line.trim(), id);
    if (!reference || !isFlatpakId(id) || refArch !== arch) continue;
    if (branch === 'stable' || !packages.has(id)) packages.set(id, reference);
  }
  // An empty or unrecognizable response is insufficient to rule out packages.
  if (!packages.size) return null;
  const refs = Object.fromEntries(catalog.filter(app => packages.has(app.linux))
    .map(app => [app.id, packages.get(app.linux)]));
  return { arch, refs };
}

async function verifyFlatpakInstall(invoke, id, requested) {
  const result = await invoke(['info', '--user', '--show-ref', requested || id], { timeout: 10000 });
  const ref = fullRef(result.stdout?.trim(), id);
  return result.code === 0 && ref && (!requested || ref === requested);
}

async function scanFlatpak(catalog, invoke, { checkUpdates, checkAvailability }, failureDetails) {
  const records = {};
  const warnings = [];
  if (!invoke) return { records, warnings, ready: false };

  const byPackage = new Map(catalog.filter(app => app.linux).map(app => [app.linux, app.id]));
  for (const [app, legacy] of Object.entries(legacyFlatpaks)) byPackage.set(legacy, app);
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
      if (prior?.scope === scope) {
        const priorIsLegacy = prior.ref.split('/')[1] === legacyFlatpaks[app];
        if ((!priorIsLegacy && id === legacyFlatpaks[app]) ||
          (!priorIsLegacy && prior.ref.endsWith('/stable'))) continue;
      }
      records[app] = { source: 'flatpak', scope, ref: reference, version: version || '' };
    }
  }
  const options = remotes.code === 0 && flathubOptions(remotes.stdout);
  const ready = Boolean(options && !options.includes('disabled'));

  const availability = ready && checkAvailability ? flathubAvailability(catalog, invoke) : null;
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
  return { records, warnings, ready, availability: await availability };
}

function flatpakArgs(operation, app, record, installRef) {
  // Flatpak's noninteractive mode also disables download progress.
  const common = ['--user', '--assumeyes'];
  if (operation === 'remove') common.push('--noninteractive');
  if (operation === 'install') return ['install', ...common, '--app', 'flathub', installRef || app.linux];
  const verb = operation === 'remove' ? 'uninstall' : 'update';
  const ref = record?.scope === 'user' &&
    [app.linux, legacyFlatpaks[app.id]].filter(Boolean).map(id => fullRef(record.ref, id)).find(Boolean);
  if (!ref) throw new Error('This Flatpak is outside the current user installation.');
  return [verb, ...common, ref];
}

module.exports = { isFlatpakId, scanFlatpak, flatpakArgs, prepareFlathub, verifyFlatpakInstall };
