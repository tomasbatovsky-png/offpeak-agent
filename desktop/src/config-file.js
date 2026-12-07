import { parse, parseDocument } from 'yaml';

/** Apply the wizard's answers to the agent's YAML config, keeping its comments. The agent validates it on load. */

const keys = new Set(['hubUrl', 'repo', 'workspaceRoot', 'termsVersion', 'schedule', 'claude']);

export function desktopConfig(text, patch) {
  for (const key of Object.keys(patch)) if (!keys.has(key)) throw new Error('Unknown config field: ' + key);
  const doc = parseDocument(text);
  if (doc.errors.length) throw doc.errors[0];
  if (patch.hubUrl !== undefined) doc.setIn(['hub', 'url'], patch.hubUrl);
  if (patch.repo !== undefined) doc.setIn(['github', 'repo'], patch.repo);
  if (patch.workspaceRoot !== undefined) doc.setIn(['workspace', 'root'], patch.workspaceRoot);
  if (patch.termsVersion !== undefined) doc.setIn(['hub', 'termsVersion'], patch.termsVersion);
  if (patch.claude !== undefined) doc.setIn(['providers', 'claude', 'enabled'], patch.claude === true);
  if (patch.schedule !== undefined) {
    const { days, from, to } = patch.schedule;
    for (const name of ['codex', 'claude']) {
      doc.setIn(['providers', name, 'windows'], doc.createNode([{ days: [...days], from, to }], { flow: false }));
    }
  }
  return doc.toString();
}

/** The fields the desktop app reads back from the config. */
export function configSummary(text) {
  const cfg = parse(text) ?? {};
  const win = cfg.providers?.codex?.windows?.find(w => Array.isArray(w?.days));
  return { hubUrl: cfg.hub?.url ?? '', repo: cfg.github?.repo ?? '', tokenEnv: cfg.hub?.tokenEnv ?? 'OFFPEAK_HUB_TOKEN',
    termsVersion: cfg.hub?.termsVersion ?? '', claude: cfg.providers?.claude?.enabled === true,
    schedule: win ? { days: win.days, from: win.from, to: win.to } : null };
}
