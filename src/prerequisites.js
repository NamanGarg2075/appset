const { createHash } = require('node:crypto');
const { createReadStream } = require('node:fs');
const { access, mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { prepareFlathub } = require('./flatpak');

const minute = 60_000;
const brewPackage = {
  url: 'https://github.com/Homebrew/brew/releases/download/7.0.19/Homebrew.pkg',
  digest: 'd53ad2c9b14c3731d25c92c743062c4f336a542a203d2c6f41559e5ddc5cd3b4'
};
const brewScript = {
  url: 'https://raw.githubusercontent.com/Homebrew/install/fd85e9884c1263aa12486391775880304aedf65c/install.sh',
  digest: '1a3e980f037257256f665a6dd3a67091d6f760e62459ea73c1bbd2e454c6530b'
};

async function checked(run, command, args, timeout, message) {
  const result = await run(command, args, { timeout });
  if (result.code === 0) return;
  const output = (result.stderr || result.stdout || '').trim().slice(-1500);
  throw new Error([message, result.error, output].filter(Boolean).join(' '));
}

async function fetchVerified(run, asset, target) {
  await checked(run, '/usr/bin/curl', [
    '-q', '--fail', '--silent', '--show-error', '--location', '--proto', '=https',
    '--proto-redir', '=https', '--retry', '2', '--max-time', '600', '--output', target, asset.url
  ], 11 * minute, 'AppSet could not download the official Homebrew installer.');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(target)) hash.update(chunk);
  if (hash.digest('hex') !== asset.digest) throw new Error('The Homebrew installer failed its integrity check.');
}

async function waitUntil(check, timeout, message) {
  const end = Date.now() + timeout;
  do {
    const value = await check();
    if (value) return value;
    await delay(1200);
  } while (Date.now() < end);
  throw new Error(message);
}

async function hasAppleGit(run) {
  const info = await run('/usr/bin/xcode-select', ['--print-path'], { timeout: 5000 });
  const directory = (info.stdout || '').trim();
  if (info.code !== 0 || !path.isAbsolute(directory)) return false;
  try { await access(path.join(directory, 'usr/bin/git')); return true; }
  catch { return false; }
}

async function installHomebrew(run, notify) {
  const directory = await mkdtemp(path.join(tmpdir(), 'appset-homebrew-'));
  let safeToClean = true;
  try {
    const hardware = await run('/usr/sbin/sysctl', ['-n', 'hw.optional.arm64'], { timeout: 5000 });
    const arm = process.arch === 'arm64' || (hardware.code === 0 && hardware.stdout.trim() === '1');
    if (arm) {
      const pkg = path.join(directory, 'Homebrew.pkg');
      await fetchVerified(run, brewPackage, pkg);
      if (!await hasAppleGit(run)) {
        notify('Approve Apple’s Command Line Tools installer if prompted.');
        await run('/usr/bin/xcode-select', ['--install'], { timeout: 10000 });
        await waitUntil(() => hasAppleGit(run), 30 * minute, 'Apple’s Command Line Tools did not finish installing.');
      }
      notify('Complete the macOS Homebrew installer when it opens.');
      safeToClean = false;
      await checked(run, '/usr/bin/open', ['-W', '-n', '-a', '/System/Library/CoreServices/Installer.app', pkg],
        30 * minute, 'The macOS Homebrew installer did not finish.');
      safeToClean = true;
      return;
    }
    const installer = path.join(directory, 'install.sh');
    await fetchVerified(run, brewScript, installer);
    const command = path.join(directory, 'Install Homebrew.command');
    const resultFile = path.join(directory, 'result');
    await writeFile(command, [
      '#!/bin/bash',
      'cd -- "$(/usr/bin/dirname -- "$0")" || exit 1',
      'trap \'printf "%s\\n" "$?" > result\' EXIT',
      'printf "%s\\n" "AppSet is installing Homebrew. Approve any macOS prompts."',
      '/usr/bin/sudo -v || exit 1',
      '/usr/bin/env -u INTERACTIVE -u HOMEBREW_NO_SUDO NONINTERACTIVE=1 /usr/bin/arch -x86_64 /bin/bash ./install.sh',
      ''
    ].join('\n'), { mode: 0o700 });
    notify('Approve Homebrew installation in the window AppSet opened.');
    safeToClean = false;
    await checked(run, '/usr/bin/open', ['-a', '/System/Applications/Utilities/Terminal.app', command],
      15000, 'AppSet could not open the official Homebrew installer.');
    const result = await waitUntil(async () => {
      try { return (await readFile(resultFile, 'utf8')).trim(); }
      catch (error) { if (error.code !== 'ENOENT') throw error; return ''; }
    }, 40 * minute, 'The Homebrew installer did not finish.');
    safeToClean = true;
    if (result !== '0') throw new Error('Homebrew installation did not complete. You can try again in AppSet.');
  } finally {
    if (safeToClean) await rm(directory, { recursive: true, force: true });
  }
}

async function installWinGet(run) {
  const directory = process.env.SystemRoot || process.env.WINDIR;
  if (!directory || !path.isAbsolute(directory)) throw new Error('Windows PowerShell could not be located.');
  const powershell = path.join(directory, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = await readFile(path.join(__dirname, 'setup-winget.ps1'), 'utf8');
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  await checked(run, powershell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
    18 * minute, 'Windows could not finish setting up App Installer.');
}

function createPrerequisiteSetup({ platform, findManager, run, notify, isBusy }) {
  let pending;
  let attempted = false;
  let error;

  async function prepare(retry = false) {
    if (pending) return pending;
    if (platform && (!attempted || retry) && !isBusy()) {
      attempted = true;
      error = undefined;
      let manager;
      pending = (async () => {
        manager = await findManager();
        if (platform === 'linux') {
          if (!manager) throw new Error('Flatpak is missing. Reinstall AppSet using your distribution’s package installer.');
          await prepareFlathub((args, options) => run(manager, args, options), () => notify('Enabling Flathub for your account…'));
        } else if (!manager) {
          notify(platform === 'mac' ? 'Preparing the official Homebrew installer…' : 'Setting up Windows App Installer…');
          if (platform === 'mac') await installHomebrew(run, notify);
          else if (platform === 'windows') await installWinGet(run);
          manager = await waitUntil(findManager, 45_000, 'Setup finished but the package manager is still unavailable.');
        }
        return { manager };
      })().catch(failure => {
        error = failure.message;
        return { manager, error };
      }).finally(() => {
        pending = undefined;
        notify('');
      });
      return pending;
    }
    const manager = await findManager();
    return { manager, error };
  }

  return prepare;
}

module.exports = { createPrerequisiteSetup };
