/** Turn `offpeak doctor` output into checks the wizard can explain. Lines are `name: detail`. */

const known = {
  'Seller terms': 'terms',
  'GitHub prihlásenie': 'gh',
  Codex: 'codex',
  'Claude auth': 'claudeKey',
  Claude: 'claudeCli',
  'git origin': 'gitOrigin',
  'git user.name': 'gitIdentity',
  'git user.email': 'gitIdentity',
};
const passed = new Set(['OK', 'API key mode (--bare)']);

/** @param {{code:number, stdout:string, stderr:string}} result @param {string} repo */
export function doctorReport({ code, stdout, stderr }, repo) {
  const checks = [];
  for (const line of String(stdout ?? '').split(/\r?\n/)) {
    const at = line.indexOf(': ');
    if (at < 1) continue;
    const name = line.slice(0, at), detail = line.slice(at + 2).trim().slice(0, 300);
    const id = Object.hasOwn(known, name) ? known[name] : name === repo && repo ? 'repo' : /^\w+ sandbox$/.test(name) ? 'sandbox' : null;
    if (id) checks.push({ id, name, ok: passed.has(detail), detail, help: 'help.' + id });
  }
  if (!checks.length && code !== 0) {
    checks.push({ id: 'config', name: 'config', ok: false, detail: String(stderr ?? '').trim().slice(0, 300), help: 'help.config' });
  }
  return { ok: code === 0, checks };
}
