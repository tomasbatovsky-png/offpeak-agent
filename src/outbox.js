import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { physicalPath } from './config.js';
import { rejectProviderConfigPath, Withheld } from './publication.js';

const portable = name => name && !/[<>:"/\\|?*\x00-\x1f]/.test(name) && !/[ .]$/.test(name)
  && !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name);

/** Store-only ZIP32 with UTF-8 filenames. Call on the scanned publication tree. */
export function packOutput(dir) {
  const local = [], central = [];
  let offset = 0, centralSize = 0, count = 0;
  function visit(file, relative) {
    rejectProviderConfigPath(relative);
    const stat = fs.lstatSync(file);
    if (!stat.isDirectory() && !stat.isFile()) throw new Withheld({type:'symlink',file:relative});
    const name = Buffer.from(path.posix.join('out', relative) + (stat.isDirectory() ? '/' : ''));
    if (name.length > 65535 || ++count > 65535) throw new Error('Výstup prekračuje rozsah archívu ZIP.');
    const data = stat.isDirectory() ? Buffer.alloc(0) : fs.readFileSync(file);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20,4);
    header.writeUInt16LE(0x800,6); // UTF-8
    header.writeUInt16LE(33,12); // 1980-01-01
    header.writeUInt32LE(crc32(data),14);
    header.writeUInt32LE(data.length,18);
    header.writeUInt32LE(data.length,22);
    header.writeUInt16LE(name.length,26);
    const index = Buffer.alloc(46);
    index.writeUInt32LE(0x02014b50);
    index.writeUInt16LE(20,4);
    header.copy(index,6,4,30);
    index.writeUInt32LE(stat.isDirectory() ? 16 : 0,38);
    index.writeUInt32LE(offset,42);
    local.push(header,name,data);
    central.push(index,name);
    offset += header.length + name.length + data.length;
    centralSize += index.length + name.length;
    if (stat.isDirectory()) {
      for (const child of fs.readdirSync(file)) {
        if (!portable(child)) throw new Withheld({type:'zip-path',file:'out'});
        visit(path.join(file,child), path.posix.join(relative,child));
      }
    }
  }
  visit(dir,'');
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(count,8);
  end.writeUInt16LE(count,10);
  end.writeUInt32LE(centralSize,12);
  end.writeUInt32LE(offset,16);
  return Buffer.concat([...local,...central,end]);
}

export function saveArchive(root, nick, number, slug, bytes, suffix = '.zip') {
  if (!Number.isSafeInteger(number) || number < 1 || !/^[a-z0-9-]+$/.test(slug)) throw new Error('Neplatný názov archívu.');
  let folder = nick || 'bez-mena';
  if (!portable(folder) || Buffer.byteLength(folder) > 160 || folder.startsWith('~')) {
    folder = '~' + createHash('sha256').update(folder).digest('hex');
  }
  const dir = path.resolve(root,'_outbox',folder);
  const target = path.join(dir,number + '-' + slug + suffix);
  if (path.relative(target,physicalPath(target))) throw new Withheld({type:'symlink',file:'_outbox'});
  fs.mkdirSync(dir,{recursive:true});
  const tmp = path.join(dir, randomUUID() + '.tmp');
  try {
    fs.writeFileSync(tmp,bytes,{flag:'wx',mode:0o600});
    fs.renameSync(tmp,target);
  } finally { fs.rmSync(tmp,{force:true}); }
  return path.basename(target);
}
