const { existsSync } = require('node:fs');
const path = require('node:path');

function windowsTerminal(file, args, onOutput, outputLimit) {
  let terminal;
  try {
    const bundled = process.resourcesPath && path.join(process.resourcesPath, 'node-pty');
    const pty = bundled && existsSync(bundled) ? require(bundled) : require('node-pty');
    terminal = pty.spawn(file, args, {
      name: 'xterm-256color', cols: 160, rows: 30, cwd: path.dirname(file),
      env: process.env, useConptyDll: false
    });
  } catch {
    // Install normally if a pseudo-terminal cannot be started.
    return null;
  }
  return new Promise(resolve => {
    let stdout = '';
    terminal.onData(chunk => {
      stdout = (stdout + chunk).slice(-outputLimit);
      onOutput?.(chunk);
    });
    terminal.onExit(({ exitCode, signal }) => resolve({ code: exitCode, signal, stdout, stderr: '' }));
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
