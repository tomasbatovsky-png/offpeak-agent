import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { runInNewContext } from 'node:vm';

const sources = ['00-core','01-icons','02-ui','97-demo','99-boot'].map(name =>
  fs.readFileSync(new URL('../dashboard/src/js/' + name + '.js', import.meta.url), 'utf8'));

function boot(replies, handlers = {}) {
  const reloads = [], toasts = [], renders = [];
  const context = {
    DEMO_SNAPSHOT: { mode: 'demo', tasks: [] }, SW_TOKEN: 't', location: { protocol: 'http:', reload: () => reloads.push(1) },
    document: { body: { insertAdjacentHTML() {} }, addEventListener() {} }, window: { addEventListener: (type, fn) => { handlers[type] = fn; } }, pop: { close() {}, el() {} },
    shellHtml: () => '', later() {}, did() {}, toast: (m, t) => toasts.push([m, t]), modal: { close() {} },
    fetch: async () => { const r = await replies.shift(); if (!r) throw new Error('offline'); return { ok: true, json: async () => r }; }
  };
  const api = runInNewContext(sources.join('\n') + '\n;({ S, swRefresh })', { ...context, render: () => renders.push(1) });
  return { ...api, reloads, toasts, renders };
}
async function booted(replies) {
  const b = boot(replies);
  await new Promise(resolve => setTimeout(resolve)); // the boot poll reads first
  return b;
}
const live = { mode: 'live', tasks: [] };

test('a live first read does not count as a mode switch and does not reload', async () => {
  const b = await booted([live, live, live]);
  await b.swRefresh(); await b.swRefresh();
  assert.equal(b.S.data.mode, 'live');
  assert.equal(b.reloads.length, 0);
});

test('live data stays on screen when the server goes offline; sample to live reloads', async () => {
  const b = await booted([live]);
  await b.swRefresh(); await b.swRefresh();
  assert.equal(b.S.data, live);
  assert.equal(b.toasts.length, 1);
  const d = await booted([null, live]);
  assert.equal(d.S.data.mode, 'demo');
  assert.equal(d.renders.length, 1);
  await d.swRefresh();
  assert.equal(d.reloads.length, 1);
});

test('opening a page on the sample before a slow first live read makes the live read reload the page', async () => {
  const handlers = {};
  let answer;
  const slow = new Promise(resolve => { answer = resolve; });
  const b = boot([slow], handlers); // the boot read is pending: the live snapshot takes seconds
  handlers.hashchange(); // the user opens another page; it renders the sample (and could open a dialog)
  assert.equal(b.S.data.mode, 'demo');
  answer(live);
  await new Promise(resolve => setTimeout(resolve));
  assert.equal(b.reloads.length, 1);
  assert.notEqual(b.S.data, live);
});
