// Offpeak desktop: tray, setup wizard and the local dashboard around the seller agent.
// The logic lives in src/*.js (tested without Electron); this file only wires it to Electron.
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, Notification, protocol, safeStorage, session, shell, Tray } from 'electron';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { agentEnv, agentSpawn, backoffDelay, dashboardOriginFrom, freePort, stopArgs } from './src/agent-process.js';
import { configSummary } from './src/config-file.js';
import { senderAllowed } from './src/ipc.js';
import { createLogWriter } from './src/logs.js';
import { appCsp, externalAllowed, navigationAllowed, requestAllowed, resolveAppFile, TOKEN_HEADER, withDashboardCsp,
  withDashboardToken } from './src/navigation.js';
import { createSecretStore } from './src/secrets.js';
import { loadSettings, saveSettings } from './src/settings.js';
import { attentionFrom, jobEvents, trayStatus } from './src/status.js';
import { createLifecycle, pauseAgent, waitIdle } from './src/lifecycle.js';
import { resolveBearer } from './src/bearer.js';
import { t } from './src/strings.js';
import { createWizardActions } from './src/wizard-actions.js';
import { restoreWizard } from './src/wizard.js';

const desktopDir = path.dirname(fileURLToPath(import.meta.url));
// Smoke mode (test/desktop-smoke.test.js) exists only in development builds.
const smoke = !app.isPackaged && process.env.OFFPEAK_DESKTOP_SMOKE === '1';
if (smoke && process.env.OFFPEAK_DESKTOP_USER_DATA) app.setPath('userData', process.env.OFFPEAK_DESKTOP_USER_DATA);

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true } }]);
app.enableSandbox();
app.setAppUserModelId('com.offpeakwork.desktop');
const primary = app.requestSingleInstanceLock();
if (!primary) app.exit(0);
else start();

