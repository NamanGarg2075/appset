const $ = id => document.getElementById(id);
const ui = window.appset;
const storageKey = 'appset-selection-v1';
const views = [
  ['all', 'All Apps', '▦', 'blue'],
  ['selected', 'Selected', '✓', 'violet'],
  ['installed', 'Installed', '▣', 'green'],
  ['updates', 'Updates', '↑', 'orange'],
  ['attention', 'Needs Attention', '!', 'red']
];
const categoryColors = ['blue', 'green', 'violet', 'orange', 'gold', 'slate'];
const operations = { install: 'Install', update: 'Update', remove: 'Uninstall' };
const states = {
  queued: 'Queued', preparing: 'Preparing', downloading: 'Downloading', ready: 'Download ready', installing: 'Installing',
  updating: 'Updating', removing: 'Uninstalling', installed: 'Installed', updated: 'Updated', removed: 'Uninstalled',
  present: 'Already installed', skipped: 'Skipped', failed: 'Failed'
};
const finishedStates = new Set(['installed', 'updated', 'removed', 'present', 'skipped', 'failed']);
const osNames = { mac: 'macOS', windows: 'Windows', linux: 'Linux' };

let catalog = [];
let config = {};
let records = {};
let availability;
let appUpdate;
let catalogSource;
let previousSelection;
let selection = new Set();
let managerReady = null;
let setupProgress = '';
let activeView = 'all';
let busy = false;
let scanning = false;
let dialogOpen = false;
let matching = [];
let batchOperation;
let updates = new Map();

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function button(text, className, action) {
  const node = el('button', className, text);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}
