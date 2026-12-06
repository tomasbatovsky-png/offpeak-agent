var swHttp = ['http:', 'https:'].includes(location.protocol);
var swReadSequence = 0;
var swSending = false;

var swOfflineShown = false;
var swShown = false; // True once anything was rendered (sample or live); a later flip of mode then reloads the page.
async function swRefresh() {
  const sequence = ++swReadSequence;
  let data = null;
  if (swHttp) {
    try {
      const response = await fetch('/api/state', { headers: { 'X-Offpeak-Token': SW_TOKEN }, cache: 'no-store' });
      const body = response.ok ? await response.json() : null;
      if (body?.mode === 'live' && Array.isArray(body.tasks)) data = body;
    } catch { /* Offline: keep what is shown. */ }
  }
  if (sequence !== swReadSequence) return;
  if (!data) {
    // Live data never falls back to the sample; the sample is only for a page that never reached the server.
    if (swShown) {
      if (S.data.mode === 'live' && !swOfflineShown) { swOfflineShown = true; toast('Server neodpovedá, zobrazujem posledné dáta.', 'warn'); }
      return;
    }
    data = DEMO_SNAPSHOT;
  }
  swOfflineShown = false;
  if (swShown && S.data.mode !== data.mode) {
    // Sample → live: start clean so no dialog, popover or button opened on sample data can reach the live server.
    location.reload();
    return;
  }
  S.data = data;
  swShown = true;
  render();
}

async function swPoll() {
  await swRefresh();
  if (swHttp) later(swPoll, 20000);
}

function swDemo() { return S.data.mode === 'demo'; }
async function swDemoSend(el, body) {
  did('Ukážková akcia.');
  const data = S.data;
  return runBtn(el, () => {
    if (S.data !== data) { toast('Dáta sa medzitým zmenili, akcia sa nevykonala.', 'warn'); return false; }
    try { toast('Ukážka · ' + swDemoApply(data, body), 'ok'); return true; }
    catch (error) { toast(error.message, 'bad'); return false; }
    finally { swShown = true; render(); }
  }, { ms: 450, hold: 700 });
}
async function swSend(el, body) {
  if (swDemo()) return swDemoSend(el, body);
  if (swSending) { toast('Predošlá akcia ešte prebieha.', 'warn'); return false; }
  swSending = true;
  did('Odoslanie akcie.');
  try {
    return await runBtn(el, async () => {
      try {
        const response = await fetch('/api/action', { method: 'POST', headers: {
          'Content-Type': 'application/json', 'X-Offpeak-Token': SW_TOKEN }, body: JSON.stringify(body) });
        const result = await response.json();
        const ok = response.ok && result.ok;
        toast(result.message, ok ? 'ok' : 'bad');
        return ok;
      } catch {
        toast('Akciu sa nepodarilo odoslať.', 'bad');
        return false;
      } finally { await swRefresh(); }
    });
  } finally { swSending = false; }
}
ACT['sw-action'] = el => {
  const { command, issue, provider } = el.dataset;
  if (command === 'approve' || command === 'reject') {
    const approve = command === 'approve';
    did('Otvorené potvrdenie.');
    confirmPop(el, { t: (approve ? 'Schváliť úlohu #' : 'Zamietnuť úlohu #') + issue + '?',
      sub: approve ? 'Potvrď, že platba za zákazku prišla.' : 'Zákazka bude zamietnutá.',
      ok: approve ? 'Schváliť' : 'Zamietnuť', tone: approve ? 'pri' : 'danger', a: 'sw-confirm', d: { command, issue } });
    return;
  }
  return swSend(el, { action:command, issue:issue ? Number(issue) : undefined, provider });
};
ACT['sw-confirm'] = el => {
  const anchor = pop.anchor();
  const { command, issue } = el.dataset;
  pop.close();
  return swSend(anchor || el, { action:command, issue:Number(issue) });
};

document.body.insertAdjacentHTML('afterbegin', shellHtml());
window.addEventListener('hashchange', () => { pop.close(); swShown = true; render(true); });
window.addEventListener('resize', debounce(() => slide(document), 120));
document.fonts?.ready.then(() => slide(document));
swPoll();
