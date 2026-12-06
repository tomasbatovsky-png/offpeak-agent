import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { assess } from '../src/review.js';
import { fixture, outputs } from './fakes.js';

function workspace(t) {
  const { dir } = fixture(t);
  const out = path.join(dir, 'out');
  fs.mkdirSync(out);
  const writeReport = text => fs.writeFileSync(path.join(out, 'REPORT.md'), text);
  writeReport('Done.');
  return {dir, out, writeReport, review: () => assess(outputs.plan, outputs.verify, dir)};
}

test('review requires a regular workspace CHECKS.md independently of the delivered report', t => {
  const {dir, out, review} = workspace(t);
  fs.writeFileSync(path.join(out, 'CHECKS.md'), 'Wrong location');
  assert.equal(review().verdict, 'fail');
  assert.deepEqual(review().fixes, ['Missing reviewer evidence: CHECKS.md']);
  fs.writeFileSync(path.join(dir, 'CHECKS.md'), 'a: out/REPORT.md says "Done."');
  assert.equal(review().verdict, 'pass');
});

test('report links and images must resolve to delivered files, including Markdown references', t => {
  const {dir, out, writeReport, review} = workspace(t);
  fs.writeFileSync(path.join(dir, 'CHECKS.md'), 'evidence');
  fs.writeFileSync(path.join(dir, 'TASK.md'), 'outside');
  fs.mkdirSync(path.join(out, 'assets'));
  fs.writeFileSync(path.join(out, 'assets', 'price (EUR).png'), 'image');
  const valid = [
    '[Open](./REPORT.md?download=1#start)', '![Figure](<assets/price (EUR).png> "Price")',
    '[Encoded](assets/price%20(EUR).png)', '[Web](https://example.test)', '[Web](HTTP://example.test)',
    '[Email](mailto:owner@example.test)', '[Call](tel:+1234)', '[Here](#section)',
    '`[example](absent.txt)`', '```md\n![example](absent.png)\n```',
    '[Unused]: nowhere.txt',
  ];
  writeReport(valid.join('\n\n'));
  assert.equal(review().verdict, 'pass');
  fs.symlinkSync(dir, path.join(out, 'linked'), 'junction');
  const broken = ['../TASK.md#brief', 'assets/missing.png?size=2', '%2e%2e/CHECKS.md',
    'linked/TASK.md', 'missing(reference).pdf', '../plan.json'];
  writeReport([...valid, '[Brief](' + broken[0] + ') ![Diagram](' + broken[1] + ')',
    '[Evidence](' + broken[2] + ') [Task](' + broken[3] + ')',
    '![Figure][image] and [Plan].', '[image]: ' + broken[4] + ' "figure"', '[Plan]: ' + broken[5],
  ].join('\n\n'));
  assert.deepEqual(review().fixes.sort(), broken.map(s => 'Fix broken link in out/REPORT.md: ' + s).sort());
  assert.equal(review().verdict, 'fail');
});

test('links in Windows UTF-16 reports are checked before delivery', t => {
  const {dir, out, review} = workspace(t);
  fs.writeFileSync(path.join(dir, 'CHECKS.md'), 'evidence');
  fs.writeFileSync(path.join(out, 'REPORT.md'), '\ufeff[Missing](gone.txt)', 'utf16le');
  assert.deepEqual(review().fixes, ['Fix broken link in out/REPORT.md: gone.txt']);
});

test('report review resolves references defined inside block quotes and list items',t=>{
  const {dir,writeReport,review}=workspace(t);
  fs.writeFileSync(path.join(dir,'CHECKS.md'),'evidence');
  writeReport(['[full][GUIDE] ![logo][] [Plan] ![Photo][IMG] [Appendix] [literal]',
    '> [guide]: <missing guide.pdf>','- [LOGO]: logo.svg','1. [plan]: ../PLAN.md',
    '> - [img]: <assets/missing photo.jpg>','- > [appendix]: appendix.pdf','> [unused]: unused.pdf',
    '```md\n> [literal]: example.pdf\n```'].join('\n\n'));
  assert.deepEqual(review().fixes,['missing guide.pdf','logo.svg','../PLAN.md','assets/missing photo.jpg','appendix.pdf']
    .map(target=>'Fix broken link in out/REPORT.md: '+target));
});

test('literal links in comments and code examples do not hide links to missing deliverables', t => {
  const {dir, writeReport, review} = workspace(t);
  fs.writeFileSync(path.join(dir, 'CHECKS.md'), 'evidence');
  writeReport('<!-- [draft](placeholder.txt) -->\n\n    [sample](example.txt)\n\n```snippet``` [Open](missing.pdf)');
  assert.deepEqual(review().fixes, ['Fix broken link in out/REPORT.md: missing.pdf']);
});