function tell(message = '', error = false) {
  const notice = $('notice');
  notice.hidden = !message;
  notice.classList.toggle('error', error);
  notice.textContent = message;
}
function unavailable(app) {
  return config.platform === 'linux' && availability && !availability.refs[app.id] && !records[app.id];
}
function can(app, operation) {
  if (!app[config.platform]) return false;
  if (operation === 'install') return managerReady === true && !records[app.id] && !unavailable(app);
  if (operation === 'update') return (config.platform === 'linux' || managerReady === true) && Boolean(records[app.id]?.latest) && records[app.id].scope !== 'system';
  return Boolean(records[app.id]) && records[app.id].scope !== 'system';
}
function matches(app, view) {
  if (view === 'all') return true;
  if (view === 'selected') return selection.has(app.id);
  if (view === 'installed') return Boolean(records[app.id]);
  if (view === 'updates') return Boolean(records[app.id]?.latest);
  if (view === 'attention') return updates.get(app.id)?.state === 'failed';
  return app.category === view;
}
function saveSelection() {
  try { localStorage.setItem(storageKey, JSON.stringify([...selection])); } catch {}
}
function changeSelection(change) {
  if (scanning && previousSelection) return;
  change();
  saveSelection();
  render();
}
function viewButton(view, title, glyph, color) {
  const count = catalog.filter(app => matches(app, view)).length;
  const item = button('', 'nav-item', () => {
    activeView = view;
    $('table-scroll')?.scrollTo(0, 0);
    render();
    document.querySelector('[aria-current="page"]').focus();
  });
  if (view === activeView) item.setAttribute('aria-current', 'page');
  const icon = el('span', 'nav-icon ' + color, glyph);
  icon.setAttribute('aria-hidden', 'true');
  item.append(icon, el('span', 'nav-label', title), el('span', 'nav-count', count));
  return item;
}
function renderNavigation() {
  $('views').replaceChildren(...views.map(view => viewButton(...view)));
  const categories = [...new Set(catalog.map(app => app.category))].sort();
  $('categories').replaceChildren(...categories.map((category, index) =>
    viewButton(category, category, '•', categoryColors[index % categoryColors.length])));
  $('view-title').textContent = views.find(([key]) => key === activeView)?.[1] ?? activeView;
}
function stateCell(app) {
  const cell = el('td', 'status-cell');
  const record = records[app.id];
  const progress = updates.get(app.id);
  let text = 'Available';
  let variant = 'neutral';
  let detail = '';
  if (!app[config.platform]) {
    text = Object.entries(osNames).filter(([target]) => app[target]).map(([, os]) => os).join(' / ') + ' only';
  } else if (record?.latest) {
    text = 'Update available';
    variant = 'amber';
  } else if (record) {
    text = 'Installed';
    variant = 'green';
    if (record.scope === 'system') detail = 'System-wide Flatpak';
    if (record.source === 'store') detail = 'Mac App Store';
    if (record.source === 'direct') detail = 'Vendor-managed updates';
  } else if (unavailable(app)) {
    const arch = { aarch64: 'ARM64', x86_64: 'x64' }[availability.arch] ?? availability.arch;
    text = 'Unavailable';
    detail = `No ${arch} build on Flathub`;
  } else if (scanning) {
    text = 'Checking…';
  }
  if (progress && (!finishedStates.has(progress.state) || (progress.state === 'failed' && !unavailable(app)))) {
    text = states[progress.state];
    variant = progress.state === 'failed' ? 'red' : 'blue';
    detail = '';
  }
  const label = el('span', 'state ' + variant);
  label.append(el('span', 'dot'), el('span', '', text));
  cell.append(label);
  if (detail) cell.append(el('small', '', detail));
  return cell;
}
function buildRow(app) {
  const tr = el('tr');
  const checkbox = el('input');
  checkbox.type = 'checkbox';
  checkbox.checked = selection.has(app.id);
  checkbox.disabled = busy || dialogOpen;
  checkbox.setAttribute('aria-label', `Select ${app.name}`);
  checkbox.dataset.app = app.id;
  checkbox.addEventListener('change', () => {
    changeSelection(() => checkbox.checked ? selection.add(app.id) : selection.delete(app.id));
    $('catalog').querySelector(`[data-app="${app.id}"]`)?.focus();
  });
  const first = el('td', 'check');
  first.append(checkbox);
  const name = el('td');
  const entry = el('div', 'app-name');
  const mark = el('span', 'app-mark ' + app.color, app.mark);
  mark.setAttribute('aria-hidden', 'true');
  entry.append(mark, el('strong', '', app.name));
  name.append(entry);
  const category = el('td', 'group', app.category);
  const version = el('td', 'version', records[app.id]?.version || '—');
  if (records[app.id]?.latest) version.append(el('small', 'next-version', '→ ' + records[app.id].latest));
  const actions = el('td', 'row-actions');
  const controls = el('div');
  if (config.platform === 'linux' && records[app.id]) {
    const launch = button('Open', 'row-button', async () => {
      try { await ui.launch(app.id); }
      catch (error) { tell(error.message, true); }
    });
    launch.disabled = busy || dialogOpen || scanning;
    launch.setAttribute('aria-label', `Open ${app.name}`);
    controls.append(launch);
  }
  for (const operation of ['install', 'update', 'remove']) {
    if (!can(app, operation)) continue;
    const action = button(operations[operation], `row-button ${operation === 'remove' ? 'danger' : ''}`,
      () => run(operation, [app.id]));
    action.disabled = busy || dialogOpen || scanning;
    action.setAttribute('aria-label', `${operations[operation]} ${app.name}`);
    controls.append(action);
  }
  if (updates.get(app.id)?.state === 'failed') {
    controls.append(button('Details', 'row-button', () => {
      $('queue').hidden = false;
      const entry = updates.get(app.id);
      entry.details.open = true;
      entry.details.scrollIntoView({ block: 'nearest' });
    }));
  }
  actions.append(controls);
  tr.append(first, name, category, version, stateCell(app), actions);
  return tr;
}
function render() {
  renderNavigation();
  const query = $('search').value.trim().toLowerCase();
  matching = catalog.filter(app => matches(app, activeView) &&
    `${app.name} ${app.category} ${app.summary}`.toLowerCase().includes(query));
  $('catalog').replaceChildren(...matching.map(buildRow));
  $('view-count').textContent = `${matching.length} ${matching.length === 1 ? 'app' : 'apps'}`;
  $('empty').hidden = Boolean(matching.length);
  $('empty').textContent = query ? 'No apps match your search.' :
    ({ selected: 'Select apps in the library to add them here.', installed: 'No catalog apps found on this computer.',
      updates: scanning ? 'Checking for updates…' : 'No package manager updates found.', attention: 'No failed operations.' })[activeView] || 'No apps to display.';
  $('selection-count').textContent = `${selection.size} selected`;
  $('clear').hidden = !selection.size;
  $('clear').disabled = busy || dialogOpen;
  $('select-visible').checked = matching.length > 0 && matching.every(app => selection.has(app.id));
  $('select-visible').indeterminate = ! $('select-visible').checked && matching.some(app => selection.has(app.id));
  $('select-visible').disabled = busy || dialogOpen || !matching.length;
  $('save').disabled = busy || dialogOpen || scanning || !selection.size;
  $('open').disabled = busy || dialogOpen || scanning;
  $('refresh').disabled = busy || scanning;
  $('table-scroll').setAttribute('aria-busy', String(scanning));
  for (const operation of ['install', 'update', 'remove']) {
    const count = selectedFor(operation).length;
    $(operation).disabled = busy || dialogOpen || scanning || !count;
    $(operation).textContent = `${operations[operation]}${count ? ' ' + count : ''}`;
  }
  $('machine-os').textContent = `${osNames[config.platform] || 'Unsupported system'} · AppSet ${config.version || '1.0.0'}`;
  $('machine-status').textContent = setupProgress || (scanning ? 'Checking installed apps…' :
    !config.manager ? '' : managerReady ? `${config.manager} ready` : `${config.manager} setup needs attention`);
  $('machine-dot').className = `dot ${managerReady ? 'green' : scanning ? 'neutral' : 'amber'}`;
  $('machine-os').title = catalogSource === 'github' ? 'Catalog synced from GitHub' : 'Using the offline catalog';
  $('retry-setup').hidden = !config.manager || managerReady !== false || scanning;
  $('retry-setup').disabled = busy || dialogOpen;
  renderAppUpdate();
}
function renderAppUpdate() {
  const state = appUpdate;
  $('check-app-update').hidden = !state;
  $('check-app-update').disabled = busy || dialogOpen || ['checking', 'downloading', 'ready', 'installing'].includes(state?.phase);
  const panel = $('app-update');
  panel.hidden = !state || state.phase === 'idle';
  if (panel.hidden) return;
  const labels = {
    checking: 'Checking for AppSet updates…',
    current: 'AppSet is up to date.',
    downloading: `Downloading an AppSet update · ${Math.floor((state.received || 0) * 100 / (state.size || 1))}%`,
    ready: 'An AppSet update is ready.',
    installing: 'Applying the AppSet update…',
    installed: 'AppSet update applied.',
    error: 'AppSet could not check for or download updates.'
  };
  $('app-update-status').textContent = state.message || labels[state.phase] || '';
  $('apply-app-update').hidden = state.phase !== 'ready';
  $('apply-app-update').disabled = busy || dialogOpen || scanning;
}
function selectedFor(operation) {
  return catalog.filter(app => selection.has(app.id) && can(app, operation)).map(app => app.id);
}

