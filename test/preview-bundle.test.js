import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { png } from './fakes.js';
import { buildPreview, excerpt, packPreview, sampleRows } from '../src/preview-bundle.js';
import { legacyUploadFits } from '../src/hub-task.js';
import { browserArgs, captureScreenshots, findBrowser, staticServer } from '../src/browser.js';
import { previewKind, pngSize, screenshotSizes } from '../hub/src/preview-rules.js';
import { archiveEntries, packEntries } from '../hub/src/archive.js';
import { Withheld } from '../src/publication.js';

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'offpeak-preview-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function output(t, files) {
  const root = temp(t), out = path.join(root, 'out');
  for (const [name, data] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(out, name)), { recursive: true });
    fs.writeFileSync(path.join(out, name), data);
  }
  return { root, out, target: path.join(root, 'preview') };
}

const check = (text, name) => { if (new RegExp('gh' + 'p_[A-Za-z0-9]{20,}').test(text)) throw new Withheld({ type: 'github-token', file: name }); };
const fakeCapture = (calls, size = png) => async (siteDir, shots) => {
  calls.push({ siteDir, files: fs.readdirSync(siteDir).sort(), shots: shots.map(s => [path.basename(s.file), s.width, s.height]) });
  for (const shot of shots) fs.writeFileSync(shot.file, size(shot.width, shot.height));
};
const read = (target, name) => fs.readFileSync(path.join(target, name), 'utf8');
const manifest = target => JSON.parse(read(target, 'manifest.json'));

test('every catalog preset maps to one preview kind and custom work gets the generic summary', () => {
  assert.deepEqual(['web', 'web-edit', 'tool'].map(previewKind), ['site', 'site', 'site']);
  assert.deepEqual(['copy', 'translate', 'summary', 'cv', 'research'].map(previewKind), Array(5).fill('text'));
  assert.deepEqual(['table', 'products'].map(previewKind), ['table', 'table']);
  for (const preset of [null, undefined, '', 'custom', 'toString', '__proto__']) assert.equal(previewKind(preset), 'summary');
});

test('PNG validation reads the signature and IHDR dimensions only', () => {
  assert.deepEqual(pngSize(png(1280, 800)), { width: 1280, height: 800 });
  const broken = png(10, 10); broken[1] = 0;
  for (const bytes of [broken, Buffer.from('GIF89a'), png(0, 5), Buffer.alloc(0)]) assert.equal(pngSize(bytes), null);
});

test('a static site preview copies only web files from the site root and adds validated screenshots', async t => {
  const files = { 'index.html': '<h1>Pekáreň</h1>', 'style.css': 'h1{color:red}', 'img/logo.svg': '<svg/>',
    'fonts/a.woff2': 'font', 'README.md': '# Návod', 'deploy.py': 'print(1)', 'tests/run.js': 'x' };
  const { out, target } = output(t, files);
  const calls = [];
  const result = await buildPreview({ outDir: out, target, preset: 'web', brief: 'Stránka pre pekáreň', check, capture: fakeCapture(calls) });
  assert.equal(result.kind, 'site');
  assert.deepEqual(fs.readdirSync(path.join(target, 'site'), { recursive: true }).map(n => n.replaceAll('\\', '/')).sort(),
    ['fonts', 'fonts/a.woff2', 'img', 'img/logo.svg', 'index.html', 'style.css', 'tests', 'tests/run.js']);
  assert.deepEqual(calls[0].shots, [['desktop.png', 1280, 800], ['mobile.png', 500, 844]]);
  assert.equal(calls[0].siteDir, path.join(target, 'site'));
  const m = manifest(target);
  assert.equal(m.version, 1); assert.equal(m.kind, 'site'); assert.equal(m.emailSafe, true);
  assert.match(m.generator, /^offpeak-agent\/\d+\.\d+\.\d+$/);
  for (const file of m.files) {
    const bytes = fs.readFileSync(path.join(target, file.name));
    assert.equal(file.size, bytes.length);
    assert.equal(file.sha256, createHash('sha256').update(bytes).digest('hex'));
  }
  assert.ok(m.files.some(f => f.name === 'desktop.png') && m.files.some(f => f.name === 'mobile.png'));
  assert.deepEqual(JSON.parse(read(target, 'summary.json')),
    { files: 7, bytes: Object.values(files).reduce((sum, text) => sum + Buffer.byteLength(text), 0) });
});