function start() {
  const pkg = JSON.parse(fs.readFileSync(path.join(app.getAppPath(), 'package.json'), 'utf8'));
  const data = app.getPath('userData');
  const paths = {
    configFile: path.join(data, 'offpeak.yml'),
    home: path.join(data, 'state'),
    logs: path.join(data, 'logs'),
    settings: path.join(data, 'desktop.json'),
    secrets: path.join(data, 'secrets.json'),
    workspaceRoot: path.join(app.getPath('home'), 'offpeak-work'),
  };
  // Packaged: the staged agent copy in resources/agent. Development: the checkout around desktop/.
  const agentDir = app.isPackaged ? path.join(process.resourcesPath, 'agent') : path.resolve(desktopDir, '..');
  const rendererDir = path.join(desktopDir, 'renderer');
  const icons = path.join(desktopDir, 'assets');
  const dashboardToken = randomBytes(32).toString('hex');
  const canLoginItem = process.platform === 'win32' || process.platform === 'darwin';

  let settings = loadSettings(paths.settings);
  let secrets, tray, wizardActions, dashboardWindow = null, wizardWindow = null, dashboardOrigin = null, lastSnapshot = null;
  let error = false, pausing = false, quitting = false, restartTimer = null, dashboardTimer = null, secretCache = null;
  let dirty = false, dashboardStarting = false, dashboardAttempts = 0, bearerMismatch = false;
  const children = { dashboard: null, runner: null };
  const oneShots = new Set();
  const kinds = new WeakMap();
  const noticed = new Set();
  // Every secret value the app has handed to an agent; log redaction keeps them even after the cache is refreshed.
  const knownSecrets = new Set([dashboardToken]);

  const lang = () => restoreWizard(settings.wizard).lang;
  const setupComplete = () => restoreWizard(settings.wizard).complete;
  const config = () => { try { return configSummary(fs.readFileSync(paths.configFile, 'utf8')); } catch { return null; } };

  /** Stored secrets, or the seller's own environment variables (the CLI behaviour) when none are stored. */
  function agentSecrets() {
    if (!secretCache) {
      const tokenEnv = config()?.tokenEnv ?? 'OFFPEAK_HUB_TOKEN';
      // An environment bearer (no keychain) is used only if it is the one issued for the configured hub.
      const hub = resolveBearer({ stored: secrets.get('hubBearer'), envValue: process.env[tokenEnv],
        fingerprint: restoreWizard(settings.wizard).bearerFingerprint });
      bearerMismatch = hub.mismatch;
      secretCache = { tokenEnv, hubBearer: hub.bearer,
        anthropicKey: secrets.get('anthropicKey') ?? process.env.ANTHROPIC_API_KEY ?? null };
      for (const value of [secretCache.hubBearer, secretCache.anthropicKey]) if (value) knownSecrets.add(value);
    }
    return secretCache;
  }
  const writeLog = createLogWriter({ dir: paths.logs, secrets: () => [...knownSecrets] });

  function notify(title, body) {
    if (!Notification.isSupported()) return;
    new Notification({ title, body, icon: path.join(icons, 'icon.png') }).show();
  }

  function attention(kind) {
    if (noticed.has(kind)) return;
    noticed.add(kind);
    notify(t(lang(), 'notify.attention.title'), t(lang(), 'notify.' + kind));
  }

  /** Stop a child and resolve once it has exited. Windows needs taskkill /T for the provider underneath. */
  function stop(child) {
    if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
    child.stopping = true;
    const closed = new Promise(resolve => child.once('close', resolve));
    const kill = stopArgs(child.pid, process.platform);
    if (!kill) child.kill();
    else spawn(kill.file, kill.args, { shell: false, windowsHide: true, stdio: 'ignore' }).once('error', () => child.kill());
    return closed;
  }

  function spawnAgent(command, { port, token } = {}) {
    const s = agentSecrets();
    const env = agentEnv({ base: process.env, configFile: paths.configFile, homeDir: paths.home, tokenEnv: s.tokenEnv,
      secrets: { hubBearer: s.hubBearer, anthropicKey: s.anthropicKey }, dashboardToken: token,
      platform: process.platform, home: app.getPath('home') });
    fs.mkdirSync(data, { recursive: true });
    const spec = agentSpawn({ execPath: process.execPath, agentDir, cwd: data, command, port, env });
    const child = spawn(spec.file, spec.args, spec.options);
    child.once('error', err => writeLog('desktop', command + ' could not start: ' + err.message));
    for (const stream of ['stdout', 'stderr']) {
      child[stream].setEncoding('utf8');
      child[stream].on('data', chunk => {
        writeLog(command, chunk);
        for (const line of chunk.split(/\r?\n/)) {
          const kind = attentionFrom(line);
          if (kind) attention(kind);
        }
      });
    }
    child.once('close', () => writeLog.flush(command));
    return child;
  }

  /** doctor / doctor --probe for the wizard; tracked so Quit stops a running probe too. */
  function runAgent(command) {
    return new Promise(resolve => {
      const child = spawnAgent(command);
      oneShots.add(child);
      let stdout = '', stderr = '';
      child.stdout.on('data', chunk => { stdout += chunk; });
      child.stderr.on('data', chunk => { stderr += chunk; });
      child.once('error', err => { oneShots.delete(child); resolve({ code: 1, stdout, stderr: stderr + err.message }); });
      child.once('close', code => { oneShots.delete(child); resolve({ code: code ?? 1, stdout, stderr }); });
    });
  }

  async function startDashboard() {
    // Set before the first await so two quick calls cannot start two dashboards.
    if (children.dashboard || dashboardStarting) return;
    dashboardStarting = true;
    clearTimeout(dashboardTimer);
    let port, child;
    try {
      port = await freePort(net);
      child = spawnAgent('dashboard', { port, token: dashboardToken });
    } finally { dashboardStarting = false; }
    const started = Date.now();
    children.dashboard = child;
    child.stdout.on('data', chunk => {
      for (const line of chunk.split(/\r?\n/)) {
        const origin = dashboardOriginFrom(line, port);
        if (!origin) continue;
        dashboardOrigin = origin;
        dashboardWindow?.loadURL(origin + '/');
        releaseProviders();
        updateTray();
        poll();
      }
    });
    child.once('error', () => { error = true; updateTray(); });
    // 'exit', not 'close': an attached Run-pass child inherits the dashboard's pipes and would delay 'close' until it ends.
    child.once('exit', code => {
      if (children.dashboard === child) { children.dashboard = null; dashboardOrigin = null; }
      if (child.stopping || quitting) return updateTray();
      // Restart with growing delays; a dashboard that ran for five minutes starts the sequence again.
      if (Date.now() - started > 5 * 60000) dashboardAttempts = 0;
      writeLog('desktop', 'dashboard exited with code ' + code);
      error = true;
      dashboardTimer = setTimeout(() => { error = false; startDashboard().catch(fail); }, backoffDelay(dashboardAttempts++));
      updateTray();
    });
  }

  function fail(err) { error = true; writeLog('desktop', err.message); updateTray(); }

  function startRunner() {
    if (children.runner || settings.paused || !setupComplete()) return;
    clearTimeout(restartTimer);
    const child = spawnAgent('run');
    children.runner = child;
    child.once('error', () => { error = true; updateTray(); });
    child.once('close', code => {
      if (children.runner === child) children.runner = null;
      if (child.stopping || quitting) return updateTray();
      error = true;
      writeLog('desktop', 'runner exited with code ' + code);
      notify(t(lang(), 'notify.attention.title'), t(lang(), 'notify.agentError'));
      // Try again later; Resume or a restart of the app also retries.
      restartTimer = setTimeout(() => { error = false; startRunner(); }, 15 * 60000);
      updateTray();
    });
    updateTray();
  }

  function startAgent() {
    if (!setupComplete()) return;
    startDashboard().catch(fail);
    startRunner();
  }

  function saveAppSettings() { saveSettings(paths.settings, settings); }

  async function fetchState() {
    if (!dashboardOrigin) return null;
    try {
      const response = await fetch(dashboardOrigin + '/api/state', { headers: { [TOKEN_HEADER]: dashboardToken }, redirect: 'error' });
      return response.ok ? await response.json() : null;
    } catch { return null; }
  }

  async function dashboardAction(body) {
    if (!dashboardOrigin) return false;
    try {
      const response = await fetch(dashboardOrigin + '/api/action', { method: 'POST', redirect: 'error',
        headers: { [TOKEN_HEADER]: dashboardToken, 'content-type': 'application/json' }, body: JSON.stringify(body) });
      return response.ok && (await response.json()).ok === true;
    } catch { return false; }
  }

  // Never stops a busy or unobservable agent; gives callers control back every two hours (see src/lifecycle.js).
  const whenIdle = () => waitIdle({ fetchState, sleep: ms => new Promise(resolve => setTimeout(resolve, ms)) });

  /** Restart and stop requests; the newest intent wins (re-completing setup while a stop waits keeps the agent running). */
  const lifecycle = createLifecycle({
    waitIdle: whenIdle,
    stopAll: async () => { await Promise.all([stop(children.runner), stop(children.dashboard)]); updateTray(); },
    start: () => { secretCache = null; noticed.clear(); error = false; startAgent(); },
    isComplete: () => setupComplete(),
  });

  /** Pause: no new work for any provider (the agent's own per-provider pause), then stop the runner once idle. */
  async function pause() {
    settings = { ...settings, paused: true };
    saveAppSettings();
    pausing = true;
    updateTray();
    try {
      await pauseAgent({ isPaused: () => settings.paused, fetchState,
        act: (action, provider) => dashboardAction({ action, provider }),
        record: names => {
          settings = { ...settings, pausedProviders: [...new Set([...settings.pausedProviders, ...names])] };
          saveAppSettings();
        },
        waitIdle: whenIdle, stopRunner: () => stop(children.runner) });
    } finally {
      pausing = false;
      updateTray();
    }
  }

  /** Give back the providers this app paused (not ones the seller paused in the dashboard). */
  async function releaseProviders() {
    if (settings.paused || !settings.pausedProviders.length || !dashboardOrigin) return;
    const left = [];
    for (const name of settings.pausedProviders) if (!await dashboardAction({ action: 'resume', provider: name })) left.push(name);
    settings = { ...settings, pausedProviders: left };
    saveAppSettings();
  }

  async function resume() {
    settings = { ...settings, paused: false };
    saveAppSettings();
    error = false;
    pausing = false;
    noticed.clear();
    await releaseProviders();
    startAgent();
    updateTray();
  }

  async function poll() {
    if (!dashboardOrigin) return;
    const snapshot = await fetchState();
    if (snapshot) {
      for (const event of jobEvents(lastSnapshot, snapshot)) {
        notify(t(lang(), 'notify.' + event.kind + '.title'), t(lang(), 'notify.' + event.kind + '.body', { job: event.job }));
      }
      lastSnapshot = snapshot;
    } else writeLog('desktop', 'status poll failed');
    updateTray();
  }

  function updateTray() {
    if (!tray) return;
    const status = trayStatus({ setup: !setupComplete(), error, paused: settings.paused, pausing, snapshot: lastSnapshot });
    const label = t(lang(), status.job ? 'tray.working' : status.state === 'working' ? 'tray.workingAny' : 'tray.' + status.state, { job: status.job });
    tray.setToolTip(label);
    const L = key => t(lang(), key);
    const menu = [
      { label, enabled: false },
      { type: 'separator' },
      settings.paused ? { label: L('menu.resume'), click: () => resume().catch(fail), enabled: setupComplete() }
        : { label: L('menu.pause'), click: () => pause().catch(fail), enabled: setupComplete() && !pausing },
      { label: L('menu.open'), click: openDashboard, enabled: Boolean(dashboardOrigin) },
      { label: L('menu.settings'), click: () => openWizard() },
      { type: 'separator' },
      ...canLoginItem ? [{ label: L('menu.loginItem'), type: 'checkbox', checked: app.getLoginItemSettings().openAtLogin,
        click: item => app.setLoginItemSettings({ openAtLogin: item.checked }) }] : [],
      { label: L('menu.logs'), click: openLogs },
      { type: 'separator' },
      { label: L('menu.quit'), click: () => app.quit() },
    ];
    tray.setContextMenu(Menu.buildFromTemplate(menu));
  }

  function openLogs() {
    fs.mkdirSync(paths.logs, { recursive: true });
    shell.openPath(paths.logs);
  }

  const webPreferences = extra => ({ contextIsolation: true, sandbox: true, nodeIntegration: false, nodeIntegrationInWorker: false,
    webSecurity: true, allowRunningInsecureContent: false, webviewTag: false, spellcheck: false, devTools: !app.isPackaged, ...extra });

  function openDashboard() {
    if (!dashboardOrigin) return;
    if (dashboardWindow) return dashboardWindow.show(), dashboardWindow.focus();
    dashboardWindow = new BrowserWindow({ width: 1280, height: 860, show: false, title: 'Offpeak', icon: path.join(icons, 'icon.png'),
      autoHideMenuBar: true, webPreferences: webPreferences() });
    kinds.set(dashboardWindow.webContents, 'dashboard');
    dashboardWindow.once('ready-to-show', () => dashboardWindow.show());
    dashboardWindow.on('closed', () => { dashboardWindow = null; });
    dashboardWindow.loadURL(dashboardOrigin + '/');
  }

  function openWizard() {
    if (wizardWindow) return wizardWindow.show(), wizardWindow.focus();
    wizardWindow = new BrowserWindow({ width: 760, height: 720, show: false, title: 'Offpeak', icon: path.join(icons, 'icon.png'),
      autoHideMenuBar: true, webPreferences: webPreferences({ preload: path.join(desktopDir, 'preload.cjs') }) });
    kinds.set(wizardWindow.webContents, 'wizard');
    wizardWindow.once('ready-to-show', () => wizardWindow.show());
    wizardWindow.on('closed', () => { wizardWindow = null; });
    wizardWindow.loadURL('app://offpeak/wizard.html');
  }

  const openMain = () => (setupComplete() && dashboardOrigin ? openDashboard() : openWizard());
  const linkOptions = () => ({ hubUrl: config()?.hubUrl ?? '', releasesRepo: pkg.offpeakRepo ?? '', tasksRepo: config()?.repo ?? '' });

  function harden() {
    const ses = session.defaultSession;
    ses.setPermissionRequestHandler((contents, permission, callback) => callback(false));
    ses.setPermissionCheckHandler(() => false);
    ses.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !requestAllowed(details.url, dashboardOrigin) }));
    ses.webRequest.onBeforeSendHeaders((details, callback) => callback(withDashboardToken(details, dashboardOrigin, dashboardToken)));
    ses.webRequest.onHeadersReceived((details, callback) => callback(withDashboardCsp(details, dashboardOrigin)));
    const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png' };
    protocol.handle('app', async request => {
      const file = resolveAppFile(rendererDir, request.url);
      if (!file) return new Response('Not found', { status: 404 });
      return new Response(await fs.promises.readFile(file), { headers: { 'content-type': types[path.extname(file)],
        'content-security-policy': appCsp, 'x-content-type-options': 'nosniff' } });
    });
  }

  app.on('web-contents-created', (event, contents) => {
    contents.on('will-attach-webview', e => e.preventDefault());
    const guard = (e, url) => {
      if (navigationAllowed(kinds.get(contents), url, dashboardOrigin)) return;
      e.preventDefault();
      if (externalAllowed(url, linkOptions())) shell.openExternal(url);
    };
    contents.on('will-navigate', guard);
    contents.on('will-redirect', guard);
    contents.setWindowOpenHandler(({ url }) => {
      if (externalAllowed(url, linkOptions())) shell.openExternal(url);
      return { action: 'deny' };
    });
  });

  app.on('second-instance', openMain);
  // macOS: clicking the Dock icon reopens a window. The app keeps its Dock icon (a normal app with a menu bar extra).
  app.on('activate', openMain);
  // Closing every window keeps the tray running; Quit in the tray menu ends the app.
  app.on('window-all-closed', () => {});
  app.on('before-quit', event => {
    if (quitting) return;
    if (lastSnapshot?.runner?.locked && !smoke) {
      const choice = dialog.showMessageBoxSync({ type: 'warning', message: t(lang(), 'quit.message'),
        buttons: [t(lang(), 'quit.confirm'), t(lang(), 'quit.cancel')], defaultId: 1, cancelId: 1 });
      if (choice !== 0) return event.preventDefault();
    }
    quitting = true;
    clearTimeout(restartTimer);
    clearTimeout(dashboardTimer);
    for (const child of [children.runner, children.dashboard, ...oneShots]) stop(child);
  });

  app.whenReady().then(() => {
    harden();
    secrets = createSecretStore({ safeStorage, file: paths.secrets });
    wizardActions = createWizardActions({
      paths: { configFile: paths.configFile, exampleFile: path.join(agentDir, 'config', 'offpeak.example.yml'), workspaceRoot: paths.workspaceRoot },
      loadWizard: () => settings.wizard,
      saveWizard: state => { settings = { ...settings, wizard: state }; saveAppSettings(); },
      secrets, fetch, now: () => new Date(), env: process.env, runAgent,
      appInfo: { version: app.getVersion(), releasesRepo: pkg.offpeakRepo ?? '', packaged: app.isPackaged, platform: process.platform },
      loginItem: { supported: canLoginItem, get: () => app.getLoginItemSettings().openAtLogin,
        set: enabled => app.setLoginItemSettings({ openAtLogin: enabled }) },
      openLogs,
      onFinish: () => {
        startAgent();
        if (dashboardOrigin) openDashboard();
        else setTimeout(openDashboard, 3000);
      },
      onLanguage: () => updateTray(),
      onChange: () => { dirty = true; },
    });
    ipcMain.handle('offpeak', async (event, channel, payload) => {
      if (event.sender !== wizardWindow?.webContents || !senderAllowed(event.senderFrame?.url)) throw new Error('Forbidden');
      try {
        const running = Boolean(children.runner || children.dashboard);
        const view = await wizardActions(channel, payload);
        // Settings reach the agent: once the change is saved (back on the summary), restart a running agent when idle.
        // A first finish starts the agent fresh (onFinish), so there is nothing to restart.
        if (dirty && view.complete && view.step === 'done') { dirty = false; if (running) lifecycle.restart().catch(fail); }
        else if (!view.complete && (children.runner || children.dashboard)) lifecycle.stopIfIncomplete().catch(fail);
        return view;
      } finally { secretCache = null; agentSecrets(); updateTray(); }
    });
    // 1x and 2x tray images; on macOS a black template image the menu bar tints itself.
    const base = process.platform === 'darwin' ? 'trayTemplate' : 'tray';
    const image = nativeImage.createEmpty();
    image.addRepresentation({ scaleFactor: 1, buffer: fs.readFileSync(path.join(icons, base + '.png')) });
    image.addRepresentation({ scaleFactor: 2, buffer: fs.readFileSync(path.join(icons, base + '-2x.png')) });
    if (process.platform === 'darwin') image.setTemplateImage(true);
    tray = new Tray(image);
    tray.on('click', openMain);
    updateTray();
    if (smoke) return runSmoke();
    if (setupComplete() && !agentSecrets().hubBearer) {
      const key = bearerMismatch ? 'invite.replaceEnv' : !secrets.available() ? 'dialog.keychain' : 'keys.unreadable';
      dialog.showMessageBox({ type: 'warning', message: t(lang(), key, { hubEnv: agentSecrets().tokenEnv }) });
    }
    if (setupComplete()) startAgent();
    else openWizard();
    setInterval(poll, 20000);
  });

  function runSmoke() {
    if (setupComplete()) {
      // With a finished setup in the smoke profile: start only the dashboard child, load it with the token header, report.
      startDashboard().catch(fail);
      const wait = setInterval(() => {
        if (!dashboardOrigin) return;
        clearInterval(wait);
        openDashboard();
        dashboardWindow.webContents.once('did-finish-load', () => setTimeout(async () => {
          const text = await dashboardWindow.webContents.executeJavaScript('document.body.innerText.slice(0, 60)');
          fs.writeFileSync(path.join(data, 'smoke.png'), (await dashboardWindow.webContents.capturePage()).toPNG());
          console.log('offpeak-desktop-smoke-dashboard ' + JSON.stringify(text));
          quitting = true;
          await stop(children.dashboard);
          app.exit(0);
        }, 3000));
      }, 200);
      return;
    }
    // Render the setup window through app://, its CSP and the preload, report its heading, save a screenshot, exit.
    openWizard();
    wizardWindow.webContents.once('did-finish-load', () => setTimeout(async () => {
      const heading = await wizardWindow.webContents.executeJavaScript("document.querySelector('h1')?.textContent ?? ''");
      fs.writeFileSync(path.join(data, 'smoke.png'), (await wizardWindow.webContents.capturePage()).toPNG());
      console.log('offpeak-desktop-smoke-ok ' + heading);
      app.exit(0);
    }, 1500));
  }
}
