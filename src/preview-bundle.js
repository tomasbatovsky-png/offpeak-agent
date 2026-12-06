import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { REPO_DIR } from './config.js';
import { publication, Withheld } from './publication.js';
import { saveArchive } from './outbox.js';
import { captureScreenshots, findBrowser } from './browser.js';
import { providerConfigType } from './leakscan.js';
import { archiveEntries, packEntries } from '../hub/src/archive.js';
import { cleanText, redactBrief } from '../hub/src/leakscan.js';
import { escape } from '../hub/src/shared.js';
import { extensionOf, isTextFile, previewKind, previewLimits, previewVersion, screenshotSizes, siteTypes, validScreenshot }
  from '../hub/src/preview-rules.js';

const { version } = JSON.parse(fs.readFileSync(path.join(REPO_DIR, 'package.json'), 'utf8'));
const portable = name => name && !/[<>:"/\\|?*\x00-\x1f]|\p{Cf}/u.test(name) && !/[ .]$/.test(name) && Buffer.byteLength(name) <= 255
  && !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name);

/** Regular files below `dir` as posix paths, skipping links and names a ZIP entry could not carry. */
function listFiles(dir, prefix = '') {
  const files = [];
  for (const name of fs.readdirSync(path.join(dir, prefix)).sort()) {
    const relative = prefix ? prefix + '/' + name : name;
    const stat = fs.lstatSync(path.join(dir, relative));
    if (!portable(name) || providerConfigType(relative)) continue;
    if (stat.isDirectory()) files.push(...listFiles(dir, relative));
    else if (stat.isFile()) files.push({ name: relative, size: stat.size });
  }
  return files;
}

/** First ≤30 % of the text and at most 1500 characters, ending at the last paragraph or sentence boundary. */
export function excerpt(text) {
  text = String(text).replace(/\r\n?/g, '\n').trim();
  const limit = Math.min(previewLimits.excerptChars, Math.floor(text.length * previewLimits.share));
  if (limit <= 0) return '';
  const head = text.slice(0, limit + 1);
  let cut = head.lastIndexOf('\n\n', limit);
  for (const match of head.matchAll(/[.!?…](?=\s)/g)) if (match.index < limit) cut = Math.max(cut, match.index + 1);
  return cut > 0 ? text.slice(0, cut).trimEnd() : '';
}

const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
// A malformed numeric reference (surrogate or beyond Unicode) is dropped rather than failing the excerpt.
const codePoint = n => Number.isSafeInteger(n) && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '';
/** Plain text of a DOCX body: paragraphs, tabs and breaks, without formatting. */
export function docxText(bytes) {
  const xml = archiveEntries(bytes).get('word/document.xml');
  if (!xml) return '';
  return xml.toString('utf8').replace(/<w:tab\/>/g, '\t').replace(/<w:br\/>/g, '\n').replace(/<\/w:p>/g, '\n\n')
    .replace(/<[^>]*>/g, '').replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (match, dec, hex, name) =>
      dec || hex ? codePoint(dec ? Number(dec) : parseInt(hex, 16)) : entities[name] ?? match)
    .replace(/\n{3,}/g, '\n\n').trim();
}

/** Split delimited text into records of cells, honouring double quotes. */
function parseDelimited(text, delimiter) {
  const records = [];
  let record = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === delimiter) { record.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      record.push(cell); records.push(record); record = []; cell = '';
    } else cell += c;
  }
  if (cell || record.length) { record.push(cell); records.push(record); }
  return records.filter(r => r.some(Boolean));
}

/** Header plus min(3 rows, 30 % of rows). */
export function sampleRows(text, delimiter) {
  const [header, ...rows] = parseDelimited(text.replace(/^﻿/, ''), delimiter);
  if (!header) return [];
  return [header, ...rows.slice(0, Math.min(previewLimits.sampleRows, Math.floor(rows.length * previewLimits.share)))];
}

