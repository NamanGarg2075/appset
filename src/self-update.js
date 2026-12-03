const { createHash } = require('node:crypto');
const { createReadStream, createWriteStream } = require('node:fs');
const { mkdir, readFile, readdir, rename, rm } = require('node:fs/promises');
const path = require('node:path');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const repo = 'https://github.com/NamanGarg2075/appset';
const manifestUrl = 'https://raw.githubusercontent.com/NamanGarg2075/appset/main/updates/v1.json';
const packageNames = {
  'mac-x64': 'mac-x64.dmg',
  'mac-arm64': 'mac-arm64.dmg',
  'windows-x64': 'win-x64-Setup.exe',
  'windows-arm64': 'win-arm64-Setup.exe',
  'ubuntu-x64': 'linux-amd64.deb',
  'ubuntu-arm64': 'linux-arm64.deb',
  'fedora-x64': 'linux-x86_64.rpm',
  'fedora-arm64': 'linux-aarch64.rpm'
};
const assetHostnames = new Set(['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com']);
const maxAssetBytes = 512 * 1024 * 1024;

async function platformTarget(platform, arch, read = readFile) {
  if (arch !== 'x64' && arch !== 'arm64') return;
  if (platform === 'darwin') return `mac-${arch}`;
  if (platform === 'win32') return `windows-${arch}`;
  if (platform !== 'linux') return;
  const release = await read('/etc/os-release', 'utf8').catch(() => '');
  const id = release.match(/^ID=["']?([a-z0-9_-]+)["']?\s*$/m)?.[1];
  if (id === 'ubuntu' || id === 'fedora') return `${id}-${arch}`;
}

function assetName(version, target) {
  if (typeof version !== 'string' || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(version) || !Object.hasOwn(packageNames, target)) {
    throw new Error('Unrecognized AppSet update version or platform.');
  }
  return `AppSet-${version}-${packageNames[target]}`;
}

function selectUpdate(manifest, { target, revision }) {
  if (manifest?.schema !== 1 || !Number.isSafeInteger(manifest.revision) || manifest.revision < 1) {
    throw new Error('Invalid AppSet update manifest.');
  }
  if (manifest.revision <= revision) return null;
  const version = manifest.version;
  const name = assetName(version, target);
  const asset = manifest.assets?.[target];
  if (!asset || typeof asset.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(asset.sha256) ||
    !Number.isSafeInteger(asset.size) || asset.size <= 0 || asset.size > maxAssetBytes) {
    throw new Error('The update for this platform is incomplete.');
  }
  return { version, revision: manifest.revision, name, sha256: asset.sha256, size: asset.size };
}

async function readManifest(request) {
  const response = await request(manifestUrl, {
    redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(7000)
  });
  if (!response.ok || !response.body) throw new Error('The update service is unavailable.');
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > 16384) throw new Error('The update manifest is too large.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function openDownload(update, request, signal) {
  let url = new URL(`${repo}/releases/download/v${update.version}/${update.name}`);
  for (let redirects = 0; redirects < 5; redirects++) {
    if (url.protocol !== 'https:' || !assetHostnames.has(url.hostname) || url.username || url.password || url.port) {
      throw new Error('AppSet did not recognize the update download server.');
    }
    const response = await request(url.href, { redirect: 'manual', signal });
    if (response.status >= 300 && response.status < 400 && response.headers.has('location')) {
      await response.body?.cancel();
      url = new URL(response.headers.get('location'), url);
      continue;
    }
    if (response.ok && response.body) return response.body;
    throw new Error('AppSet could not download the update.');
  }
  throw new Error('The update download redirected too many times.');
}

async function verifyAsset(file, update) {
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const chunk of createReadStream(file)) {
    bytes += chunk.length;
    if (bytes > update.size) break;
    hash.update(chunk);
  }
  if (bytes !== update.size || hash.digest('hex') !== update.sha256) {
    throw new Error('The downloaded AppSet update failed its integrity check.');
  }
}

function createSelfUpdater({ target, revision, cachePath, request = fetch, onState, install }) {
  let state = { phase: 'idle' };
  let staged;
  let checking;
  let installing = false;
  const set = next => { state = next; onState?.(next); };

  async function prepareCache() {
    await mkdir(cachePath, { recursive: true, mode: 0o700 });
    for (const entry of await readdir(cachePath, { withFileTypes: true })) {
      const match = entry.name.match(/^revision-(\d+)$/);
      if (entry.isDirectory() && match && Number(match[1]) <= revision) {
        await rm(path.join(cachePath, entry.name), { recursive: true, force: true }).catch(() => {});
      }
    }
  }

  function check(manual = false) {
    if (checking) return checking;
    if (installing || staged) return Promise.resolve(state);
    if (manual) set({ phase: 'checking' });
    checking = (async () => {
      let directory;
      try {
        await prepareCache();
        const update = selectUpdate(await readManifest(request), { target, revision });
        if (!update) {
          if (manual) set({ phase: 'current' });
          return;
        }
        set({ phase: 'downloading', ...update, received: 0 });
        directory = path.join(cachePath, `revision-${update.revision}`);
        await mkdir(directory, { recursive: true, mode: 0o700 });
        const file = path.join(directory, update.name);
        try {
          await verifyAsset(file, update);
          staged = { directory, file, update };
          set({ phase: 'ready', ...update });
          return;
        } catch {
          await rm(file, { force: true });
        }
        const temporary = file + '.partial';
        await rm(temporary, { force: true });
        const signal = AbortSignal.timeout(15 * 60 * 1000);
        const body = await openDownload(update, request, signal);
        let received = 0;
        let reported = 0;
        const limit = new Transform({
          transform(chunk, _encoding, done) {
            received += chunk.length;
            if (received > update.size) return done(new Error('The download exceeded its published size.'));
            if (received - reported >= 1024 * 1024) {
              reported = received;
              set({ phase: 'downloading', ...update, received });
            }
            done(null, chunk);
          }
        });
        await pipeline(Readable.fromWeb(body), limit, createWriteStream(temporary, { flags: 'wx', mode: 0o600 }), { signal });
        await verifyAsset(temporary, update);
        await rename(temporary, file);
        staged = { directory, file, update };
        set({ phase: 'ready', ...update });
      } catch (error) {
        if (directory) await rm(directory, { recursive: true, force: true }).catch(() => {});
        if (manual || state.phase === 'downloading') set({ phase: 'error', message: error.message });
      }
    })().finally(() => { checking = undefined; });
    return checking.then(() => state);
  }

  async function apply() {
    if (!staged || installing) throw new Error('No AppSet update is ready to install.');
    installing = true;
    set({ phase: 'installing', ...staged.update });
    try {
      try {
        await verifyAsset(staged.file, staged.update);
      } catch (error) {
        await rm(staged.directory, { recursive: true, force: true }).catch(() => {});
        staged = undefined;
        throw error;
      }
      const result = await install(staged.file, staged.update);
      if (result !== 'handoff') await rm(staged.directory, { recursive: true, force: true }).catch(() => {});
      staged = undefined;
      set({ phase: 'installed' });
      return result;
    } catch (error) {
      set(staged
        ? { phase: 'ready', ...staged.update, message: error.message }
        : { phase: 'error', message: error.message });
      throw error;
    } finally {
      installing = false;
    }
  }
  return { check, apply, state: () => state };
}

module.exports = { assetName, platformTarget, selectUpdate, createSelfUpdater };
