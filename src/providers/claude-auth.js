import { childEnv } from '../proc.js';

export function requireClaudeApiKey(env) {
  const name = 'ANTHROPIC_API_KEY';
  // Node passes the first lexicographic spelling of a duplicated Windows environment name.
  const keyName = process.platform === 'win32' ? Object.keys(env).sort().find(k => k.toUpperCase() === name) : name;
  const key = env[keyName ?? name];
  if (!key?.trim()) {
    throw new Error('Claude needs ANTHROPIC_API_KEY (API key only; a Claude subscription must not be used for Offpeak work).');
  }
  return key;
}

export function hasClaudeApiKey(cfg, env) {
  try {
    requireClaudeApiKey(childEnv(cfg, env));
    return true;
  } catch {
    return false;
  }
}
