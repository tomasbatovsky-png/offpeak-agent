import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Launches the real Electron app (tray only, no agent children) and expects a clean exit.
// Skipped unless OFFPEAK_DESKTOP_SMOKE=1 and desktop/node_modules is installed (npm ci in desktop/).
const enabled = process.env.OFFPEAK_DESKTOP_SMOKE === '1';

test('desktop app starts, creates its tray and exits', { skip: !enabled && 'set OFFPEAK_DESKTOP_SMOKE=1 to launch Electron' }, t => {
  const desktop = fileURLToPath(new URL('../desktop/', import.meta.url));
  const electron = createRequire(path.join(desktop, 'package.json'))('electron');
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'offpeak-smoke-'));
  t.after(() => fs.rmSync(data, { recursive: true, force: true }));
  const env = { ...process.env, OFFPEAK_DESKTOP_SMOKE: '1', OFFPEAK_DESKTOP_USER_DATA: data };
  delete env.ELECTRON_RUN_AS_NODE;
  const result = spawnSync(electron, [desktop], { shell: false, encoding: 'utf8', timeout: 120000, env });
  assert.equal(result.status, 0, result.stderr);
  // The wizard rendered through app://, its CSP and the preload bridge, in the default language.
  assert.match(result.stdout, /offpeak-desktop-smoke-ok Nastavenie Offpeaku/);
  assert.ok(fs.statSync(path.join(data, 'smoke.png')).size > 1000);
  if (process.env.OFFPEAK_DESKTOP_SMOKE_SHOT) fs.copyFileSync(path.join(data, 'smoke.png'), process.env.OFFPEAK_DESKTOP_SMOKE_SHOT);
});
