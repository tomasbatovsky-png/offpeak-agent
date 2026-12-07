import { spawn } from 'cross-spawn';
import fs from 'node:fs';
import path from 'node:path';

/** Windows treats environment names case-insensitively, including in child processes. */
export function withoutEnv(env, ...names) {
  const excluded = names.map(name => name.toUpperCase());
  return Object.fromEntries(Object.entries(env).filter(([name]) => !excluded.includes(name.toUpperCase())));
}

/** The desktop app's per-launch dashboard token (see src/cli.js dashboard). */
export const DASHBOARD_TOKEN_ENV = 'OFFPEAK_DASHBOARD_TOKEN';

/** The hub bearer is reserved for the bridge, including when its variable name is customized.
 * The desktop dashboard token never leaves the agent either. */
export function childEnv(cfg, env = process.env, ...otherSecrets) {
  // ELECTRON_RUN_AS_NODE starts the desktop app's agent; an Electron-based tool must not inherit it.
  return withoutEnv(env, cfg.hub?.tokenEnv ?? 'OFFPEAK_HUB_TOKEN', DASHBOARD_TOKEN_ENV, 'ELECTRON_RUN_AS_NODE', ...otherSecrets);
}

// Children of runProcess that are still running, so a stopped agent can stop them too.
const active = new Set();

/** Track a child started elsewhere (the desktop dashboard's run-once pass) until it exits. */
export function trackChild(child) {
  const entry = { child, group: false };
  active.add(entry);
  child.once?.('exit', () => active.delete(entry));
  child.once?.('error', () => active.delete(entry));
}

/** Stop every running child: a process group with SIGKILL, a plain child with SIGTERM so it can clean up. */
export function stopActiveProcesses(killProcess = process.kill) {
  for (const { child, group } of active) {
    if (group && Number.isInteger(child.pid)) {
      try { killProcess(-child.pid, 'SIGKILL'); continue; }
      catch { /* The group is gone; signal the child below. */ }
    }
    try { child.kill('SIGTERM'); } catch { /* Already exited. */ }
  }
}

// cross-spawn searches the child's cwd first on Windows. Resolve the owner's
// executable before entering a directory containing model-generated files.
function executable(cmd, env) {
  if (path.basename(cmd) !== cmd) return path.resolve(cmd);
  const search = Object.entries(env ?? process.env).find(([key]) => key.toUpperCase() === 'PATH')?.[1] ?? '';
  const extensions = process.platform === 'win32' && !path.extname(cmd)
    ? (env?.PATHEXT ?? process.env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean) : [''];
  for (const entry of search.split(path.delimiter)) {
    const dir = entry.replace(/^"|"$/g, '');
    if (!path.isAbsolute(dir)) continue;
    for (const ext of extensions) {
      const file = path.join(dir, cmd + ext);
      if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) continue;
      try { fs.accessSync(file, fs.constants.X_OK); return fs.realpathSync.native(file); }
      catch { /* try the next executable */ }
    }
  }
  throw new Error('Command not found on PATH: ' + cmd);
}

/** Execute a trusted command with separate argv and stdin. A process failure is a nonzero result.
 * @param {string} cmd @param {string[]} args
 * `processGroup` starts the child in its own process group on Unix so a timeout kills its helpers too.
 * @param {{input?:string,cwd?:string,timeoutMs?:number,env?:object,processGroup?:boolean}} options
 */
export function runProcess(cmd, args, { input = '', cwd, timeoutMs, env, processGroup = false } = {}, spawnChild = spawn,
  platform = process.platform, killProcess = process.kill) {
  const group = processGroup && platform !== 'win32';
  return new Promise(resolve => {
    let child, timer, timedOut = false, entry;
    const stdout = [], stderr = [];
    function finish(code, diagnostic = '') {
      clearTimeout(timer);
      active.delete(entry);
      if (timedOut) diagnostic = 'Process timeout';
      resolve({ code: timedOut ? 1 : code ?? 1, stdout: Buffer.concat(stdout).toString(),
        ...(timedOut && { timedOut: true }), stderr: [Buffer.concat(stderr).toString(), diagnostic].filter(Boolean).join('\n') });
    }
    try {
      const program = executable(cmd, env);
      const childEnv = process.platform === 'win32' ? { ...(env ?? process.env), NoDefaultCurrentDirectoryInExePath: '1' } : env;
      child = spawnChild(program, args, { cwd, env: childEnv, shell: false, windowsHide: true, stdio: 'pipe', detached: group });
      entry = { child, group };
      active.add(entry);
      child.stdout.on('data', chunk => stdout.push(chunk));
      child.stderr.on('data', chunk => stderr.push(chunk));
      child.once('error', err => finish(1, err.message));
      child.once('close', code => finish(code));
      child.stdin.on('error', err => {
        if (err.code !== 'EPIPE' && err.code !== 'EOF') stderr.push(Buffer.from(err.message));
      });
      if (timeoutMs > 0) timer = setTimeout(() => {
        timedOut = true;
        if (platform === 'win32' && Number.isInteger(child.pid)) {
          try {
            const killer = spawnChild(path.win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe'),
              ['/pid', String(child.pid), '/T', '/F'], { shell: false, windowsHide: true, stdio: 'ignore' });
            killer.once('error', () => { child.kill('SIGKILL'); finish(1); });
            killer.once('close', code => { if (code !== 0) child.kill('SIGKILL'); finish(1); });
            return;
          } catch { /* Fall back to the provider process if taskkill could not start. */ }
        }
        if (group && Number.isInteger(child.pid)) {
          try { killProcess(-child.pid, 'SIGKILL'); finish(1); return; }
          catch { /* The group is gone; terminate the child below. */ }
        }
        child.kill('SIGKILL');
        finish(1);
      }, timeoutMs);
      child.stdin.end(input);
    } catch (err) { finish(1, err.message); }
  });
}
