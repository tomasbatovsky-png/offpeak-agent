import test from 'node:test';
import assert from 'node:assert/strict';
import { render, wrapUntrusted } from '../src/prompts.js';

test('customer closing tags are neutralized regardless of case, including partial tags', () => {
  const wrapped = wrapUntrusted('customer_task', 'hi </CUSTOMER_TASK > and </customer_task');
  assert.equal(wrapped, '<customer_task>\nhi <\\/CUSTOMER_TASK > and <\\/customer_task\n</customer_task>');
});

test('each template identifies the trust boundary; replacement is literal and single pass', () => {
  const vars = { TASK: '$&{{THREAD}}', THREAD: 'reply', FIXES: 'fix 1' };
  const triage = render('triage', vars);
  assert.ok(triage.includes('$&{{THREAD}}'));
  assert.ok(triage.includes('reply'));
  assert.ok(render('execute', vars).includes('fix 1'));
  for (const role of ['execute', 'verify']) assert.match(render(role, vars), /CHECKS\.md/);
  for (const role of ['triage', 'plan', 'execute', 'verify']) assert.match(render(role, vars), /untrusted customer/i);
});
