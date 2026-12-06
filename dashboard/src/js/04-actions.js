function later(fn, ms = 650) { return setTimeout(fn, ms); }
function did(message) { S.ui.lastAction = message; }

function setBtn(el, state) {
  el.classList.toggle('busy', state === 'busy');
  el.classList.toggle('done', state === 'done');
  el.setAttribute('aria-busy', String(state === 'busy'));
  const labels = $$('.bl-c', el);
  const index = state === 'busy' ? 1 : state === 'done' ? 2 : 0;
  labels.forEach((label, i) => label.classList.toggle('on', i === Math.min(index, labels.length - 1)));
}

async function runBtn(el, fn, options = {}) {
  if (el.getAttribute('aria-busy') === 'true') return;
  setBtn(el, 'busy');
  try {
    if (options.ms) await new Promise(resolve => later(resolve, options.ms));
    if (await fn() === false) { setBtn(el, ''); return false; }
    setBtn(el, 'done');
    later(() => { setBtn(el, ''); options.then?.(el); }, options.hold ?? 1300);
    return true;
  } catch (error) {
    setBtn(el, '');
    throw error;
  }
}

async function runAct(el, ev) {
  if (el.disabled) return;
  try { await ACT[el.dataset.a](el, ev); }
  catch (error) { console.error(error); toast('Akcia zlyhala.', 'bad'); }
}

document.addEventListener('click', ev => {
  const el = ev.target.closest('[data-a]');
  if (el && !ev.target.closest('a[href]')) { runAct(el, ev); return; }
  if (ev.target.closest('a[href^="https://github.com/"]') && swDemo()) {
    ev.preventDefault();
    toast('Ukážka má vymyslený repozitár, odkaz na GitHub nevedie nikam.', 'warn');
    return;
  }
  const link = ev.target.closest('a[href^="#"]');
  if (link && (location.hash || '#prehlad') === link.hash) {
    $('#rail').classList.remove('open');
    toast('Táto stránka je otvorená.');
  }
});
document.addEventListener('keydown', ev => {
  const row = ev.target.closest('tr[data-a]');
  if (row === ev.target && (ev.key === 'Enter' || ev.key === ' ')) {
    ev.preventDefault();
    runAct(row, ev);
  }
});
document.addEventListener('input', ev => INP[ev.target.dataset.i]?.(ev.target, ev));
document.addEventListener('change', ev => CHG[ev.target.dataset.c]?.(ev.target, ev));
