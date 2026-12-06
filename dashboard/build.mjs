import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { catalog } from '../hub/src/catalog.js';
import { previewCss, previewSvg } from '../hub/src/previews.js';

const root = dirname(fileURLToPath(import.meta.url));
const fonts = 'https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@62..125,400..800&family=Public+Sans:wght@400;500;600&display=swap';
const bans = [
  /\b(?:set|clear)(?:Timeout|Interval)\s*\(/, /(?<![\w$])(?:alert|confirm|prompt)\s*\(/,
  /\bwindow\.open\s*\(/, /\b(?:document|window)\.addEventListener\s*\(/,
  /\b(?:localStorage|sessionStorage)\b/, /\blocation\.reload\s*\(/, /type=\\?["']file/,
];

// Protect quoted text and regular expressions while retaining source line numbers.
const quoted = /"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\x60(?:\\[\s\S]|[^\x60\\])*\x60/;
const regexp = /(?<=(?:^|[(:,=;!&|?{]|=>|\breturn)\s*)\/(?![*/])(?:\\.|[^\\/\n[]|\[(?:\\.|[^\]\\])*\])+\/[a-z]*/m;
const comments = /\/\*[\s\S]*?\*\/|\/\/[^\n]*/;
const lexemes = new RegExp([quoted.source, regexp.source, comments.source].join('|'), 'gm');
function uncomment(source) {
  return source.replace(lexemes, token => /^\/[*/]/.test(token) ? token.replace(/[^\n]/g, ' ') : token);
}

function record(map, key, where, warnings) {
  if (map.has(key)) warnings.push(where + ': opakované meno ' + key + ' (' + map.get(key) + ')');
  else map.set(key, where);
}

// Additional bindings in a top-level declaration, including commas inside initializers.
function declarations(line) {
  const match = /^(?:var|const|let)\s+(.+)/.exec(line);
  if (!match) return [];
  const found = [];
  let depth = 0;
  let binding = true;
  const tokens = match[1].replace(lexemes, '0').match(/[\w$]+|[^\s]/g) || [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (binding) { found.push(token); binding = false; }
    if ('([{'.includes(token)) depth++;
    if (')]}'.includes(token)) depth--;
    if (!depth && token === ',') binding = true;
    if (!depth && token === ';') {
      if (!['var', 'const', 'let'].includes(tokens[i + 1])) break;
      binding = true;
      i++;
    }
  }
  return found;
}

function lint(file, src, { warnings, names, keys }) {
  const lines = src.trimEnd() === '' ? [] : src.replace(/\n$/, '').split('\n');
  if (lines.length > 300) warnings.push(file + ': ' + lines.length + ' riadkov');
  lines.forEach((line, i) => {
    if (/[\u2013\u2014]/u.test(line)) warnings.push(file + ':' + (i + 1) + ': dlhá pomlčka');
  });
  if (!file.endsWith('.js')) return;
  uncomment(src).split('\n').forEach((line, i) => {
    const where = file + ':' + (i + 1);
    const fn = /^(?:async\s+)?function\s+([\w$]+)/.exec(line);
    for (const name of fn ? [fn[1]] : declarations(line)) record(names, name, where, warnings);
    for (const m of line.matchAll(/\b(VIEWS|ACT|INP|CHG|NAVB)(?:\.([\w$]+)|\[\s*['"]([^'"]+)['"]\s*\])\s*=(?!=)/g)) {
      record(keys, m[1] + '.' + (m[2] || m[3]), where, warnings);
    }
    if (/^[1-8]\d-/.test(file)) {
      for (const rule of bans) {
        const hit = rule.exec(line);
        if (hit) warnings.push(where + ': zakázané ' + hit[0]);
      }
    }
  });
}

async function sources(ext) {
  const dir = join(root, 'src', ext);
  const files = (await readdir(dir)).filter(f => f.endsWith('.' + ext)).sort();
  return Promise.all(files.map(async file => ({
    file, src: (await readFile(join(dir, file), 'utf8')).replaceAll('\r\n', '\n'),
  })));
}

// Fold whitespace after punctuation. Leave ASI-sensitive boundaries and strings intact.
function compactJs(src) {
  const code = uncomment(src);
  const fold = part => part.replace(/([;{,(=:\[]|(?<!\+)\+)[ \t]*\n\s*/g, '$1 ')
    .replace(/}[ \t]*\n\s*(?=[}),;]|\b(?:else|catch|finally)\b)/g, '} ')
    .replace(/\n\s*\n/g, '\n');
  let out = '', start = 0;
  for (const m of code.matchAll(lexemes)) {
    out += fold(code.slice(start, m.index)) + m[0];
    start = m.index + m[0].length;
  }
  return (out + fold(code.slice(start))).trim();
}

export async function buildDashboard({out = join(root, 'dist/index.html'), strict = false, log = console.log} = {}) {
  const target = resolve(out);
  const warnings = [];
  const checks = {warnings, names:new Map(), keys:new Map()};
  const [css, js, fixture] = await Promise.all([
    sources('css'), sources('js'), readFile(join(root, 'demo/snapshot.json'), 'utf8'),
  ]);
  // The shared previews use the dashboard's own rule, fill, ink and accent tokens.
  css.push({ file: 'previews.css', src: previewCss });
  for (const { file, src } of [...css, ...js]) lint(file, src, checks);
  lint('snapshot.json', fixture, checks);
  const inlineJson = value => JSON.stringify(value).replaceAll('<', '\\u003c');
  const previews = Object.fromEntries(catalog.map(p => [p.id, previewSvg(p.preview)]));
  const script = ['(function () {', "'use strict';", 'var DEMO_SNAPSHOT = ' + inlineJson(JSON.parse(fixture)) + ';',
    'var SW_PREVIEWS = ' + inlineJson(previews) + ';',
    "var SW_TOKEN = '__SW_TOKEN__';", ...js.map(({ src }) => compactJs(src)), '})();']
    .join('\n').replace(/<\/script/gi, '<\\/script');
  const dir = await mkdtemp(join(tmpdir(), 'sw-check-'));
  try {
    const file = join(dir, 'dashboard.cjs');
    await writeFile(file, script);
    const check = spawnSync(process.execPath, ['--check', file], { stdio: 'inherit', windowsHide: true });
    if (check.error) throw check.error;
    if (check.status !== 0) return 1;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  const styles = css.map(({ src }) => src.replace(/\/\*[\s\S]*?\*\//g, '').trim().replace(/\s*\n\s*/g, ' '));
  const html = ['<!doctype html>', '<html lang="sk"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow">',
    '<title>Offpeak</title>', '<link rel="preconnect" href="https://fonts.googleapis.com">',
    '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>',
    '<link rel="stylesheet" href="' + fonts.replaceAll('&', '&amp;') + '">',
    '<style>', styles.join(' '), '</style></head><body>',
    '<noscript>Na zobrazenie prehľadu zapni JavaScript.</noscript>', '<script>', script, '</script></body></html>', '',
  ].join('\n');
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, html);
  log(target);
  log('CSS: ' + css.length + ', JS: ' + js.length + ', kontrola JS: OK');
  for (const warning of warnings) log(warning);
  log('Upozornenia: ' + warnings.length);
  return strict && warnings.length ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { out: { type: 'string' }, strict: { type: 'boolean' } } });
  process.exitCode = await buildDashboard(values);
}
