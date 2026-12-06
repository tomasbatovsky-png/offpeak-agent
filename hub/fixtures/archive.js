import {crc32,deflateRawSync} from 'node:zlib';

/** One ordinary ZIP32 file, encoded independently of the delivery reader. */
export function archive(name='out/result.txt', text='Finished work', method=8) {
  const data=Buffer.from(text), path=Buffer.from(name);
  const compressed=method===8 ? deflateRawSync(data) : data;
  const local=Buffer.alloc(30), central=Buffer.alloc(46), end=Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50);
  local.writeUInt16LE(20,4);
  local.writeUInt16LE(method,8);
  local.writeUInt32LE(crc32(data),14);
  local.writeUInt32LE(compressed.length,18);
  local.writeUInt32LE(data.length,22);
  local.writeUInt16LE(path.length,26);
  central.writeUInt32LE(0x02014b50);
  local.copy(central,6,4,30);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(1,8);
  end.writeUInt16LE(1,10);
  end.writeUInt32LE(central.length+path.length,12);
  end.writeUInt32LE(local.length+path.length+compressed.length,16);
  return Buffer.concat([local,path,compressed,central,path,end]);
}
