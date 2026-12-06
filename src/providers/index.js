import { providerAvailability } from '../capacity.js';
import { childEnv } from '../proc.js';
import { runCodex } from './codex.js';
import { runClaude } from './claude.js';

export { detectRateLimit } from './shared.js';

export function createProviders(cfg, { run, env } = {}) {
  return {
    codex: { run: opts => runCodex(opts, cfg.providers.codex, run, childEnv(cfg, env)) },
    claude: { run: opts => runClaude(opts, cfg.providers.claude, run, childEnv(cfg, env)) },
  };
}

/** Preference only changes ordering within the role's configured candidates. */
export function pickProvider(role, cfg, state, now, { exclude = [], prefer = null, ignoreWindows = false, env = process.env } = {}) {
  const candidates = cfg.roles[role];
  const order = candidates.includes(prefer) ? [prefer, ...candidates.filter(p => p !== prefer)] : candidates;
  return order.find(name => !exclude.includes(name) && !(role === 'execute' && state.probes?.[name]?.ok === false)
    && providerAvailability(name, cfg, state, now, { ignoreWindows, env }).ok) ?? null;
}
