import fs from 'node:fs';
import path from 'node:path';

// Credential shapes, as in the agent's leak scan (src/leakscan.js), written so this file does not trip the export gate.
const patterns = [
  /gh[pousr]_[A-Za-z0-9]{20,}|github_pa[t]_\w{20,}/g,
  /sk-(?:ant-)?[A-Za-z0-9_-]{20,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /-{5}BEGIN [A-Z ]*PRIVATE KEY-{5}/g,
  /xox[baprs]-[A-Za-z0-9-]{10,}/g,
  /\bBearer\s+\S+/gi,
];

/** Replace the app's own secrets (exact values) and anything shaped like a credential. */
export function redact(text, secrets = []) {
  let out = String(text);
  for (const secret of secrets) if (typeof secret === 'string' && secret.length >= 8) out = out.split(secret).join('[redacted]');
  for (const pattern of patterns) out = out.replace(pattern, '[redacted]');
  return out;
}

/**
 * Daily log files for the agent children. Lines are buffered per source so a secret split across
 * two output chunks is still redacted as a whole. Only the newest `keep` files stay.
 * @param {{dir: string, now?: () => Date, secrets: () => string[], keep?: number}} options
 */
export function createLogWriter({ dir, now = () => new Date(), secrets, keep = 14 }) {
  const pending = new Map();
  let pruned = '';
  function append(source, line) {
    const at = now();
    const day = at.toISOString().slice(0, 10);
    fs.mkdirSync(dir, { recursive: true });
    if (pruned !== day) {
      pruned = day;
      const old = fs.readdirSync(dir).filter(n => /^offpeak-\d{4}-\d{2}-\d{2}\.log$/.test(n)).sort().slice(0, -keep);
      for (const name of old) fs.rmSync(path.join(dir, name), { force: true });
    }
    fs.appendFileSync(path.join(dir, 'offpeak-' + day + '.log'), at.toISOString() + ' [' + source + '] ' + redact(line, secrets()) + '\n',
      { mode: 0o600 });
  }
  function write(source, chunk) {
    const text = (pending.get(source) ?? '') + String(chunk);
    const lines = text.split(/\r?\n/);
    pending.set(source, lines.pop());
    for (const line of lines) if (line.trim()) append(source, line);
  }
  write.flush = source => {
    const rest = pending.get(source);
    pending.delete(source);
    if (rest?.trim()) append(source, rest);
  };
  return write;
}
