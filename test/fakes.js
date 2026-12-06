import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { EXAMPLE, loadConfig } from '../src/config.js';
import { createStore } from '../src/store.js';
import { stateOf } from '../src/labels.js';
import { parse } from 'yaml';
import { crc32 } from 'node:zlib';

/** A PNG header with a valid IHDR chunk. Validation never decodes pixel data. */
export function png(width, height, padding = 0) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const length = Buffer.alloc(4), crc = Buffer.alloc(4);
    length.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr),
    chunk('tEXt', Buffer.alloc(padding, 0x61)), chunk('IEND', Buffer.alloc(0))]);
}

export const outputs = {
  triage: { decision: 'accept', language: 'sk', type: 'document', size: 'S', summary: 'Správa',
    acceptanceCriteria: ['Dodať správu'], questions: [], rejectReason: '', needsWeb: false },
  plan: { steps: ['Write report'], deliverables: [{ path: 'out/REPORT.md', description: 'Report' }],
    acceptanceCriteria: [{ id: 'a', criterion: 'Report', howToVerify: 'Read it' }], needsWeb: true },
  execute: { summary: 'Done', files: ['out/REPORT.md'], criteria: [{ id: 'a', met: true, evidence: 'REPORT.md: done' }], openIssues: [] },
  verify: { verdict: 'pass', criteria: [{ id: 'a', met: true, evidence: 'REPORT.md: done' }], hallucinationFlags: [], requiredFixes: [], confidence: 0.9 },
};
export const limited = { ok: false, error: 'rate limit', rateLimited: true, durationMs: 1 };

export class FakeGitHub {
  merged = new Set();
  constructor(issues = []) { this.issues = issues; this.writes = []; this.prs = []; this.prStatus = 'OPEN'; }
  find(n) { return this.issues.find(i => i.number === n); }
  async login() { return 'owner'; }
  async openPrUrl(branch) { return await this.prState(branch) === 'OPEN' && this.prs.some(p => p.branch === branch) ? 'https://example.test/pull/1' : null; }
  async listIssues({ label, state = 'open' }) { return structuredClone(this.issues.filter(i => (state === 'all' || i.state === state.toUpperCase()) && (!label || i.labels.includes(label)))); }
  async getIssue(n) { return structuredClone(this.find(n)); }
  async comment(n, body) {
    this.writes.push(['comment', n]); this.find(n).comments.push({ author: 'owner', body, createdAt: new Date().toISOString() });
  }
  async setIssueBody(n, body) {
    this.writes.push(['body', n]); this.find(n).body=body;
  }
  async setLabels(n, { add = [], remove = [] }) {
    this.writes.push(['labels', n]); const i = this.find(n);
    i.labels = [...new Set([...i.labels.filter(l => !remove.includes(l)), ...add])];
  }
  async createIssue(input) {
    const number = this.issues.length + 1;
    this.writes.push(['create', number]); this.issues.push({ ...input, number, state: 'OPEN', comments: [] }); return number;
  }
  async createPR(input) { this.writes.push(['pr', input.branch]); this.prs.push(input); return 'https://example.test/pull/1'; }
  async prState(branch) { return this.merged.has(branch) ? 'MERGED' : this.prStatus; }
  async mergePR(branch) { this.writes.push(['merge',branch]); this.merged.add(branch); }
  async closeIssue(n) { this.writes.push(['close', n]); this.find(n).state = 'CLOSED'; }
  async deleteIssue(n) { this.writes.push(['delete', n]); this.issues = this.issues.filter(i => i.number !== n); }
  async ensureLabels(defs) { this.writes.push(['setup', defs]); }
}

export function manualReviewFixture(t, issue) {
  const d = fixture(t,issue);
  d.cfg.runner.autoDeliver.enabled = false;
  return d;
}
export class FakeGit {
  published = [];
  async publish(input) { this.published.push(input); return { branch: 'task/' + input.issue.number }; }
}

export function fakeProvider(name, calls, queue) {
  return { async run(opts) {
    calls.push({ ...opts, name });
    const output = queue[opts.role]?.shift() ?? outputs[opts.role];
    if (output instanceof Error) throw output;
    if (output.ok === false) return output;
    if (opts.role === 'execute') {
      const out = path.join(opts.cwd, 'out');
      fs.writeFileSync(path.join(opts.cwd, 'CHECKS.md'), 'a: out/REPORT.md says "done"');
      fs.writeFileSync(path.join(out, 'REPORT.md'), 'done');
      fs.writeFileSync(path.join(out, 'round-' + calls.filter(c => c.role === 'execute').length + '.txt'), 'done');
    }
    return { ok: true, json: structuredClone(output), text: '', rateLimited: false, error: null, durationMs: 1 };
  } };
}

export function fixture(t, overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'config.yml');
  const example = parse(fs.readFileSync(EXAMPLE, 'utf8'));
  example.github.repo = 'x/y'; example.workspace.root = path.join(dir, 'work');
  fs.writeFileSync(file, JSON.stringify(example));
  const cfg = loadConfig(file);
  for (const p of Object.values(cfg.providers)) p.windows = [{ always: true }];
  const now = () => new Date(2026, 11, 4, 12);
  const store = createStore({ dir: path.join(dir, 'state'), now });
  const gh = new FakeGitHub([{ number: 1, title: 'Make a report', body: 'For December', labels: ['op:new'],
    author: 'customer', comments: [], state: 'OPEN', createdAt: '2026-12-01', ...overrides }]);
  const calls = [], queue = {}, logs = [];
  const issue = () => structuredClone(gh.issues[0]);
  return { dir, home:dir, env:{ANTHROPIC_API_KEY:'test-claude-secret'}, cfg, now, store, gh, git: new FakeGit(), issue, calls, queue, logs, log: msg => logs.push(msg),
    providers: Object.fromEntries(['codex','claude'].map(n => [n, fakeProvider(n, calls, queue)])),
    state: () => stateOf(issue()), ledger: kind => store.readLedger().filter(e => e.kind === kind) };
}
