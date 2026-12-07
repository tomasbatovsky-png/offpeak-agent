import fs from 'node:fs';
import path from 'node:path';

/** Navigation, request and link policy for the desktop windows. Pure functions; main.js wires them to Electron. */

export const DEFAULT_HUB_URL = 'https://hub.offpeakwork.com';
export const APP_ORIGIN = 'app://offpeak';
export const SITE_ORIGINS = ['https://offpeakwork.com', 'https://www.offpeakwork.com'];
export const TOKEN_HEADER = 'X-Offpeak-Token';

// The dashboard page needs inline script and style (it is one self-contained HTML file) and nothing remote.
export const dashboardCsp = "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; "
  + "font-src 'none'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
export const appCsp = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'none'; "
  + "object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const repoSlug = /^[\w.-]+\/[\w.-]+$/;
const appFile = /^[a-z0-9][a-z0-9-]*\.(?:html|css|js|svg|png)$/;

function parse(url) {
  if (typeof url !== 'string') return null;
  try { return new URL(url); } catch { return null; }
}

export function isDashboardUrl(url, origin) {
  const u = parse(url);
  return Boolean(u && origin && u.protocol === 'http:' && u.origin === origin && !u.username && !u.password);
}

export function isAppUrl(url) {
  const u = parse(url);
  return Boolean(u && u.protocol === 'app:' && u.host === 'offpeak');
}

/** Each window stays on its own local origin: the dashboard on loopback, the wizard on app://offpeak. */
export function navigationAllowed(kind, url, origin) {
  if (kind === 'dashboard') return isDashboardUrl(url, origin);
  if (kind === 'wizard') return isAppUrl(url);
  return false;
}

function inRepo(u, repo) {
  if (typeof repo !== 'string' || !repoSlug.test(repo) || repo.split('/').some(p => /^\.+$/.test(p)) || u.origin !== 'https://github.com') {
    return false;
  }
  const base = '/' + repo.toLowerCase(), pathname = u.pathname.toLowerCase();
  return pathname === base || pathname.startsWith(base + '/');
}

/** Links that may open in the default browser: the site, the configured https hub, the release repository
 * and the seller's own task repository (dashboard links to issues). */
export function externalAllowed(url, { hubUrl = '', releasesRepo = '', tasksRepo = '' } = {}) {
  const u = parse(url);
  if (!u || u.protocol !== 'https:' || u.username || u.password || u.port) return false;
  if (SITE_ORIGINS.includes(u.origin)) return true;
  const hub = parse(hubUrl);
  if (hub && hub.protocol === 'https:' && hub.origin === u.origin) return true;
  return inRepo(u, releasesRepo) || inRepo(u, tasksRepo);
}

/** Everything else (remote fonts, other ports, files) is cancelled before it leaves the app. */
export function requestAllowed(url, origin) {
  const u = parse(url);
  if (!u) return false;
  if (u.protocol === 'devtools:') return true;
  // The setup window works before the dashboard has an origin.
  return isAppUrl(url) || Boolean(origin) && isDashboardUrl(url, origin);
}

function withoutHeader(headers, name) {
  return Object.fromEntries(Object.entries(headers ?? {}).filter(([key]) => key.toLowerCase() !== name.toLowerCase()));
}

/** session.webRequest.onBeforeSendHeaders: the launch token goes in a header, only to the dashboard origin. */
export function withDashboardToken({ url, requestHeaders }, origin, token) {
  const headers = withoutHeader(requestHeaders, TOKEN_HEADER);
  if (isDashboardUrl(url, origin)) headers[TOKEN_HEADER] = token;
  return { requestHeaders: headers };
}

/** session.webRequest.onHeadersReceived: replace the dashboard's own CSP with the stricter desktop one. */
export function withDashboardCsp({ url, responseHeaders }, origin) {
  if (!isDashboardUrl(url, origin)) return { responseHeaders };
  return { responseHeaders: { ...withoutHeader(responseHeaders, 'Content-Security-Policy'), 'Content-Security-Policy': [dashboardCsp] } };
}

/** Map app://offpeak/<file> to a flat file in the renderer directory, or null. */
export function resolveAppFile(root, url) {
  if (!isAppUrl(url)) return null;
  const u = new URL(url);
  let name;
  try { name = decodeURIComponent(u.pathname.slice(1)); } catch { return null; }
  if (name === '') name = 'wizard.html';
  if (!appFile.test(name)) return null;
  const file = path.join(root, name);
  if (path.dirname(file) !== path.resolve(root)) return null;
  return fs.statSync(file, { throwIfNoEntry: false })?.isFile() ? file : null;
}
