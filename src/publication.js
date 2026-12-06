import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { providerConfigType, scanFiles, scanText } from './leakscan.js';
import { marker } from './comments.js';
import { contactRedactor } from '../hub/src/leakscan.js';

export class Withheld extends Error {
  constructor({ type, file }) {
    super('Výstup zadržaný: kontrola našla citlivý údaj (typ: ' + type + ', súbor: ' + file + ')');
  }
}

export function rejectProviderConfigPath(name) {
  const type = providerConfigType(name);
  if (type) throw new Withheld({ type, file: 'out' });
}

export function readText(file) {
  const bytes = fs.readFileSync(file);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  return bytes.toString('utf8');
}

function* entries(root, relative = '') {
  const file = path.join(root, relative);
  const stat = fs.lstatSync(file);
  const kind = stat.isSymbolicLink() ? 'symlink' : stat.isDirectory() ? 'directory' : stat.isFile() ? 'file' : 'special';
  yield { name: relative || 'out', size: stat.size, kind, read: () => readText(file) };
  if (kind === 'directory') {
    for (const child of fs.readdirSync(file)) yield* entries(root, path.posix.join(relative, child));
  }
}

export function leaseFor(store, issue) {
  return Object.values(store?.loadState().hubTasks ?? {}).find(t=>t.issue===issue.number);
}

export function hubIssue(issue, lease) {
  return Boolean(lease) || issue.title?.startsWith('[hub:');
}

export function reviewRedactor(brief) {
  return contactRedactor(brief,{omitBrief:true});
}

/** Project JSON evidence without changing its keys, numbers or booleans. */
export function redactStrings(value,redact) {
  if(typeof value==='string') return redact(value);
  if(Array.isArray(value)) return value.map(item=>redactStrings(item,redact));
  if(value && typeof value==='object') return Object.fromEntries(
    Object.entries(value).map(([key,item])=>[key,redactStrings(item,redact)]));
  return value;
}

/** GitHub comments and deliverables share the secret scan. Only comments redact hub contacts. */
export function publication({ gh, cfg, store, home = os.homedir() }) {
  const paths = { home, root: path.resolve(cfg.workspace.root) };
  function check(text, source) {
    const hit = scanText(text, source, paths);
    if (hit) throw new Withheld(hit);
  }
  return {
    check,
    checkOutput(dir) {
      const {hit, skipped} = scanFiles(entries(dir), paths);
      if (hit) throw new Withheld(hit);
      return skipped;
    },
    comment(issue, kind, body) {
      const lease=leaseFor(store,issue);
      if (hubIssue(issue,lease)) body=contactRedactor(lease?.originalBrief,{scrubDigits:true})(body);
      const full = marker(kind) + '\n' + body;
      check(full, 'komentár');
      return gh.comment(issue.number, full.slice(0, 60000));
    },
  };
}

export function hasDeliverable(dir) {
  if (!fs.lstatSync(dir, { throwIfNoEntry:false })?.isDirectory()) return false;
  for (const entry of entries(dir)) if (entry.kind === 'file') return true;
  return false;
}
