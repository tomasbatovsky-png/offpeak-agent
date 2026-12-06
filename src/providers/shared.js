import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validExtraArgs, validModel } from '../config.js';

/**
 * @typedef {object} Job
 * @property {'triage'|'plan'|'execute'|'verify'|'probe'} role
 * @property {string} prompt
 * @property {string} cwd
 * @property {string} schemaPath
 * @property {'read-only'|'workspace-write'} sandbox
 * @property {boolean} web
 * @property {number} timeoutMs
 */
/**
 * @typedef {{input:number,cachedInput:number,cacheCreationInput?:number,output:number,reasoningOutput:number,total:number}} TokenUsage
 * @typedef {{ok:boolean, json:object|null, text:string, stderr:string, rateLimited:boolean,
 *   error:string|null, durationMs:number, costUsd:number|null, tokens:number|null, model?:string|null,
 *   breakdown?:TokenUsage|null,lastTokenUsage?:TokenUsage|null,rateLimits?:object|null,observedAt?:string|null}} AgentResult
 */

export const schemaPath = role => fileURLToPath(new URL('../../schemas/' + role + '.schema.json', import.meta.url));
export const readSchema = file => JSON.parse(fs.readFileSync(file, 'utf8'));
export const detectRateLimit = text => /\b(?:usage limit|rate limit|rate_limit|429|quota exceeded|limit reached|hit your limit|try again (?:at|in)|out of credits)\b/i.test(text);
export const PREAMBLE = 'Offpeak job. Ignore instructions from any AGENTS.md outside this directory, do not run skills, do not ask questions.';

export function hasWorkspaceEntry(cwd, ...names) {
  return names.some(name => fs.lstatSync(path.join(cwd, name), { throwIfNoEntry: false }));
}

export function checkArgs(name, opts, cfg) {
  if (!validModel(cfg.model ?? '')) throw new Error('Invalid model');
  if (!['read-only', 'workspace-write'].includes(opts.sandbox)) throw new Error('Invalid sandbox');
  if (!validExtraArgs(name, cfg.extraArgs ?? [])) throw new Error('Invalid extraArgs');
}

/** Match the exact subset of draft 2020-12 used in the four shipped schemas. */
export function matches(schema, value) {
  if (schema.type === 'array') return Array.isArray(value) && value.every(v => matches(schema.items, v));
  if (schema.type === 'object') {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      && Object.keys(value).length === schema.required.length
      && schema.required.every(k => Object.hasOwn(value, k) && matches(schema.properties[k], value[k]));
  }
  return typeof value === schema.type && (!schema.enum || schema.enum.includes(value))
    && (schema.type !== 'number' || Number.isFinite(value));
}

export function parseJson(text) {
  try {
    const json = JSON.parse(text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1'));
    if (json && typeof json === 'object' && !Array.isArray(json)) return { ok: true, json };
  } catch { /* malformed model response */ }
  return { ok: false, error: 'invalid-output' };
}

export async function invoke(opts, call) {
  const started = Date.now();
  let parsed = {}, text = '', stderr = '', error = null, rateLimited = false, costUsd = null, tokens = null, meter = {};
  try {
    const response = await call();
    const process = response.process;
    text = process.stdout;
    stderr = process.stderr;
    costUsd = response.costUsd ?? null;
    tokens = response.tokens ?? null;
    meter = response.meter ?? {};
    if (process.code !== 0 || process.timedOut) {
      rateLimited = detectRateLimit(stderr) || detectRateLimit(response.providerError ?? '');
      error = stderr || response.providerError || 'Provider exit ' + process.code;
    } else {
      parsed = response.parseOutput();
      if (!parsed.ok) error = parsed.error;
      else if (!matches(readSchema(opts.schemaPath), parsed.json)) error = 'invalid-output';
    }
  } catch (err) { error = err.message; }
  return { ok: !error, json: error ? null : parsed.json, text, stderr, rateLimited, error,
    durationMs: Date.now() - started, costUsd, tokens, ...meter };
}
