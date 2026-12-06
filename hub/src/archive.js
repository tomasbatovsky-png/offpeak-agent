import {inflateRawSync,crc32} from 'node:zlib';
import {lstatSync,mkdirSync,readFileSync,realpathSync,writeFileSync} from 'node:fs';
import {dirname,join,relative,resolve} from 'node:path';
import {digest} from './tokens.js';
import {check,mib} from './shared.js';
import {cleanText} from './leakscan.js';

const allowed=/\.(?:txt|md|csv|tsv|json|xml|html|css|js|mjs|cjs|py|ts|sql|yml|yaml|docx|xlsx|pptx|pdf|png|jpe?g|svg|zip)$/i;
const binary=/\.(?:docx|xlsx|pptx|pdf|png|jpe?g|zip)$/i;
const safe=ok=>check(ok,422);
export const archiveLimits={entries:10000,depth:32,file:25*mib,total:100*mib,packed:50*mib,ratio:200};
const strict={allowed,limits:archiveLimits,text:true};

function pathComponents(name) {
  safe(name.length<=4096 && !/\p{Cf}/u.test(name));
  const parts=name.replace(/\/$/,'').split('/');
  safe(parts.length<=archiveLimits.depth && parts.every(p=>p && !/[<>:"\\|?*\x00-\x1f]/.test(p) && !/[ .]$/.test(p)
    && Buffer.byteLength(p)<=255 && !/^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(p)));
  return parts;
}

/** Inspect ZIP32 in memory. Bind central and local entries before interpreting names or contents. */
export function scanArchive(bytes,{checkText}={}) {
  readArchive(bytes,checkText);
}

/** Read a structurally valid ZIP32 into a map of names to contents (null for directories). Names
 * pass the same path rules as deliveries; extensions and contents are left to the caller. */
export function archiveEntries(bytes,limits={}) {
  const entries=new Map();
  readArchive(bytes,undefined,(name,data)=>entries.set(name,data),{allowed:null,limits:{...archiveLimits,...limits},text:false});
  return entries;
}

/** Store-only ZIP32 with UTF-8 names. Directories are implicit. */
export function packEntries(files) {
  const local=[],central=[],names=new Set();
  let offset=0,size=0;
  for(const {name,data} of files) {
    if(names.has(name)) throw new Error('Duplicate archive entry: '+name);
    names.add(name);
    const path=Buffer.from(name),header=Buffer.alloc(30),index=Buffer.alloc(46);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20,4);
    header.writeUInt16LE(0x800,6);
    header.writeUInt16LE(33,12);
    header.writeUInt32LE(crc32(data),14);
    header.writeUInt32LE(data.length,18);
    header.writeUInt32LE(data.length,22);
    header.writeUInt16LE(path.length,26);
    index.writeUInt32LE(0x02014b50);
    index.writeUInt16LE(20,4);
    header.copy(index,6,4,30);
    index.writeUInt32LE(offset,42);
    local.push(header,path,data);
    central.push(index,path);
    offset+=30+path.length+data.length;
    size+=46+path.length;
  }
  const end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(names.size,8);
  end.writeUInt16LE(names.size,10);
  end.writeUInt32LE(size,12);
  end.writeUInt32LE(offset,16);
  return Buffer.concat([...local,...central,end]);
}

/** Validate the entire archive before writing. A replay may reuse identical regular files. */
export function extractArchive(bytes,target) {
  const entries=new Map();
  readArchive(bytes,undefined,(name,data)=>entries.set(name,data));
  const root=resolve(target);
  safe(!relative(dirname(root),realpathSync(dirname(root))));
  function directory(path) {
    const stat=lstatSync(path,{throwIfNoEntry:false});
    if(stat) safe(stat.isDirectory());
    else mkdirSync(path,{mode:0o700});
  }
  directory(root);
  const manifest=[];
  for(const [name,data] of entries) {
    const path=join(root,name.replace(/\/$/,''));
    if(data===null) directory(path);
    else {
      const stat=lstatSync(path,{throwIfNoEntry:false});
      if(stat) safe(stat.isFile() && stat.nlink===1 && stat.size===data.length && readFileSync(path).equals(data));
      else writeFileSync(path,data,{flag:'wx',mode:0o600});
    }
    manifest.push({name,sha256:data===null?null:digest(data)});
  }
  return manifest;
}

function readArchive(bytes,checkText,entry,policy=strict) {
  try { inspect(bytes,checkText,entry,policy); }
  catch (err) {
    if (['ERR_OUT_OF_RANGE','ERR_BUFFER_OUT_OF_BOUNDS','ERR_ENCODING_INVALID_ENCODED_DATA','Z_DATA_ERROR',
      'Z_BUF_ERROR','ERR_BUFFER_TOO_LARGE','Z_NEED_DICT'].includes(err.code)) check(false,422);
    throw err;
  }
}

