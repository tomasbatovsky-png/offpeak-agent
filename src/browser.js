import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { once } from 'node:events';
import { runProcess } from './proc.js';
import { extensionOf, siteTypes } from '../hub/src/preview-rules.js';

const envValue = (env, name) => Object.entries(env ?? {}).find(([key]) => key.toUpperCase() === name.toUpperCase())?.[1];
const isRegularFile = file => Boolean(fs.statSync(file, { throwIfNoEntry: false })?.isFile());

/** Known Chrome, Edge and Chromium install locations per OS, then executable names searched on PATH. */
export function browserCandidates(platform, env) {
  if (platform === 'win32') {
    const roots = ['ProgramFiles', 'ProgramFiles(x86)', 'LOCALAPPDATA'].map(name => envValue(env, name))
      .filter(dir => typeof dir === 'string' && path.win32.isAbsolute(dir));
    const apps = [['Google', 'Chrome', 'Application', 'chrome.exe'], ['Microsoft', 'Edge', 'Application', 'msedge.exe'],
      ['Chromium', 'Application', 'chrome.exe']];
    return { files: roots.flatMap(root => apps.map(app => path.win32.join(root, ...app))), commands: ['chrome.exe', 'msedge.exe'] };
  }
  if (platform === 'darwin') {
    return { files: ['Google Chrome', 'Microsoft Edge', 'Chromium'].map(name => '/Applications/' + name + '.app/Contents/MacOS/' + name), commands: [] };
  }
  return { files: [], commands: ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'microsoft-edge-stable'] };
}

/** The configured `preview.browserPath` wins. Without it, the first existing known install or PATH entry. */
export function findBrowser({ cfg, env = process.env, platform = process.platform, isFile = isRegularFile }) {
  const configured = cfg.preview?.browserPath;
  if (configured) return isFile(configured) ? configured : null;
  const { files, commands } = browserCandidates(platform, env);
  const found = files.find(file => isFile(file));
  if (found) return found;
  const paths = platform === 'win32' ? path.win32 : path.posix;
  const dirs = String(envValue(env, 'PATH') ?? '').split(platform === 'win32' ? ';' : ':')
    .map(dir => dir.replace(/^"|"$/g, '')).filter(dir => paths.isAbsolute(dir));
  for (const command of commands) {
    for (const dir of dirs) {
      const file = paths.join(dir, command);
      if (isFile(file)) return file;
    }
  }
  return null;
}

/** Every flag is listed in docs/design.md §14. The page's only network peer is the local preview server,
 * which also acts as the proxy for every other request (including loopback) and refuses them. */
export function browserArgs({ profile, port, width, height, file, page }) {
  const origin = 'http://127.0.0.1:' + port;
  return ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync',
    '--hide-scrollbars', '--proxy-server=' + origin, '--proxy-bypass-list=<-loopback>',
    '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1', '--user-data-dir=' + profile,
    '--window-size=' + width + ',' + height, '--screenshot=' + file, origin + '/' + page];
}

/** Serve one directory on 127.0.0.1 only. Absolute-form (proxy) requests for any other origin and CONNECT tunnels are refused. */
export async function staticServer(root) {
  const base = fs.realpathSync(root);
  let origin;
  const server = http.createServer((req, res) => {
    const deny = status => res.writeHead(status, { 'content-type': 'text/plain', 'cache-control': 'no-store' }).end();
    try {
      if (!['GET', 'HEAD'].includes(req.method)) return deny(405);
      let target = req.url ?? '';
      if (/^[a-z][\w+.-]*:/i.test(target)) {
        if (!target.startsWith(origin + '/')) return deny(403);
        target = target.slice(origin.length);
      }
      if (!target.startsWith('/')) return deny(403);
      let name = decodeURIComponent(target.split(/[?#]/)[0]);
      if (name.endsWith('/')) name += 'index.html';
      const parts = name.split('/').slice(1);
      if (parts.some(part => !part || part === '.' || part === '..' || /[\\\0:]/.test(part))) return deny(404);
      const file = path.join(base, ...parts);
      const stat = fs.lstatSync(file, { throwIfNoEntry: false });
      const type = siteTypes[extensionOf(file)];
      if (!stat?.isFile() || !type) return deny(404);
      const relative = path.relative(base, fs.realpathSync(file));
      if (relative.startsWith('..') || path.isAbsolute(relative)) return deny(404);
      // Read before sending headers, so a read error still gets a clean status.
      const body = fs.readFileSync(file);
      res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch { deny(400); }
  });
  server.on('connect', (req, socket) => socket.destroy());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  origin = 'http://127.0.0.1:' + port;
  return { port, close: () => new Promise(resolve => { server.closeAllConnections(); server.close(() => resolve()); }) };
}

// The page cannot read the environment, but the browser process should not inherit credentials or see the real home either.
const browserEnv = ['PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'LANG'];

/** A throwaway profile whose home, app data and download folder all live inside it. Chromium reads the
 * Preferences file at start: WebRTC may only use proxied UDP (none), and downloads stay in the profile. */
export function prepareProfile(profile) {
  const home = path.join(profile, 'home');
  const appData = { APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local') };
  for (const dir of [...Object.values(appData), path.join(profile, 'Default'), path.join(profile, 'dl')]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({ webrtc: { ip_handling_policy: 'disable_non_proxied_udp' },
    download: { default_directory: path.join(profile, 'dl'), prompt_for_download: false } }));
  return { HOME: home, USERPROFILE: home, ...appData };
}

/** The capture port for buildPreview: one local server per site and a fresh profile per screenshot, removed afterwards. */
export function captureScreenshots({ browser, run = runProcess, env = process.env, tmp = os.tmpdir(), timeoutMs = 20000 }) {
  const childEnv = Object.fromEntries(Object.entries(env).filter(([key]) => browserEnv.includes(key.toUpperCase())));
  return async (siteDir, shots) => {
    const server = await staticServer(siteDir);
    try {
      for (const { file, width, height, page = 'index.html' } of shots) {
        const profile = fs.mkdtempSync(path.join(tmp, 'offpeak-browser-'));
        try {
          const env = { ...childEnv, ...prepareProfile(profile) };
          await run(browser, browserArgs({ profile, port: server.port, width, height, file, page }),
            { timeoutMs, env, cwd: profile, processGroup: true });
        } finally {
          // Helper processes can hold profile files briefly after the browser exits on Windows.
          fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
        }
      }
    } finally { await server.close(); }
  };
}