test('without a browser, or with screenshots off, the site preview ships the copy and no images', async t => {
  for (const capture of [null, undefined]) {
    const { out, target } = output(t, { 'site/index.html': '<p>Hi</p>', 'site/app.js': 'go()' });
    const result = await buildPreview({ outDir: out, target, preset: 'tool', brief: 'x', check, capture });
    assert.equal(result.kind, 'site');
    assert.deepEqual(fs.readdirSync(path.join(target, 'site')).sort(), ['app.js', 'index.html']);
    assert.ok(!fs.existsSync(path.join(target, 'desktop.png')));
  }
});

test('invalid, wrong-sized or oversized screenshots are dropped and recorded', async t => {
  for (const [size, reason] of [[() => Buffer.from('not a png'), 'screenshot-invalid'], [() => png(800, 600), 'screenshot-invalid'],
    [(w, h) => png(w, h, 410 * 1024), 'screenshot-size']]) {
    const { out, target } = output(t, { 'index.html': '<p>Hi</p>' });
    await buildPreview({ outDir: out, target, preset: 'web', brief: 'x', check, capture: fakeCapture([], size) });
    assert.ok(!fs.existsSync(path.join(target, 'desktop.png')));
    assert.deepEqual(manifest(target).withheld.map(w => w.reason), [reason, reason]);
  }
});

test('a site above the copy cap falls back to the generic summary', async t => {
  const { out, target } = output(t, { 'index.html': '<p>Hi</p>', 'big.png': Buffer.alloc(2 * 1024 * 1024 + 1) });
  const calls = [];
  const result = await buildPreview({ outDir: out, target, preset: 'web', brief: 'x', check, capture: fakeCapture(calls) });
  assert.equal(result.kind, 'summary');
  assert.deepEqual(fs.readdirSync(target).sort(), ['manifest.json', 'summary.json']);
  assert.deepEqual(calls, []);
});

test('the whole bundle stays within the configured cap by dropping screenshots first', async t => {
  const { out, target } = output(t, { 'index.html': '<p>Hi</p>' });
  const result = await buildPreview({ outDir: out, target, preset: 'web', brief: 'x', check, capture: fakeCapture([], (w, h) => png(w, h, 1000)),
    maxBytes: 1500 });
  assert.equal(result.kind, 'site');
  assert.ok(!fs.existsSync(path.join(target, 'desktop.png')));
  assert.deepEqual(manifest(target).withheld.map(w => [w.name, w.reason]), [['desktop.png', 'total-size'], ['mobile.png', 'total-size']]);
  assert.ok(packPreview(target).length <= 1500, 'the cap includes ZIP overhead');
  // The packed ZIP, not just the file bytes, has to fit.
  for (const maxBytes of [700, 900, 1100]) {
    const again = output(t, { 'index.html': '<p>' + 'x'.repeat(200) + '</p>' });
    await buildPreview({ outDir: again.out, target: again.target, preset: 'web', brief: 'x', check, capture: null, maxBytes });
    assert.ok(packPreview(again.target).length <= maxBytes, String(maxBytes));
  }
});

test('text excerpts take at most 30 % or 1500 characters and end at a paragraph or sentence', () => {
  const paragraphs = ['Úvod k téme.', 'Druhý odsek pokračuje. A končí tu.', 'Tretí odsek je dlhší a obsahuje veľa slov.'.repeat(5)];
  const text = paragraphs.join('\n\n');
  const cut = excerpt(text);
  assert.ok(cut.length <= text.length * 0.3 && cut.length > 0);
  assert.ok(/[.!?]$/.test(cut));
  assert.ok(text.startsWith(cut));
  const long = 'Veta má presne toľko slov. '.repeat(400);
  assert.ok(excerpt(long).length <= 1500);
  assert.match(excerpt(long), /slov\.$/);
  assert.equal(excerpt('done'), '');
  assert.equal(excerpt(''), '');
});

