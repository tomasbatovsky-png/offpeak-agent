// Regressions found by the first live run (2026-12-05).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildClaudeArgs } from '../src/providers/claude.js';
import { parseCodexTokens } from '../src/providers/codex.js';
import { relativizeWorkspace, scanText } from '../src/leakscan.js';

test('claude --json-schema omits $schema/$id (claude CLI rejects draft 2020-12 meta-schema)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-schema-'));
  const file = path.join(dir, 's.json');
  fs.writeFileSync(file, JSON.stringify({ $schema: 'https://json-schema.org/draft/2020-12/schema', $id: 'x', type: 'object',
    properties: { a: { type: 'string' } }, required: ['a'], additionalProperties: false }));
  const args = buildClaudeArgs({ schemaPath: file, sandbox: 'read-only', web: false }, {});
  const schema = JSON.parse(args[args.indexOf('--json-schema') + 1]);
  assert.equal(schema.$schema, undefined);
  assert.equal(schema.$id, undefined);
  assert.equal(schema.type, 'object');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('agent text: task workspace paths become relative, other paths stay (still caught by leak scan)', () => {
  const cwd = 'D:\\offpeak-work\\5';
  const text = 'Súbor D:\\offpeak-work\\5\\out\\preklady.md a d:/OFFPEAK-WORK/5/out/a.md; iný C:\\Users\\X\\secret.txt';
  const out = relativizeWorkspace(text, cwd);
  assert.equal(out, 'Súbor ./out/preklady.md a ./out/a.md; iný C:\\Users\\X\\secret.txt');
  assert.ok(scanText(relativizeWorkspace('D:\\offpeak-work\\6\\out\\x', cwd), 'PR', { root: 'D:\\offpeak-work' }),
    'a path into ANOTHER task workspace must still be flagged');
});

test('codex token count survives localized thousands separators', () => {
  assert.equal(parseCodexTokens('tokens used\n18 323\n'), 18323);
  assert.equal(parseCodexTokens('tokens used\n18 323'), 18323);
  assert.equal(parseCodexTokens('tokens used\n18 323'), 18323);
  assert.equal(parseCodexTokens('tokens used\n18,323'), 18323);
  assert.equal(parseCodexTokens('tokens used\n1234\nnext line 99'), 1234);
  assert.equal(parseCodexTokens('nothing here'), null);
});
