const { stripVTControlCharacters } = require('node:util');

const amount = '(\\d+(?:[.,]\\d+)?)\\s*(bytes?|[KMGT]i?B|B)';
const bytePair = new RegExp(`${amount}\\s*/\\s*${amount}`, 'i');
const estimatedRow = new RegExp(`^(\\d+)\\.\\s+.*?\\s<\\s*${amount}$`, 'i');

function asBytes(value, unit, platform) {
  const prefix = ' kmgt'.indexOf(unit.toLowerCase()[0]);
  const base = platform === 'windows' || unit.toLowerCase().includes('ib') ? 1024 : 1000;
  return Math.round(Number(value.replace(',', '.')) * base ** Math.max(0, prefix));
}

function createInstallProgress(platform, operation, send, clock = Date.now) {
  const started = clock();
  const installPhase = operation === 'update' ? 'updating' : 'installing';
  let phase = 'preparing';
  let component;
  let components;
  let bytes;
  let total;
  let percent;
  const estimatedTotals = new Map();
  let previousState;
  let pending = '';
  let sentElapsed;
  let lastKey;

  function report() {
    const elapsed = Math.floor((clock() - started) / 1000);
    const key = JSON.stringify([phase, bytes, total, percent, component, components, elapsed]);
    if (key === lastKey) return;
    lastKey = key;
    if (phase !== previousState) {
      send({ state: phase });
      previousState = phase;
    }
    send({ transfer: { phase, bytes, total, percent, component, components, elapsed } });
    sentElapsed = elapsed;
  }

  function inspect(raw) {
    const line = stripVTControlCharacters(raw).trim();
    const sizes = bytePair.exec(line);
    if (platform === 'windows') {
      if (/^(?:Downloading\s|Downloading…)/i.test(line) && phase !== 'downloading') {
        phase = 'downloading';
        bytes = total = percent = undefined;
      }
      if (sizes) {
        phase = 'downloading';
        bytes = asBytes(sizes[1], sizes[2], platform);
        total = asBytes(sizes[3], sizes[4], platform);
        percent = total ? Math.min(100, Math.floor(bytes * 100 / total)) : undefined;
        return '';
      }
      if (/^(?:Successfully verified installer hash|Starting (?:package install|installer)|Successfully installed)/i.test(line)) {
        phase = installPhase;
        bytes = total = percent = undefined;
      }
      return line;
    }

    const estimate = estimatedRow.exec(line);
    if (estimate) {
      estimatedTotals.set(Number(estimate[1]), asBytes(estimate[2], estimate[3], platform));
      return line;
    }
    const position = /^(?:Installing|Updating)\s+(\d+)\s*\/\s*(\d+)/i.exec(line);
    if (position) {
      const current = Number(position[1]);
      if (component !== current) {
        component = current;
        bytes = percent = undefined;
        total = estimatedTotals.get(current);
      }
      components = Number(position[2]);
      const value = /\b(\d{1,3})\s*%/.exec(line);
      if (value && Number(value[1]) <= 100) {
        percent = Number(value[1]);
        phase = percent === 100 ? installPhase : 'downloading';
      } else if (phase === 'preparing') {
        phase = 'downloading';
      }
      return '';
    }

    const row = /^(\d+)\.\s*\[([^\]]*)\]/.exec(line);
    if (row && sizes) {
      if (!/[✓✗⍻]/.test(row[2])) {
        const current = Number(row[1]);
        if (component !== current) {
          component = current;
          percent = undefined;
        }
        phase = 'downloading';
        bytes = asBytes(sizes[1], sizes[2], platform);
        total = asBytes(sizes[3], sizes[4], platform);
      }
      return '';
    }
    if (/^(?:Installation|Updates?)\s+complete/i.test(line)) phase = installPhase;
    return line;
  }

  report();
  const timer = setInterval(() => {
    if (sentElapsed !== Math.floor((clock() - started) / 1000)) report();
  }, 1000);
  timer.unref();
  return {
    output(chunk) {
      const lines = (pending + chunk).split(/\r\n|\r|\n/);
      pending = lines.pop().slice(-4096);
      const output = lines.map(inspect).filter(Boolean).join('\n');
      if (output) send({ output: output.slice(-1500) });
      report();
    },
    finish() {
      clearInterval(timer);
      const output = inspect(pending);
      if (output) send({ output: output.slice(-1500) });
    }
  };
}

module.exports = { createInstallProgress };
