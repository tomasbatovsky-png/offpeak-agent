import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('page headings use the compact Archivo size at all viewport widths', () => {
  const shell = fs.readFileSync(new URL('../dashboard/src/css/10-shell.css', import.meta.url), 'utf8');
  const headings = [...shell.matchAll(/\.head-t h1\s*\{([^}]+)}/g)].map(m => m[1]).join('\n');
  assert.match(headings, /font-size:\s*1\.625rem;/);
  assert.match(headings, /font-stretch:\s*112%;/);
  assert.match(headings, /font-weight:\s*700;/);
});

test('below 900 px Cenník stacks the seller share and omits empty measurement lines', () => {
  const css = fs.readFileSync(new URL('../dashboard/src/css/60-dashboard.css', import.meta.url), 'utf8');
  const mobile = /@media\s*\(width < 900px\)\s*\{((?:[^{}]|\{[^{}]*\})*)\}/.exec(css)?.[1];
  assert.ok(mobile);
  assert.match(mobile, /\.catalog tbody tr\s*\{[^}]*grid-template-columns: minmax\(0, 1fr\) auto/);
  assert.match(mobile, /\.catalog-buyer\s*\{[^}]*grid-column: 2; grid-row: 1/);
  assert.doesNotMatch(mobile, /\.catalog-buyer\b[^{}]*\{[^}]*(?:display:\s*none|visibility:\s*hidden)/);
  assert.match(mobile, /\.catalog-seller\s*\{[^}]*grid-column: 2; grid-row: 2/);
  assert.match(mobile, /\.catalog-comparison:has\(\.catalog-empty\)\s*\{\s*display: none/);
});

test('390 px keeps the drawer, scrollable timetable, readable task titles and touch targets', () => {
  const dir = new URL('../dashboard/src/css/',import.meta.url);
  const css = fs.readdirSync(dir).sort().map(f => fs.readFileSync(new URL(f,dir),'utf8')).join('\n');
  const width = 390;
  const smallScreens = [...css.matchAll(/@media\s*\(max-width:\s*(\d+)px\)\s*\{((?:[^{}]|\{[^{}]*\})*)\}/g)]
    .filter(match => width <= Number(match[1]) && Number(match[1]) <= 720);
  const mobile = smallScreens.map(match => match[2]).join('\n');
  for (const rule of [/\.rail\s*\{[^}]*translateX\(-100%\)/, /\.rail\.open\s*\{[^}]*transform:/,
    /\.only-m\s*\{[^}]*inline-flex/, /\.grid\.c4[^{]*\{[^}]*grid-template-columns:/,
    /\.grid\.c2\b[^{]*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);/,
    /\.head-a\s*\{[^}]*flex-wrap:\s*wrap/, /\.tbl[^{]*\{[^}]*overflow-x:\s*auto/,
    /\.scroll-x[^{]*\{[^}]*overflow-x:\s*auto/, /\.btn[^{]*\{[^}]*min-height:\s*40px/,
    /\.sw-task\s*\{[^}]*min-width:\s*10rem/, /\.shell\s*\{[^}]*overflow-x:\s*clip/]) {
    assert.match(mobile,rule);
  }
});
