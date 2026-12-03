const { spawn } = require('node:child_process');
const { existsSync } = require('node:fs');
const path = require('node:path');

function windowsTerminal(file, args, onOutput, outputLimit) {
  const worker = path.join(__dirname, 'install-terminal-worker.cjs');
  return new Promise(resolve => {
    const child = spawn(process.execPath, [worker, file, ...args], {
      stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', chunk => {
      stdout = (stdout + chunk).slice(-outputLimit);
      onOutput?.(chunk);
    });
    child.stderr.setEncoding('utf8').on('data', chunk => {
      stderr = (stderr + chunk).slice(-outputLimit);
    });
    child.once('error', () => resolve(null));
    child.once('close', (code, signal) => {
      if (code === 241 && !stdout && stderr.includes('AppSet could not start the pseudo-terminal.')) {
        resolve(null);
      } else {
        resolve({ code, signal, stdout, stderr });
      }
    });
  });
}

function linuxTerminal(file, args) {
  const script = '/usr/bin/script';
  if (!existsSync(script)) return null;
  // script accepts a shell command. Quote every argument, including catalog IDs.
  const quote = value => "'" + value.replace(/'/g, "'\\''") + "'";
  const command = 'stty cols 160 rows 30 2>/dev/null; exec ' + [file, ...args].map(quote).join(' ');
  return {
    file: script, args: ['-qefc', command, '/dev/null'],
    env: { ...process.env, SHELL: '/bin/sh', TERM: 'xterm-256color' }
  };
}

module.exports = { windowsTerminal, linuxTerminal };