async function refresh(retrySetup = false) {
  if (scanning) return;
  scanning = true;
  render();
  try {
    const current = await ui.library(retrySetup);
    if (current.catalog) {
      catalog = current.catalog.slice().sort((a, b) => a.name.localeCompare(b.name));
      const ids = new Set(catalog.map(app => app.id));
      selection = new Set([...(previousSelection ?? selection)].filter(id => ids.has(id)));
      if (activeView !== 'all' && !views.some(([id]) => id === activeView) &&
          !catalog.some(app => app.category === activeView)) activeView = 'all';
      previousSelection = undefined;
    }
    catalogSource = current.source;
    records = current.records;
    availability = current.availability;
    managerReady = current.ready;
    if (current.setupError) tell(current.setupError, true);
    else if (current.warnings.length) tell(current.warnings[0], true);
  } catch (error) {
    tell(error.message, true);
  } finally {
    scanning = false;
    render();
  }
}
function setupQueue(operation, ids) {
  updates = new Map();
  batchOperation = operation;
  $('queue-title').textContent = operations[operation] + ' Activity';
  for (const id of ids) {
    const app = catalog.find(item => item.id === id);
    const row = el('li');
    const heading = el('div', 'activity-row');
    const label = el('span', '', states.queued);
    heading.append(el('strong', '', app.name), label);
    const details = el('details');
    details.append(el('summary', '', 'Installer output'), el('pre'));
    details.hidden = true;
    row.append(heading, details);
    updates.set(id, { id, app, row, label, details, state: 'queued', log: '' });
  }
  $('queue-list').replaceChildren(...[...updates.values()].map(entry => entry.row));
  $('queue').hidden = false;
  summarize();
}
function summarize() {
  const entries = [...updates.values()];
  const complete = entries.filter(entry => finishedStates.has(entry.state));
  const failures = complete.filter(entry => entry.state === 'failed').length;
  const active = entries.filter(entry => entry.state === 'downloading').length;
  const succeeded = complete.filter(entry => ['installed', 'updated', 'removed'].includes(entry.state)).length;
  $('queue-summary').textContent = [
    `${complete.length} of ${entries.length} processed`,
    succeeded ? `${succeeded} ${{ install: 'installed', update: 'updated', remove: 'uninstalled' }[batchOperation]}` : '',
    failures ? `${failures} failed` : '', active ? `${active} downloading` : ''
  ].filter(Boolean).join(' · ');
  $('queue-progress').max = entries.length || 1;
  if (config.platform !== 'mac' && busy && complete.length < entries.length &&
      entries.some(entry => ['preparing', 'downloading', 'installing', 'updating', 'removing'].includes(entry.state))) {
    $('queue-progress').removeAttribute('value');
  } else {
    $('queue-progress').value = complete.length;
  }
  $('retry').hidden = !failures || busy;
  $('retry').textContent = `Retry ${failures || ''} Failed`;
  $('dismiss').disabled = busy;
}
function transferLabel({ phase, bytes, total, percent, component, components, elapsed }) {
  const scale = config.platform === 'linux' ? 1000 : 1024;
  const duration = elapsed < 60 ? `${elapsed}s` : `${Math.floor(elapsed / 60)}m ${elapsed % 60}s`;
  const formatSize = value => value < scale * scale ? `${(value / scale).toFixed(1)} KB`
    : `${(value / scale ** 2).toFixed(1)} MB`;
  const sizes = bytes !== undefined && total > 0 ? `${formatSize(bytes)} of ${formatSize(total)}`
    : bytes !== undefined ? `${formatSize(bytes)} received`
    : total > 0 ? `Up to ${formatSize(total)}` : '';
  const amount = phase === 'downloading' ? sizes || (percent !== undefined ? percent + '%' : '') : '';
  return [states[phase], amount, components > 1 && component ? `Part ${component}/${components}` : '', duration]
    .filter(Boolean).join(' · ');
}
function showProgress(update) {
  const entry = updates.get(update.id);
  if (!entry) return;
  if (update.transfer && !finishedStates.has(entry.state)) entry.label.textContent = transferLabel(update.transfer);
  if (update.bytes !== undefined && entry.state === 'downloading') {
    const elapsed = update.elapsed < 60 ? `${update.elapsed}s` : `${Math.floor(update.elapsed / 60)}m ${update.elapsed % 60}s`;
    const size = `${(update.bytes / 1048576).toFixed(1)} MB`;
    entry.label.textContent = update.cached ? `Verifying ${size} from cache`
      : update.bytes ? `Downloading · ${size} received · ${elapsed}` : `Waiting for download · ${elapsed}`;
  }
  if (update.output || update.detail) {
    entry.details.hidden = false;
    entry.log = (entry.log + '\n' + (update.detail || update.output)).trim().slice(-12000);
    entry.details.querySelector('pre').textContent = entry.log;
  }
  if (update.state) {
    if (update.state === 'failed' && ![...updates.values()].some(item => item.state === 'failed')) {
      entry.details.open = true;
    }
    if (batchOperation === 'remove') $('queue').hidden = false;
    entry.state = update.state;
    entry.row.dataset.state = update.state;
    entry.label.textContent = states[update.state];
    summarize();
    render();
  }
}
async function run(operation, ids) {
  if (busy || scanning || dialogOpen || !ids.length) return;
  busy = true;
  tell('');
  setupQueue(operation, ids);
  if (operation === 'remove') $('queue').hidden = true;
  render();
  try {
    const result = await ui.batch(operation, ids);
    if (result.canceled || result.missing) {
      $('queue').hidden = true;
      updates = new Map();
      if (result.missing) tell(`AppSet could not reach ${config.manager}. Use Retry Setup to reconnect.`, true);
    } else {
      $('queue').hidden = false;
      // The main process rechecks removals before confirmation and may omit already absent apps.
      for (const entry of updates.values()) {
        if (entry.state === 'queued') showProgress({ id: entry.id, state: 'skipped' });
      }
    }
  } catch (error) {
    tell(error.message, true);
    $('queue').hidden = false;
    for (const entry of updates.values()) {
      if (!finishedStates.has(entry.state)) showProgress({ id: entry.id, state: 'failed', detail: error.message });
    }
  } finally {
    busy = false;
    summarize();
    await refresh();
  }
}
async function withDialog(action) {
  if (busy || dialogOpen) return;
  dialogOpen = true;
  render();
  try { await action(); } catch (error) { tell(error.message, true); }
  finally { dialogOpen = false; render(); }
}

