import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

// Write beside the destination, then replace it. Readers see complete JSON or the previous revision.
export function writeArtifact(dir, name, data) {
  fs.mkdirSync(dir, {recursive:true});
  const file = path.join(dir,name), tmp = file + '.' + randomUUID();
  try {
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), {flag:'wx',mode:0o600});
    fs.renameSync(tmp,file);
  } finally { fs.rmSync(tmp,{force:true}); }
}

export function readArtifact(dir, name) {
  const file = path.join(dir,name);
  if (!fs.lstatSync(file,{throwIfNoEntry:false})?.isFile()) return null;
  try { return JSON.parse(fs.readFileSync(file,'utf8')); }
  catch (err) { if (err instanceof SyntaxError || err.code === 'ENOENT') return null; throw err; }
}