test('text presets excerpt the largest Markdown, text or DOCX output and skip the report', async t => {
  const body = 'Prvá veta textu. Druhá veta pokračuje.\n\n' + 'Ďalší odsek s obsahom. '.repeat(40);
  const docx = packEntries([{ name: '[Content_Types].xml', data: Buffer.from('<Types/>') },
    { name: 'word/document.xml', data: Buffer.from('<w:document><w:body><w:p><w:r><w:t>Prvá veta textu &amp; viac.</w:t></w:r></w:p>' +
      '<w:p><w:r><w:t xml:space="preserve">Druhá </w:t></w:r><w:r><w:t>veta.&#xD800;&#x110000;&#99999999;</w:t></w:r></w:p>' +
      '<w:p><w:r><w:t>' + 'Ďalší odsek s obsahom. '.repeat(40) + '</w:t></w:r></w:p></w:body></w:document>') }]);
  for (const [files, start] of [[{ 'REPORT.md': 'x'.repeat(9000), 'text.md': body, 'short.txt': 'krátke' }, 'Prvá veta textu.'],
    [{ 'REPORT.md': 'Správa.', 'preklad.docx': docx }, 'Prvá veta textu & viac.\n\nDruhá veta.']]) {
    const { out, target } = output(t, files);
    const result = await buildPreview({ outDir: out, target, preset: 'translate', brief: 'x', check, capture: null });
    assert.equal(result.kind, 'text');
    const text = read(target, 'excerpt.md');
    assert.ok(text.startsWith(start), text);
    assert.ok(text.length <= 1500);
  }
});

