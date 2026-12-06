import test from 'node:test';
import assert from 'node:assert/strict';
import { scanFiles, scanText } from '../src/leakscan.js';

const paths = { home:'C:\\Users\\Owner', root:'D:/Jobs' };
test('secret patterns and literal paths in either slash form return only type and file', () => {
  const values = [...'pousr'].map(letter => 'gh' + letter + '_' + 'a'.repeat(20)).concat([
    'github_pat_'+'x'.repeat(20),'sk-'+'a'.repeat(20),'sk-ant-'+'x'.repeat(20),
    'AKIA'+'A'.repeat(16),'-----BEGIN OPENSSH PRIVATE KEY-----','xoxb-'+'a'.repeat(10),
    'c:/users/OWNER/sub', 'd:\\jOBs\\1',
  ]);
  for (const value of values) {
    const hit = scanText('prefix '+value, 'REPORT.md', paths);
    assert.ok(hit?.type, value); assert.equal(hit.file,'REPORT.md');
    assert.ok(!JSON.stringify(hit).includes(value));
  }
  assert.equal(scanText('ordinary contents', 'a', paths), null);
});

test('scan metadata for each file; skip binary contents and large text, reject links and size excess', () => {
  const mb = 1024*1024;
  const file = (name,size,kind='file',body='safe') => ({name,size,kind,read:() => body});
  const result = scanFiles([file('a.png',1,'file','sk-'+'a'.repeat(20)), file('big.txt',3*mb)],paths);
  assert.equal(result.hit,null); assert.deepEqual(result.skipped,['a.png','big.txt']);
  for (const files of [[file('a',1,'symlink')], [file('a',25*mb+1)], Array.from({length:5},(_,i)=>file(i+'.bin',21*mb)),
    [file('dir/note',100,'file','github_pat_'+'z'.repeat(20))]]) assert.ok(scanFiles(files,paths).hit);
});
