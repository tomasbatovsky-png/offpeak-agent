import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { Withheld } from './publication.js';
import { inside, physicalPath, REPO_DIR } from './config.js';
import { archiveLimits } from '../hub/src/archive.js';

/** Locate the directory entry itself, including a dangling task link. */
export function taskEntry(root, number, triage = false) {
  if (!Number.isSafeInteger(number) || number < 1) throw new Error('Invalid issue number');
  const dir = path.resolve(root, ...(triage ? ['_triage'] : []), String(number));
  const parent = path.dirname(dir);
  const repo = physicalPath(REPO_DIR);
  if (path.relative(parent, physicalPath(parent)) || inside(repo, dir) || inside(dir, repo)) throw new Error('Unsafe workspace ' + dir);
  return dir;
}

/** Work only in a physical directory. Retention can separately unlink a task link. */
export function taskDirectory(root, number, triage = false) {
  const dir = taskEntry(root, number, triage);
  if (path.relative(dir, physicalPath(dir))) throw new Error('Unsafe workspace ' + dir);
  return dir;
}

/** Each new attempt starts clean. Fix rounds reuse the same files. */
export function prepareWorkspace(root, number, triage = false, manifest = []) {
  const dir = taskDirectory(root, number, triage);
  if (manifest.length) {
    const saved=inputHashes(path.join(dir,'inputs'));
    if (saved.size!==manifest.length || manifest.some(f=>saved.get(f.name)!==f.sha256)) throw new Error('Hub inputs changed.');
    for (const name of fs.readdirSync(dir)) {
      if (name!=='inputs') fs.rmSync(path.join(dir,name),{recursive:true,force:true});
    }
  } else fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(triage ? dir : path.join(dir, 'out'), { recursive: true });
  return dir;
}

function inputHashes(dir) {
  if (!fs.lstatSync(dir).isDirectory()) throw new Error('Invalid hub input directory.');
  const hashes=new Map(),pending=[''];
  let previousBytes=0,buyerCount=0;
  while(pending.length) {
    const prefix=pending.pop();
    for (const base of fs.readdirSync(path.join(dir,prefix))) {
      const name=prefix+base,file=path.join(dir,name),stat=fs.lstatSync(file);
      if(hashes.size>=archiveLimits.entries+6) throw new Error('Too many hub inputs.');
      if(stat.isDirectory() && (prefix || name==='previous')) {
        hashes.set(name+'/',null);
        pending.push(name+'/');
      } else {
        if(!stat.isFile() || stat.nlink!==1) throw new Error('Invalid hub input.');
        if(prefix ? stat.size>archiveLimits.file || (previousBytes+=stat.size)>archiveLimits.total
          : stat.size>10*1024**2 || ++buyerCount>5) throw new Error('Hub input limit exceeded.');
        hashes.set(name,createHash('sha256').update(fs.readFileSync(file)).digest('hex'));
      }
    }
  }
  return hashes;
}

export function outputPath(file) {
  return typeof file === 'string' && file.startsWith('out/') && !/[\\:\x00]/.test(file)
    && file.split('/').every(part => part && part !== '.' && part !== '..' && part.toLowerCase() !== '.git');
}

/** Execute owns its reviewer evidence and scratch directory across fix rounds. */
export function guardInputs(dir, role) {
  function protectedEntries() {
    return fs.readdirSync(dir).filter(name => {
      if (name !== 'CHECKS.md' && name !== 'checks') return true;
      const stat = fs.lstatSync(path.join(dir, name));
      if (name === 'checks' ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1) {
        throw new Error('Invalid workspace entry: ' + name);
      }
      return role !== 'execute';
    });
  }
  const entries = protectedEntries();
  const inputs = new Map();
  const attachments=entries.includes('inputs') ? inputHashes(path.join(dir,'inputs')) : null;
  for (const name of entries) {
    if (name === 'out' || name==='inputs' || name === 'checks') continue;
    if (!['TASK.md', 'PLAN.md', 'CHECKS.md', 'triage.json', 'plan.json'].includes(name) && !/^verify-\d+\.json$/.test(name)) throw new Error('Unexpected workspace entry: ' + name);
    if (!fs.lstatSync(path.join(dir, name)).isFile()) throw new Error('Invalid workspace input: ' + name);
    inputs.set(name, fs.readFileSync(path.join(dir, name)));
  }
  return () => {
    if (path.relative(dir, fs.realpathSync(dir)) || protectedEntries().length !== entries.length) {
      throw new Error('Workspace changed outside out/');
    }
    for (const name of entries) {
      const file = path.join(dir, name);
      if (name==='inputs') {
        const current=inputHashes(file);
        if (current.size!==attachments.size || [...current].some(([n,h])=>attachments.get(n)!==h)) throw new Error('Hub inputs changed.');
        continue;
      }
      const stat = fs.lstatSync(file, { throwIfNoEntry: false });
      if (name === 'checks' && stat?.isDirectory()) continue;
      if (name === 'out' && stat?.isSymbolicLink()) throw new Withheld({type:'symlink', file:'out'});
      if (name === 'out' && stat?.isDirectory()) continue;
      const expected = inputs.get(name);
      if (!expected || !stat?.isFile() || stat.size !== expected.length || !expected.equals(fs.readFileSync(file))) {
        throw new Error('Workspace input changed: ' + name);
      }
    }
  };
}
