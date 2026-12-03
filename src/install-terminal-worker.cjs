const { existsSync } = require('node:fs');
const path = require('node:path');

const [file, ...args] = process.argv.slice(2);
let terminal;
try {
  const bundled = process.resourcesPath && path.join(process.resourcesPath, 'node-pty');
  const pty = bundled && existsSync(bundled) ? require(bundled) : require('node-pty');
  terminal = pty.spawn(file, args, {
    name: 'xterm-256color', cols: 160, rows: 30, cwd: path.dirname(file),
    env: process.env, useConptyDll: true
  });
} catch {
  process.stderr.write('AppSet could not start the pseudo-terminal.\n', () => process.exit(241));
}

if (terminal) {
  terminal.onData(chunk => process.stdout.write(chunk));
  terminal.onExit(({ exitCode }) => {
    // Flush the output, then exit the worker rather than leaving native
    // pseudo-terminal handles in the application's main process.
    process.stdout.write('', () => process.exit(exitCode ?? 1));
  });
}
