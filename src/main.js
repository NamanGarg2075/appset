const { app, BrowserWindow, clipboard, dialog, ipcMain, shell } = require('electron');
const { open, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { catalog, createCatalogSync } = require('./catalog-service');
const { maxFileSize, readProfile, writeProfile, validateIds } = require('./profiles');
const { platform, managerNames, runCommand, findManager, scanLibrary, runBatch } = require('./installer');

const page = path.join(__dirname, 'index.html');
const pageUrl = pathToFileURL(page).href;
const setupUrls = {
  mac: 'https://brew.sh/',
  linux: 'https://flathub.org/setup',
  windows: 'https://learn.microsoft.com/en-us/windows/package-manager/winget/#install-winget'
};
const filters = [{ name: 'AppSet setup', extensions: ['appset', 'json'] }];
let window;
let running = false;
const syncCatalog = createCatalogSync(app.getPath('userData'));

function createWindow() {
  window = new BrowserWindow({
    width: 1150,
    height: 810,
    minWidth: 790,
    minHeight: 610,
    backgroundColor: '#f4f5f7',
    ...(platform === 'mac' ? { titleBarStyle: 'hiddenInset', vibrancy: 'sidebar' } : {}),
    title: 'AppSet',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, sandbox: true, nodeIntegration: false
    }
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('before-input-event', (event, input) => {
    if (running && (input.control || input.meta) && input.key.toLowerCase() === 'r') event.preventDefault();
  });
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.on('close', event => {
    if (running) {
      event.preventDefault();
      window.webContents.send('appset:close-blocked');
    }
  });
  window.on('closed', () => { window = null; });
  window.loadFile(page);
}

function handle(channel, callback) {
  ipcMain.handle(channel, async (event, ...args) => {
    const frame = event.senderFrame;
    if (event.sender !== window?.webContents || !frame || frame.parent || frame.url !== pageUrl) {
      throw new Error('Invalid window.');
    }
    return callback(...args);
  });
}

handle('appset:config', () => ({ catalog, platform, manager: managerNames[platform], version: app.getVersion() }));
handle('appset:library', async () => {
  const source = running ? 'offline' : await syncCatalog();
  const manager = platform && await findManager();
  const invoke = manager && ((args, options) => runCommand(manager, args, options));
  const { records, warnings, ready = Boolean(manager) } = await scanLibrary(platform, invoke);
  return { records, warnings, catalog, source, ready };
});
handle('appset:copy', text => {
  if (typeof text !== 'string' || text.length > 500000) throw new Error('The activity log is too large.');
  clipboard.writeText(text);
});
handle('appset:help', async () => {
  const url = setupUrls[platform];
  if (!url) return;
  if (platform !== 'linux') return shell.openExternal(url);
  const command = 'flatpak remote-add --user --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo';
  const { response } = await dialog.showMessageBox(window, {
    message: 'Set up Flatpak and Flathub',
    detail: `Install Flatpak using the guide for your distribution, then run this command in the terminal to enable Flathub for your user account.\n\n${command}\n\nReturn to AppSet and click Refresh.`,
    buttons: ['Open Setup Guide', 'Copy Command', 'Close'],
    cancelId: 2
  });
  if (response === 0) await shell.openExternal(url);
  if (response === 1) clipboard.writeText(command);
});

handle('appset:open', async () => {
  if (running) return null;
  const result = await dialog.showOpenDialog(window, { properties: ['openFile'], filters });
  if (result.canceled) return null;
  const filePath = result.filePaths[0];
  const file = await open(filePath, 'r');
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > maxFileSize) {
      throw new Error('Choose an AppSet file smaller than 64 KB.');
    }
    const bytes = Buffer.alloc(maxFileSize + 1);
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
    return { ...readProfile(bytes.subarray(0, bytesRead).toString('utf8')), name: path.basename(filePath) };
  } finally {
    await file.close();
  }
});

handle('appset:save', async ids => {
  const contents = writeProfile(ids);
  const result = await dialog.showSaveDialog(window, { defaultPath: 'my-setup.appset', filters });
  if (result.canceled) return null;
  await writeFile(result.filePath, contents, 'utf8');
  return path.basename(result.filePath);
});

function showBatchResult(operation, results) {
  const action = { install: 'Installation', update: 'Update', remove: 'Uninstall' }[operation];
  const labels = {
    installed: 'installed', updated: 'updated', removed: 'uninstalled',
    present: 'already installed', skipped: 'skipped', failed: 'failed'
  };
  const counts = Object.entries(labels).map(([state, label]) => {
    const count = [...results.values()].filter(value => value === state).length;
    return count ? `${count} ${label}` : '';
  }).filter(Boolean);
  const failed = catalog.filter(item => results.get(item.id) === 'failed').map(item => item.name);
  const detail = [counts.join(' · ')];
  if (failed.length) detail.push(`Failed apps: ${failed.join(', ')}. See Activity for details.`);
  return dialog.showMessageBox(window, {
    type: failed.length ? 'warning' : 'info',
    buttons: ['OK'],
    message: failed.length ? `${action} finished with errors` : `${action} complete`,
    detail: detail.join('\n\n')
  });
}

handle('appset:batch', async (operation, ids) => {
  if (running) throw new Error('An operation is already in progress.');
  if (!['install', 'update', 'remove'].includes(operation) || !platform) {
    throw new Error('This operation is unavailable.');
  }
  const selection = validateIds(ids);
  if (selection.unknown.length || !catalog.some(item => selection.ids.includes(item.id) && item[platform])) {
    throw new Error('Select at least one app available on this computer.');
  }

  running = true;
  try {
    const manager = await findManager();
    if (!manager && operation !== 'remove') return { missing: true };
    const invoke = manager && ((args, options) => runCommand(manager, args, options));
    const scan = await scanLibrary(platform, invoke, { checkUpdates: operation === 'update' });
    if (platform === 'linux' && operation === 'install' && !scan.ready) return { missing: true };
    if (operation === 'remove') {
      if (scan.warnings.length) throw new Error(scan.warnings[0]);
      const targets = catalog.filter(item => selection.ids.includes(item.id) && scan.records[item.id] && scan.records[item.id].scope !== 'system');
      if (!targets.length) return { canceled: true };
      const answer = await dialog.showMessageBox(window, {
        type: 'warning',
        buttons: ['Cancel', 'Uninstall'],
        defaultId: 0,
        cancelId: 0,
        message: `Uninstall ${targets.length === 1 ? targets[0].name : targets.length + ' apps'}?`,
        detail: targets.map(item => item.name).join(', ') + (platform === 'mac' ? '. Package-managed apps use their uninstaller. Other Mac apps move to the Trash.' : '.')
      });
      if (answer.response !== 1) return { canceled: true };
      selection.ids = targets.map(item => item.id);
    }
    const results = new Map();
    await runBatch(operation, selection.ids, platform, {
      invoke, scan,
      trash: bundle => shell.trashItem(bundle),
      emit: update => {
        if (update.state) results.set(update.id, update.state);
        window?.webContents.send('appset:progress', update);
      }
    });
    await showBatchResult(operation, results);
    return { missing: false };
  } finally {
    running = false;
  }
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.whenReady().then(createWindow);
  app.on('activate', () => { if (!window) createWindow(); });
  app.on('before-quit', event => {
    if (running) {
      event.preventDefault();
      window?.webContents.send('appset:close-blocked');
    }
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
