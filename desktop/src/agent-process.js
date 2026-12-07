import path from 'node:path';

/**
 * The agent runs as a child process of the app: Electron's bundled Node (ELECTRON_RUN_AS_NODE) executing src/cli.js,
 * so an agent crash never takes the window or tray down. Arguments are arrays; there is never a shell.
 */

const commands = {
  dashboard: port => ['dashboard', '--port', String(port)],
  run: () => ['run'],
  doctor: () => ['doctor'],
  probe: () => ['doctor', '--probe'],
};

/** Environment passed through from the app, matched case-insensitively. Everything else (other keys, NODE_OPTIONS) is dropped. */
export const PASS_ENV = ['PATH', 'PATHEXT', 'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP', 'TMPDIR',
  'HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA', 'PROGRAMFILES',
  'PROGRAMFILES(X86)', 'PROGRAMW6432', 'COMMONPROGRAMFILES', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS',
  'USER', 'USERNAME', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ',
  'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS', 'DISPLAY',
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR',
  'SSH_AUTH_SOCK', 'CODEX_HOME', 'GH_CONFIG_DIR', 'GIT_CONFIG_GLOBAL'];
const reserved = new Set([...PASS_ENV, 'ELECTRON_RUN_AS_NODE', 'OFFPEAK_CONFIG', 'OFFPEAK_HOME', 'ANTHROPIC_API_KEY',
  'OFFPEAK_DASHBOARD_TOKEN', 'NODE_OPTIONS']);

/**
 * @param {{base: object, configFile: string, homeDir: string, tokenEnv?: string,
 *   secrets: {hubBearer?: string|null, anthropicKey?: string|null}, dashboardToken?: string}} options
 */
export function agentEnv({ base, configFile, homeDir, tokenEnv = 'OFFPEAK_HUB_TOKEN', secrets = {}, dashboardToken,
  platform = process.platform, home = '' }) {
  if (!/^[A-Za-z_][A-Za-z_0-9]*$/.test(tokenEnv) || reserved.has(tokenEnv.toUpperCase())) throw new Error('Invalid hub token variable.');
  const env = {};
  const seen = new Set();
  for (const [name, value] of Object.entries(base)) {
    const key = name.toUpperCase();
    if (PASS_ENV.includes(key) && !seen.has(key) && typeof value === 'string') { env[name] = value; seen.add(key); }
  }
  if (platform === 'darwin') env.PATH = macPath(env.PATH, home);
  Object.assign(env, { ELECTRON_RUN_AS_NODE: '1', OFFPEAK_CONFIG: configFile, OFFPEAK_HOME: homeDir });
  if (secrets.hubBearer) env[tokenEnv] = secrets.hubBearer;
  if (secrets.anthropicKey) env.ANTHROPIC_API_KEY = secrets.anthropicKey;
  if (dashboardToken) env.OFFPEAK_DASHBOARD_TOKEN = dashboardToken;
  return env;
}

/** An app started from Finder or the Dock gets only /usr/bin:/bin:/usr/sbin:/sbin; add the usual tool folders
 * (Homebrew on Apple silicon and Intel, user-local, npm-global and Volta bins; nvm and fnm use versioned folders) so codex, gh and node are found. */
export function macPath(current = '', home = '') {
  const extra = ['/opt/homebrew/bin', '/usr/local/bin', ...home ? [home + '/.local/bin', home + '/.npm-global/bin', home + '/.volta/bin'] : []];
  const parts = current ? current.split(':') : [];
  return [...extra.filter(dir => !parts.includes(dir)), ...parts].join(':');
}

/** Delay before restarting a crashed dashboard: 5 s, 15 s, 1 min, 5 min, then every 15 min. */
export function backoffDelay(attempt) {
  return [5000, 15000, 60000, 300000][attempt] ?? 900000;
}

/** Spawn arguments for one agent command. */
export function agentSpawn({ execPath, agentDir, cwd, command, port, env }) {
  if (!Object.hasOwn(commands, command)) throw new Error('Unknown agent command.');
  if (command === 'dashboard' && !(Number.isInteger(port) && port > 0 && port < 65536)) throw new Error('Invalid port.');
  return { file: execPath, args: [path.join(agentDir, 'src', 'cli.js'), ...commands[command](port)],
    options: { cwd, env, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] } };
}

/** `offpeak dashboard` prints its loopback URL on a line of its own; it must be the port the app asked for. */
export function dashboardOriginFrom(line, expectedPort) {
  const match = /^http:\/\/127\.0\.0\.1:(\d{1,5})$/.exec(String(line).trim());
  if (!match) return null;
  const port = Number(match[1]);
  return port > 0 && port < 65536 && port === expectedPort ? 'http://127.0.0.1:' + port : null;
}

/** Ask the OS for a free loopback port, then release it for the dashboard child. */
export function freePort(net) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

/** Windows needs taskkill /T to stop the agent together with a running provider; elsewhere child.kill() is enough. */
export function stopArgs(pid, platform, systemRoot = process.env.SystemRoot ?? process.env.windir) {
  if (!Number.isInteger(pid) || pid <= 0) throw new Error('Invalid process id.');
  if (platform !== 'win32') return null;
  if (typeof systemRoot !== 'string' || !systemRoot) throw new Error('SystemRoot is not set.');
  return { file: path.win32.join(systemRoot, 'System32', 'taskkill.exe'), args: ['/pid', String(pid), '/T', '/F'] };
}