test('table presets sample the header and min(3 rows, 30 %) and render a table screenshot', async t => {
  const rows = ['name,price', ...Array.from({ length: 20 }, (_, i) => '"Item, ' + i + '",' + i)];
  const { out, target } = output(t, { 'produkty.csv': rows.join('\r\n') + '\r\n' });
  const calls = [];
  const result = await buildPreview({ outDir: out, target, preset: 'products', brief: 'x', check, capture: fakeCapture(calls) });
  assert.equal(result.kind, 'table');
  assert.equal(read(target, 'sample.csv'), rows.slice(0, 4).join('\n') + '\n');
  assert.deepEqual(calls[0].shots, [['table.png', 1280, 800]]);
  assert.deepEqual(calls[0].files, ['index.html']);
  assert.ok(fs.existsSync(path.join(target, 'table.png')));
  assert.ok(!fs.existsSync(calls[0].siteDir), 'the rendered table page is temporary');
  assert.deepEqual(sampleRows('a\tb\n1\t2\n3\t4\n5\t6\n7\t8\n', '\t'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(sampleRows('a,b\n1,2\n', ','), [['a', 'b']]);
  assert.deepEqual(sampleRows('a\n1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n', ','), [['a'], ['1'], ['2'], ['3']]);
});

test('unknown presets and outputs get a summary of file count and size only', async t => {
  const { out, target } = output(t, { 'a.bin': Buffer.alloc(10), 'sub/b.txt': 'hello' });
  for (const preset of [null, 'web', 'copy', 'table']) {
    fs.rmSync(target, { recursive: true, force: true });
    if (preset === 'web' || preset === 'copy' || preset === 'table') fs.rmSync(path.join(out, 'sub'), { recursive: true, force: true });
    const result = await buildPreview({ outDir: out, target, preset, brief: 'x', check, capture: null });
    assert.equal(result.kind, 'summary', String(preset));
    assert.deepEqual(fs.readdirSync(target).sort(), ['manifest.json', 'summary.json']);
  }
});

test('a leak-scan hit drops that preview file and records it as withheld', async t => {
  const secret = 'gh' + 'p_' + 'a'.repeat(30);
  const { out, target } = output(t, { 'index.html': '<p>Hi</p>', 'config.js': 'const key="' + secret + '"' });
  const result = await buildPreview({ outDir: out, target, preset: 'web', brief: 'x', check, capture: null });
  assert.equal(result.kind, 'site');
  assert.ok(!fs.existsSync(path.join(target, 'site', 'config.js')));
  assert.deepEqual(manifest(target).withheld, [{ name: 'site/config.js', reason: 'leak-scan' }]);
  assert.ok(!JSON.stringify(manifest(target)).includes(secret));
  const text = output(t, { 'text.md': 'Prvá veta. ' + secret + ' Druhá veta. '.repeat(50) });
  await buildPreview({ outDir: text.out, target: text.target, preset: 'copy', brief: 'x', check, capture: null });
  assert.ok(!fs.existsSync(path.join(text.target, 'excerpt.md')));
  assert.deepEqual(manifest(text.target).withheld, [{ name: 'excerpt.md', reason: 'leak-scan' }]);
});

test('contact data in the brief marks screenshots as unsafe for e-mail but still captures them', async t => {
  const { out, target } = output(t, { 'index.html': '<p>Hi</p>' });
  await buildPreview({ outDir: out, target, preset: 'web', brief: 'Stránka pre salón.\nKontakt: Jana Nováková, demo@example.com', check, capture: fakeCapture([]) });
  assert.equal(manifest(target).emailSafe, false);
  assert.ok(fs.existsSync(path.join(target, 'desktop.png')));
});

test('the packed preview is a structurally valid ZIP of the preview directory', async t => {
  const { out, target } = output(t, { 'index.html': '<p>Hi</p>' });
  await buildPreview({ outDir: out, target, preset: 'web', brief: 'x', check, capture: null });
  const entries = archiveEntries(packPreview(target));
  assert.deepEqual([...entries.keys()].filter(n => !n.endsWith('/')).sort(), ['manifest.json', 'site/index.html', 'summary.json']);
});

test('browser discovery checks known install paths per OS, then PATH, and honours the configured path', () => {
  const files = new Set(['A:\\Local\\Microsoft\\Edge\\Application\\msedge.exe', '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', 'A:\\Tools\\chrome.exe', '/opt/custom/chrome']);
  const isFile = f => files.has(f);
  const cfg = { preview: { browserPath: '' } };
  assert.equal(findBrowser({ cfg, platform: 'win32', env: { localappdata: 'A:\\Local', Path: '' }, isFile }), 'A:\\Local\\Microsoft\\Edge\\Application\\msedge.exe');
  assert.equal(findBrowser({ cfg, platform: 'win32', env: { PATH: 'relative;A:\\Tools' }, isFile }), 'A:\\Tools\\chrome.exe');
  assert.equal(findBrowser({ cfg, platform: 'darwin', env: {}, isFile }), '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  assert.equal(findBrowser({ cfg, platform: 'linux', env: { PATH: '/usr/local/bin:/usr/bin' }, isFile }), '/usr/bin/chromium');
  assert.equal(findBrowser({ cfg, platform: 'linux', env: {}, isFile }), null);
  assert.equal(findBrowser({ cfg: { preview: { browserPath: '/opt/custom/chrome' } }, platform: 'linux', env: {}, isFile }), '/opt/custom/chrome');
  assert.equal(findBrowser({ cfg: { preview: { browserPath: '/missing' } }, platform: 'linux', env: { PATH: '/usr/bin' }, isFile }), null);
});

test('screenshot flags block the network through the local server and use a fresh profile', () => {
  assert.deepEqual(browserArgs({ profile: 'P', port: 4100, width: 1280, height: 800, file: 'S.png', page: 'index.html' }), [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync',
    '--hide-scrollbars', '--proxy-server=http://127.0.0.1:4100', '--proxy-bypass-list=<-loopback>',
    '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1', '--user-data-dir=P', '--window-size=1280,800',
    '--screenshot=S.png', 'http://127.0.0.1:4100/index.html']);
});

async function request(port, raw) {
  const socket = (await import('node:net')).connect(port, '127.0.0.1');
  await once(socket, 'connect');
  socket.write(raw);
  const chunks = [];
  socket.on('data', c => chunks.push(c));
  await Promise.race([once(socket, 'close'), once(socket, 'end')]);
  return Buffer.concat(chunks).toString();
}

test('the static preview server answers only its own files and refuses proxying anywhere else', async t => {
  const root = temp(t);
  fs.mkdirSync(path.join(root, 'site', 'css'), { recursive: true });
  fs.writeFileSync(path.join(root, 'site', 'index.html'), '<p>ok</p>');
  fs.writeFileSync(path.join(root, 'site', 'css', 'a.css'), 'p{}');
  fs.writeFileSync(path.join(root, 'secret.txt'), 'outside');
  const server = await staticServer(path.join(root, 'site'));
  t.after(() => server.close());
  const { port } = server;
  const get = target => request(port, 'GET ' + target + ' HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n');
  assert.match(await get('/'), /^HTTP\/1\.1 200[\s\S]*text\/html[\s\S]*<p>ok<\/p>/);
  assert.match(await get('http://127.0.0.1:' + port + '/css/a.css'), /^HTTP\/1\.1 200[\s\S]*text\/css/);
  for (const target of ['http://example.com/', 'http://127.0.0.1:1/index.html', '/../secret.txt', '/%2e%2e/secret.txt', '/missing.html', '/css/'])
    assert.match(await get(target), /^HTTP\/1\.1 (403|404)/, target);
  assert.equal(await request(port, 'CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n'), '');
  await server.close();
  await assert.rejects(get('/'));
});

test('screenshots run without a shell, delete the temporary profile and keep only valid PNGs', async t => {
  const root = temp(t), site = path.join(root, 'site'), shots = path.join(root, 'shots');
  fs.mkdirSync(site); fs.mkdirSync(shots);
  fs.writeFileSync(path.join(site, 'index.html'), '<p>ok</p>');
  const runs = [];
  const run = async (cmd, args, options) => {
    const profile = args.find(a => a.startsWith('--user-data-dir=')).slice(16);
    const file = args.find(a => a.startsWith('--screenshot=')).slice(13);
    runs.push({ cmd, args, options, profile, profileExisted: fs.existsSync(profile),
      preferences: JSON.parse(fs.readFileSync(path.join(profile, 'Default', 'Preferences'), 'utf8')) });
    fs.writeFileSync(path.join(profile, 'Cookies'), 'x');
    if (runs.length === 1) fs.writeFileSync(file, png(1280, 800));
    if (runs.length === 2) return { code: 1, timedOut: true, stdout: '', stderr: 'Process timeout' };
    return { code: 0, stdout: '', stderr: '' };
  };
  const files = [path.join(shots, 'desktop.png'), path.join(shots, 'mobile.png')];
  await captureScreenshots({ browser: '/opt/chrome', run, env: { PATH: '/usr/bin', OFFPEAK_HUB_TOKEN: 'secret', ANTHROPIC_API_KEY: 'k' }, tmp: root })(site,
    [{ file: files[0], width: 1280, height: 800, page: 'index.html' }, { file: files[1], width: 500, height: 844, page: 'index.html' }]);
  assert.equal(runs.length, 2);
  for (const r of runs) {
    assert.equal(r.cmd, '/opt/chrome');
    assert.equal(r.options.timeoutMs, 20000);
    assert.equal(r.options.processGroup, true);
    assert.ok(r.profileExisted);
    // WebRTC may not send UDP around the proxy, and page downloads stay inside the deleted profile.
    assert.deepEqual(r.preferences, { webrtc: { ip_handling_policy: 'disable_non_proxied_udp' },
      download: { default_directory: path.join(r.profile, 'dl'), prompt_for_download: false } });
    // The browser gets no credentials and no view of the real home directory.
    const home = path.join(r.profile, 'home');
    assert.deepEqual(r.options.env, { PATH: '/usr/bin', HOME: home, USERPROFILE: home,
      APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local') });
    assert.ok(fs.existsSync(r.options.env.LOCALAPPDATA) || !fs.existsSync(r.profile));
    assert.match(r.args.at(-1), /^http:\/\/127\.0\.0\.1:\d+\/index\.html$/);
  }
  assert.ok(fs.existsSync(files[0]));
  assert.ok(!fs.existsSync(files[1]));
  assert.deepEqual(fs.readdirSync(root).sort(), ['shots', 'site'], 'profiles are removed');
});

test('the upload skips a preview that would push an older hub over its request cap', () => {
  const mib = 1024 * 1024;
  assert.equal(legacyUploadFits(40 * mib, 3 * mib, 70000), true);
  assert.equal(legacyUploadFits(49 * mib, 2 * mib, 70000), false);
  assert.equal(legacyUploadFits(50 * mib - 100 * 1024, 0, 0), true);
});