const csvCell = cell => /[",\r\n]/.test(cell) ? '"' + cell.replaceAll('"', '""') + '"' : cell;
const toCsv = rows => rows.map(row => row.map(csvCell).join(',')).join('\n') + '\n';
const tablePage = rows => '<!doctype html><html><head><meta charset="utf-8"><style>body{font:16px sans-serif;margin:24px;color:#1d1d1f}' +
  'table{border-collapse:collapse}th,td{border:1px solid #d0d0d0;padding:6px 10px;text-align:left}th{background:#f2f2f2}</style></head><body><table><thead><tr>' +
  rows[0].map(c => '<th>' + escape(c) + '</th>').join('') + '</tr></thead><tbody>' +
  rows.slice(1).map(r => '<tr>' + r.map(c => '<td>' + escape(c) + '</td>').join('') + '</tr>').join('') + '</tbody></table></body></html>';

const largest = (files, test) => files.filter(test).sort((a, b) => b.size - a.size || a.name.localeCompare(b.name))[0];

/**
 * Build `target` (a new directory) from the delivered output files only.
 * @param {{outDir:string,target:string,preset?:string|null,brief?:string,check:(text:string,name:string)=>void,
 *   capture?:((siteDir:string,shots:{file:string,width:number,height:number,page?:string}[])=>Promise<void>)|null,maxBytes?:number}} options
 */
export async function buildPreview({ outDir, target, preset, brief = '', check, capture = null, maxBytes = previewLimits.total }) {
  const files = listFiles(outDir);
  const withheld = [];
  let kind = previewKind(preset);
  fs.mkdirSync(target);
  const write = (name, data) => {
    fs.mkdirSync(path.dirname(path.join(target, name)), { recursive: true });
    fs.writeFileSync(path.join(target, name), data, { flag: 'wx' });
  };
  /** Text passes the agent's leak scan and the hub's secret rules, or is withheld. */
  const safeText = (text, name) => {
    try { check(text, name); }
    catch (err) { if (err instanceof Withheld) { withheld.push({ name, reason: 'leak-scan' }); return false; } throw err; }
    if (cleanText(text)) return true;
    withheld.push({ name, reason: 'leak-scan' });
    return false;
  };
  async function screenshots(siteDir, names, page) {
    if (!capture) return;
    const sizes = screenshotSizes[kind];
    await capture(siteDir, names.map(name => ({ file: path.join(target, name), width: sizes[name][0], height: sizes[name][1], page })));
    for (const name of names) {
      const file = path.join(target, name);
      const bytes = fs.lstatSync(file, { throwIfNoEntry: false })?.isFile() ? fs.readFileSync(file) : null;
      if (bytes && validScreenshot(kind, name, bytes)) continue;
      fs.rmSync(file, { force: true });
      withheld.push({ name, reason: bytes && bytes.length > previewLimits.screenshot ? 'screenshot-size' : 'screenshot-invalid' });
    }
  }

  if (kind === 'site') {
    const index = files.filter(f => path.posix.basename(f.name) === 'index.html')
      .sort((a, b) => a.name.split('/').length - b.name.split('/').length || a.name.localeCompare(b.name))[0];
    const root = index ? path.posix.dirname(index.name) : null;
    const site = index ? files.filter(f => (root === '.' || f.name.startsWith(root + '/')) && Object.hasOwn(siteTypes, extensionOf(f.name))) : [];
    if (!index || site.reduce((sum, f) => sum + f.size, 0) > previewLimits.site) kind = 'summary';
    else {
      for (const file of site) {
        const relative = root === '.' ? file.name : file.name.slice(root.length + 1);
        const bytes = fs.readFileSync(path.join(outDir, file.name));
        if (isTextFile(file.name) && !safeText(bytes.toString('utf8'), 'site/' + relative)) continue;
        write('site/' + relative, bytes);
      }
      if (fs.existsSync(path.join(target, 'site', 'index.html'))) await screenshots(path.join(target, 'site'), ['desktop.png', 'mobile.png'], 'index.html');
      else kind = 'summary';
    }
  } else if (kind === 'text') {
    const main = largest(files, f => /\.(?:md|txt|docx)$/i.test(f.name) && f.name.toLowerCase() !== 'report.md' && f.size <= previewLimits.text * 64);
    let text = '';
    if (main) {
      const bytes = fs.readFileSync(path.join(outDir, main.name));
      try { text = excerpt(/\.docx$/i.test(main.name) ? docxText(bytes) : bytes.toString('utf8')); }
      catch (err) { if (err.status !== 422) throw err; }
    }
    if (!text) kind = 'summary';
    else if (safeText(text, 'excerpt.md')) write('excerpt.md', text + '\n');
  } else if (kind === 'table') {
    const main = largest(files, f => /\.(?:csv|tsv)$/i.test(f.name) && f.size <= previewLimits.text * 64);
    const rows = main ? sampleRows(fs.readFileSync(path.join(outDir, main.name), 'utf8'), /\.tsv$/i.test(main.name) ? '\t' : ',') : [];
    while (rows.length > 1 && Buffer.byteLength(toCsv(rows)) > previewLimits.sampleBytes) rows.pop();
    if (!rows.length || Buffer.byteLength(toCsv(rows)) > previewLimits.sampleBytes) kind = 'summary';
    else if (safeText(toCsv(rows), 'sample.csv')) {
      write('sample.csv', toCsv(rows));
      const page = fs.mkdtempSync(path.join(os.tmpdir(), 'offpeak-table-'));
      try {
        fs.writeFileSync(path.join(page, 'index.html'), tablePage(rows));
        await screenshots(page, ['table.png'], 'index.html');
      } finally { fs.rmSync(page, { recursive: true, force: true }); }
    }
  }
  if (kind === 'summary') {
    for (const name of fs.readdirSync(target)) fs.rmSync(path.join(target, name), { recursive: true, force: true });
    withheld.length = 0;
  }
  write('summary.json', JSON.stringify({ files: files.length, bytes: files.reduce((sum, f) => sum + f.size, 0) }));
  const emailSafe = redactBrief(brief) === brief;
  const manifestFor = () => ({ version: previewVersion, generator: 'offpeak-agent/' + version, kind, emailSafe,
    files: listFiles(target).map(({ name, size }) => ({ name, size,
      sha256: createHash('sha256').update(fs.readFileSync(path.join(target, name))).digest('hex') })), withheld });
  const encode = manifest => JSON.stringify(manifest, null, 2) + '\n';
  // The cap applies to the packed ZIP: store-only entries cost 76 bytes plus the name twice, and the end record 22.
  const zipSize = entries => entries.reduce((sum, f) => sum + 76 + 2 * Buffer.byteLength(f.name) + f.size, 22);
  const fits = () => {
    const manifest = manifestFor();
    return zipSize([...manifest.files, { name: 'manifest.json', size: Buffer.byteLength(encode(manifest)) }]) <= maxBytes;
  };
  // Keep the bundle within the cap: screenshots go first, then everything but the summary.
  for (const name of Object.keys(screenshotSizes[kind] ?? {})) {
    if (fits()) break;
    if (fs.existsSync(path.join(target, name))) {
      fs.rmSync(path.join(target, name));
      withheld.push({ name, reason: 'total-size' });
    }
  }
  if (!fits()) {
    for (const name of fs.readdirSync(target)) if (name !== 'summary.json') fs.rmSync(path.join(target, name), { recursive: true, force: true });
    kind = 'summary';
    withheld.length = 0;
  }
  const manifest = manifestFor();
  write('manifest.json', encode(manifest));
  return manifest;
}

/** The upload part: a ZIP of the preview directory's files. */
export function packPreview(dir) {
  return packEntries(listFiles(dir).map(({ name }) => ({ name, data: fs.readFileSync(path.join(dir, name)) })));
}

/** Build, pack and save `<issue>-<slug>.preview.zip` next to the delivery ZIP. Returns its file name. */
export async function preparePreview(deps, { outDir, number, slug, lease }) {
  const { cfg } = deps, env = deps.env ?? process.env;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'offpeak-preview-'));
  try {
    const browser = cfg.preview.screenshots === 'auto' ? (deps.findBrowser ?? findBrowser)({ cfg, env, platform: deps.platform }) : null;
    const capture = browser ? (deps.captureScreenshots ?? captureScreenshots)({ browser, env, tmp }) : null;
    const target = path.join(tmp, 'preview');
    await buildPreview({ outDir, target, preset: lease.preset, brief: lease.originalBrief ?? '', check: publication(deps).check, capture,
      maxBytes: cfg.preview.maxBytes });
    return saveArchive(cfg.workspace.root, null, number, slug, packPreview(target), '.preview.zip');
  } finally { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
}