async function start() {
  config = await ui.config();
  appUpdate = config.appUpdate;
  ui.onAppUpdate(state => { appUpdate = state; renderAppUpdate(); });
  $('check-app-update').addEventListener('click', () => ui.checkAppUpdate().catch(error => tell(error.message, true)));
  $('apply-app-update').addEventListener('click', () => withDialog(async () => {
    if (!scanning) await ui.applyAppUpdate();
  }));
  catalog = config.catalog.slice().sort((a, b) => a.name.localeCompare(b.name));
  document.body.dataset.platform = config.platform || '';
  try {
    const previous = JSON.parse(localStorage.getItem(storageKey) || '[]');
    if (Array.isArray(previous)) {
      previousSelection = new Set(previous);
      selection = new Set(previous.filter(id => catalog.some(app => app.id === id)));
    }
  } catch {}
  $('search').addEventListener('input', render);
  $('refresh').addEventListener('click', () => { tell(); refresh(); });
  $('retry-setup').addEventListener('click', () => { tell(); refresh(true); });
  $('select-visible').addEventListener('change', event => {
    changeSelection(() => matching.forEach(app => event.target.checked ? selection.add(app.id) : selection.delete(app.id)));
  });
  $('clear').addEventListener('click', () => changeSelection(() => selection.clear()));
  for (const operation of ['install', 'update', 'remove']) {
    $(operation).addEventListener('click', () => run(operation, selectedFor(operation)));
  }
  $('open').addEventListener('click', () => withDialog(async () => {
    const result = await ui.open();
    if (!result) return;
    if (!result.ids.length) { tell(`No apps in ${result.name} match this catalog.`, true); return; }
    changeSelection(() => { selection = new Set(result.ids); activeView = 'selected'; });
    tell(`Opened ${result.name}${result.unknown.length ? ' · Unknown apps skipped' : ''}`);
  }));
  $('save').addEventListener('click', () => withDialog(async () => {
    const file = await ui.save([...selection]);
    if (file) tell(`Saved ${file}.`);
  }));
  $('dismiss').addEventListener('click', () => { $('queue').hidden = true; });
  $('retry').addEventListener('click', () => run(batchOperation, [...updates.values()]
    .filter(entry => entry.state === 'failed').map(entry => entry.id)));
  $('copy').addEventListener('click', async () => {
    const log = [...updates.values()].map(entry => `${entry.app.name} · ${states[entry.state]}\n${entry.log}`).join('\n\n');
    try { await ui.copy(log); tell('Activity log copied.'); } catch (error) { tell(error.message, true); }
  });
  ui.onSetupProgress(message => { setupProgress = message; render(); });
  ui.onProgress(showProgress);
  ui.onCloseBlocked(() => tell('Let the current operation finish before quitting AppSet.'));
  await refresh();
}

start().catch(error => tell(error.message, true));
