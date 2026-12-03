const { writeFileSync } = require('node:fs');
const path = require('node:path');
const { assetName } = require('../src/self-update');
const { version } = require('../package.json');
const { revision } = require('../src/build-info.json');

async function main() {
  const response = await fetch(`https://api.github.com/repos/NamanGarg2075/appset/releases/tags/v${version}`, {
    headers: {
      Accept: 'application/vnd.github+json',
      ...(process.env.GH_TOKEN ? { Authorization: `Bearer ${process.env.GH_TOKEN}` } : {})
    },
    signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) throw new Error(`GitHub release lookup failed (${response.status}).`);
  const release = await response.json();
  if (release.draft || release.tag_name !== `v${version}`) throw new Error('The update release is not public.');
  const targets = ['mac-x64', 'mac-arm64', 'windows-x64', 'windows-arm64',
    'ubuntu-x64', 'ubuntu-arm64', 'fedora-x64', 'fedora-arm64'];
  const assets = Object.fromEntries(targets.map(target => {
    const name = assetName(version, target);
    const asset = release.assets.find(item => item.name === name);
    if (asset?.state !== 'uploaded' || !/^sha256:[a-f0-9]{64}$/.test(asset.digest) ||
      !Number.isSafeInteger(asset.size) || asset.size <= 0) throw new Error(`Verified release asset missing: ${name}`);
    return [target, { sha256: asset.digest.slice(7), size: asset.size }];
  }));
  writeFileSync(path.join(__dirname, '../updates/v1.json'), JSON.stringify({ schema: 1, version, revision, assets }, null, 2) + '\n');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