function inspect(b,checkText,entry,{allowed:extensions,limits,text}) {
  safe(b.length>=22 && b.length<=limits.packed);
  const end=b.length-22;
  safe(b.readUInt32LE(end)===0x06054b50 && b.readUInt32LE(end+4)===0 && b.readUInt16LE(end+20)===0);
  const count=b.readUInt16LE(end+10), directory=b.readUInt32LE(end+16);
  safe(count && count<=limits.entries && count===b.readUInt16LE(end+8) && directory+b.readUInt32LE(end+12)===end);
  let cursor=directory, total=0, files=0, pathCount=0;
  const spans=[], names=new Set(), paths=new Map();
  for(let i=0;i<count;i++) {
    safe(b.readUInt32LE(cursor)===0x02014b50);
    const flags=b.readUInt16LE(cursor+8), method=b.readUInt16LE(cursor+10);
    const crc=b.readUInt32LE(cursor+16), packed=b.readUInt32LE(cursor+20), size=b.readUInt32LE(cursor+24);
    const n=b.readUInt16LE(cursor+28), extra=b.readUInt16LE(cursor+30), comment=b.readUInt16LE(cursor+32);
    const attr=b.readUInt32LE(cursor+38), local=b.readUInt32LE(cursor+42);
    const path=b.subarray(cursor+46,cursor+46+n);
    const name=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(path);
    const parts=pathComponents(name);
    checkText?.('',name);
    safe(cleanText('/'+name) && !names.has(name));
    names.add(name);
    // Include implicit directories in the entry budget and reject file/directory or case aliases.
    let siblings=paths,prefix='';
    for(const [index,part] of parts.entries()) {
      const dir=index<parts.length-1 || name.endsWith('/');
      const key=part.toLowerCase();
      prefix+=dir?part+'/':part;
      let node=siblings.get(key);
      if(node) safe(node.part===part && Boolean(node.children)===dir);
      else {
        safe(++pathCount<=limits.entries);
        node={part,children:dir?new Map():null};
        siblings.set(key,node);
        if(dir) entry?.(prefix,null);
      }
      siblings=node.children;
    }
    safe((flags & ~0x806)===0 && [0,8].includes(method) && b.readUInt16LE(cursor+34)===0);
    const kind=(attr>>>28);
    safe([0,4,8].includes(kind) && !(attr&0x400));
    safe(b.readUInt32LE(local)===0x04034b50 && b.readUInt16LE(local+6)===flags && b.readUInt16LE(local+8)===method);
    safe(b.readUInt32LE(local+14)===crc && b.readUInt32LE(local+18)===packed && b.readUInt32LE(local+22)===size);
    safe(b.readUInt16LE(local+26)===n && path.equals(b.subarray(local+30,local+30+n)));
    // Extra fields can override a reviewed path (Unicode path, ZIP64). Only timestamps/UIDs are accepted.
    function extras(start,length) {
      const stop=start+length;
      while(start<stop) {
        safe([0x5455,0x000a,0x7875].includes(b.readUInt16LE(start)));
        start+=4+b.readUInt16LE(start+2);
      }
      safe(start===stop);
    }
    const localExtra=b.readUInt16LE(local+28);
    extras(local+30+n,localExtra);
    extras(cursor+46+n,extra);
    const start=local+30+n+localExtra;
    safe(start+packed<=directory && size<=limits.file && (total+=size)<=limits.total
      && size<=packed*limits.ratio);
    const source=b.subarray(start,start+packed);
    const data=method===0 ? source : inflateRawSync(source,{maxOutputLength:Math.max(1,size)});
    safe(data.length===size && crc32(data)===crc);
    if(name.endsWith('/')) safe(size===0);
    else {
      files++;
      safe(!extensions || extensions.test(name));
      if(text && !binary.test(name)) {
        const encoding=data[0]===0xff && data[1]===0xfe ? 'utf-16le' : data[0]===0xfe && data[1]===0xff ? 'utf-16be':'utf-8';
        const value=new TextDecoder(encoding).decode(data);
        checkText?.(value,name);
        safe(cleanText(value));
      }
      entry?.(name,data);
    }
    spans.push([local,start+packed]);
    cursor+=46+n+extra+comment;
  }
  safe(files && cursor===end);
  let offset=0;
  for(const [start,stop] of spans.sort((a,b)=>a[0]-b[0])) {safe(offset===start); offset=stop;}
  safe(offset===directory);
}
