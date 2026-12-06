import { runProcess } from '../proc.js';
import { requireClaudeApiKey } from './claude-auth.js';
import { checkArgs, hasWorkspaceEntry, invoke, parseJson, PREAMBLE, readSchema } from './shared.js';

export { requireClaudeApiKey };

function checkClaudeWorkspace(cwd, action) {
  if (hasWorkspaceEntry(cwd, '.claude', '.mcp.json')) {
    throw new Error('workspace contains Claude configuration (.claude/ or .mcp.json); refusing to ' + action);
  }
}

export function buildClaudeArgs(opts, cfg) {
  checkArgs('claude', opts, cfg);
  const tools = ['Read(./**)', 'Glob(./**)', 'Grep(./**)'];
  if (opts.sandbox === 'workspace-write') tools.push('Write(./out/**)', 'Edit(./out/**)');
  if (opts.web) tools.push('WebSearch');
  // claude CLI's validator does not know the draft 2020-12 meta-schema, so drop $schema/$id.
  const { $schema, $id, ...schema } = readSchema(opts.schemaPath);
  return ['-p', '--bare', '--output-format', 'json', '--json-schema', JSON.stringify(schema),
    '--permission-mode', 'dontAsk', '--allowedTools', tools.join(','), '--setting-sources', '',
    '--strict-mcp-config', '--no-session-persistence', '--append-system-prompt', PREAMBLE,
    ...(cfg.model ? ['--model', cfg.model] : []), ...(cfg.extraArgs ?? []).filter(arg => arg !== '--bare')];
}

export function parseClaudeOutput(stdout) {
  const envelope = parseJson(stdout);
  if (!envelope.ok) return envelope;
  const { is_error, result, structured_output } = envelope.json;
  if (is_error === true) return { ok: false, error: String(result || 'Claude error') };
  if (structured_output != null) return { ok: true, json: structured_output };
  return parseJson(result);
}

/** @param {import('./shared.js').Job} opts @param {import('../config.js').ProviderConfig} cfg
 * @param {typeof runProcess} run @param {NodeJS.ProcessEnv} env @returns {Promise<import('./shared.js').AgentResult>} */
export function runClaude(opts, cfg, run = runProcess, env = process.env) {
  return invoke(opts, async () => {
    const key = requireClaudeApiKey(env);
    const redact = text => text.replaceAll(key, '[REDACTED]').replaceAll(key.trim(), '[REDACTED]');
    let response;
    try {
      checkClaudeWorkspace(opts.cwd, 'run Claude');
      const args = buildClaudeArgs(opts, cfg);
      try {
        response = await run(cfg.command, args, { input: opts.prompt, cwd: opts.cwd, timeoutMs: opts.timeoutMs, env });
      } finally {
        checkClaudeWorkspace(opts.cwd, 'accept Claude output');
      }
    } catch (err) {
      throw new Error(redact(err.message));
    }
    const process = { ...response, stdout: redact(response.stdout), stderr: redact(response.stderr) };
    const envelope = parseJson(process.stdout).json ?? {};
    const { input_tokens, output_tokens:output, cache_read_input_tokens:cachedInput=0,
      cache_creation_input_tokens:created=0 } = envelope.usage ?? {};
    const input = input_tokens + cachedInput + created;
    const breakdown = [input_tokens,cachedInput,created,output].every(n=>Number.isSafeInteger(n) && n>=0)
      ? {input,cachedInput,cacheCreationInput:created,output,reasoningOutput:0,total:input+output} : null;
    const models = Object.keys(envelope.modelUsage ?? {});
    return { process, costUsd: Number.isFinite(envelope.total_cost_usd) ? envelope.total_cost_usd : null,
      tokens: breakdown?.total ?? null, meter:{breakdown,model:envelope.model ?? (models.length===1 ? models[0] : null)},
      providerError: envelope.is_error === true && typeof envelope.result === 'string' ? envelope.result : '',
      parseOutput: () => parseClaudeOutput(process.stdout) };
  });
}
