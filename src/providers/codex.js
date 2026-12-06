import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runProcess, withoutEnv } from '../proc.js';
import { parseCodexStream } from './codex-stream.js';
import { checkArgs, hasWorkspaceEntry, invoke, parseJson, PREAMBLE } from './shared.js';

export function buildCodexArgs(opts, cfg, lastMsgFile) {
  checkArgs('codex', opts, cfg);
  const effort = cfg.effort?.[opts.role];
  return ['exec', '--json', '--skip-git-repo-check', '--ephemeral', '--color', 'never', '-C', opts.cwd,
    '-s', opts.sandbox, '--output-schema', opts.schemaPath, '-o', lastMsgFile,
    ...(cfg.model ? ['-m', cfg.model] : []), ...(opts.web ? ['-c', 'web_search="live"'] : []),
    ...(effort ? ['-c', 'model_reasoning_effort="' + effort + '"'] : []),
    ...(cfg.extraArgs ?? []), '-'];
}

/** Codex prints "tokens used" then the count, often with a localized (no-break) thousands separator. */
export function parseCodexTokens(stderr) {
  const m = /\btokens used\s*\r?\n?\s*(\d[\d,   ]*)/i.exec(String(stderr ?? ''));
  return m ? Number(m[1].replace(/[^\d]/g, '')) : null;
}

/** @param {import('./shared.js').Job} opts @param {import('../config.js').ProviderConfig} cfg
 * @param {typeof runProcess} run @param {NodeJS.ProcessEnv} env @returns {Promise<import('./shared.js').AgentResult>} */
export async function runCodex(opts, cfg, run = runProcess, env = process.env) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-message-'));
  const file = path.join(dir, 'last.json');
  try {
    return await invoke(opts, async () => {
      if (hasWorkspaceEntry(opts.cwd, '.codex')) {
        throw new Error('workspace contains Codex configuration (.codex/); refusing to run Codex');
      }
      const process = await run(cfg.command, buildCodexArgs(opts, cfg, file),
        { input: PREAMBLE + '\n\n' + opts.prompt, cwd: opts.cwd, timeoutMs: opts.timeoutMs,
          env: withoutEnv(env, 'ANTHROPIC_API_KEY') });
      const {providerError,...meter} = parseCodexStream(process.stdout);
      return { process, meter, providerError, tokens: meter.breakdown?.total ?? parseCodexTokens(process.stderr),
        parseOutput: () => parseJson(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '') };
    });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
