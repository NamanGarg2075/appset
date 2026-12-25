const { readFile, writeFile, rename, rm } = require('node:fs/promises');
const path = require('node:path');
const { isFlatpakId } = require('./flatpak');
const bundled = require('./catalog.json');
const catalog = [...bundled];
const url = 'https://raw.githubusercontent.com/NamanGarg2075/appset/main/catalog/v1.json';
const maxBytes = 256 * 1024;
const sizeError = `Catalog exceeds the ${maxBytes / 1024} KiB size limit.`;
const colors = new Set(['orange', 'blue', 'red', 'purple', 'ink', 'green']);
const idPattern = /^[a-z0-9][a-z0-9-]{0,63}$/;
const caskPattern = /^[a-z0-9][a-z0-9+@_-]{0,95}$/;
const wingetPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]*(?:\.[a-zA-Z0-9][a-zA-Z0-9_-]*)+$/;
const validText = (value, max) => typeof value === 'string' && value.trim() && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);

function parseCatalog(text) {
  if (Buffer.byteLength(text, 'utf8') > maxBytes) throw new Error(sizeError);
  const { version, apps } = JSON.parse(text) ?? {};
  if (version !== 1 || !Array.isArray(apps) || apps.length > 250) throw new Error('Unsupported catalog format.');
  const ids = new Map();
  return apps.map((entry, index) => {
    const { id, name, mark, color, category, summary, mac, windows, linux } = entry ?? {};
    function invalid(field, reason) {
      throw new Error(`Invalid catalog entry at apps[${index}]${field ? '.' + field : ''}: ${reason}.`);
    }
    function checkText(field, max) {
      if (!validText(entry[field], max)) {
        invalid(field, `use nonblank text of at most ${max} characters with no control characters`);
      }
    }
    if (typeof id !== 'string' || !idPattern.test(id)) {
      invalid('id', 'use 1–64 lowercase letters, digits or hyphens, starting with a letter or digit');
    }
    if (ids.has(id)) invalid('id', `duplicates apps[${ids.get(id)}].id`);
    checkText('name', 100);
    checkText('mark', 4);
    if (!colors.has(color)) invalid('color', `choose from ${[...colors].join(', ')}`);
    checkText('category', 40);
    checkText('summary', 150);
    if (linux !== undefined && !isFlatpakId(linux)) invalid('linux', 'expected a Flatpak application ID');
    if (mac !== undefined && (typeof mac !== 'string' || !caskPattern.test(mac))) {
      invalid('mac', 'expected a Homebrew cask token without a tap path');
    }
    if (windows !== undefined && (typeof windows !== 'string' || windows.length > 160 || !wingetPattern.test(windows))) {
      invalid('windows', 'expected a WinGet package ID such as Publisher.App');
    }
    if (!mac && !windows && !linux) invalid('', 'provide a package ID for mac, windows or linux');
    ids.set(id, index);
    return { id, name, mark, color, category, summary, mac, windows, linux };
  });
}

function applyCatalog(extra) {
  const merged = new Map(bundled.map(entry => [entry.id, entry]));
  for (const entry of extra) {
    const starter = merged.get(entry.id);
    if (!starter) merged.set(entry.id, entry);
    else if (entry.linux && !starter.linux) merged.set(entry.id, { ...starter, linux: entry.linux });
  }
  catalog.splice(0, catalog.length, ...merged.values());
}

async function downloadCatalog(request) {
  const response = await request(url, {
    signal: AbortSignal.timeout(5000), redirect: 'error', cache: 'no-cache'
  });
  if (!response.ok || !response.body) throw new Error('Catalog unavailable.');
  const reader = response.body.getReader();
  const chunks = [];
  let bytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) throw new Error(sizeError);
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return Buffer.concat(chunks).toString('utf8');
}

function createCatalogSync(directory, request = fetch) {
  const file = path.join(directory, 'catalog-v1.json');
  let pending;
  let hasDownloaded = false;
  return function syncCatalog() {
    pending ??= (async () => {
      // After a successful download, the on-disk copy may be older than memory.
      if (!hasDownloaded) {
        try { applyCatalog(parseCatalog(await readFile(file, 'utf8'))); } catch {}
      }
      try {
        const text = await downloadCatalog(request);
        applyCatalog(parseCatalog(text));
        hasDownloaded = true;
        const temporary = file + '.tmp';
        try {
          await writeFile(temporary, text);
          await rename(temporary, file);
        } catch {
          // Caching is best effort. The validated feed is already in use.
          await rm(temporary, { force: true }).catch(() => {});
        }
        return 'github';
      } catch {
        return 'offline';
      }
    })().finally(() => { pending = undefined; });
    return pending;
  };
}

module.exports = { catalog, createCatalogSync, parseCatalog };
