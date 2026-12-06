// Pure rules. The caller supplies file metadata and a lazy reader so skipped files never enter memory.
const patterns = [
  ['github-token', /gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}/],
  ['api-key', /sk-(?:ant-)?[A-Za-z0-9_-]{20,}/],
  ['aws-key', /AKIA[0-9A-Z]{16}/],
  ['private-key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['slack-token', /xox[baprs]-[A-Za-z0-9-]{10,}/],
];
const binary = /\.(?:png|jpe?g|gif|webp|ico|bmp|tiff?|pdf|zip|gz|bz2|7z|rar|tar|docx?|xlsx?|pptx?|od[stp]|mp[34]|mov|avi|wav|woff2?|ttf|bin|exe|dll|so)$/i;
const mb = 1024 * 1024;
const normalized = s => s.replaceAll('\\', '/').toLowerCase();

/** Classify a path relative to the delivery root. */
export function providerConfigType(name) {
  const relative = normalized(name);
  const parts = relative.split('/');
  if (parts.includes('.claude') || parts.includes('.mcp.json')) return 'claude-config';
  if (parts.includes('.codex') || relative === 'agents.md') return 'codex-config';
  return null;
}

function category(value, paths) {
  for (const [type, re] of patterns) if (re.test(value)) return type;
  const text = normalized(value);
  for (const key of ['home','root']) {
    if (paths[key] && text.includes(normalized(paths[key]))) return key + '-path';
  }
  return null;
}

/** Agents often cite absolute paths inside their own task workspace; show them as ./ instead.
 * Only this task's directory is rewritten, so any other local path is still caught by scanText. */
export function relativizeWorkspace(text, cwd) {
  const base = String(cwd).replaceAll('\\', '/').replace(/\/+$/, '');
  const escaped = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replaceAll('/', '[\\\\/]');
  return String(text).replace(new RegExp(escaped + '(?:[\\\\/]([^\\s`"\')\\]|]*))?', 'gi'),
    (_, rest) => './' + (rest ?? '').replaceAll('\\', '/')).replace(/\.\/(?=[\s;,.)]|$)/g, '.');
}

export function scanText(value, file, paths) {
  const nameHit = providerConfigType(file) ?? category(file, paths);
  const type = nameHit ?? category(value, paths);
  return type ? { type, file: nameHit ? '[skryté]' : file } : null;
}

export function scanFiles(files, paths) {
  let total = 0;
  const skipped = [];
  for (const { name, kind, size, read } of files) {
    let hit = scanText('', name, paths);
    if (!hit && kind !== 'directory') {
      total += size;
      const type = kind !== 'file' ? kind : size > 25 * mb ? 'file-size' : total > 100 * mb ? 'total-size' : null;
      if (type) hit = {type, file:name};
      else if (binary.test(name) || size > 2 * mb) skipped.push(name);
      else hit = scanText(read(), name, paths);
    }
    if (hit) return { hit, skipped };
  }
  return { hit:null, skipped };
}
