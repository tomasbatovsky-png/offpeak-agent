var NAV = [
  { k: 'prehlad', l: 'Prehľad', ic: 'grid' },
  { k: 'ulohy', l: 'Úlohy', ic: 'inbox', detail: 'uloha' },
  { k: 'zakaznici', l: 'Zákazníci', ic: 'users' },
  { k: 'kapacita', l: 'Kapacita', ic: 'target', tabs: [['kapacita', 'Poskytovatelia'], ['okna', 'Okná'], ['spotreba', 'Spotreba']] },
  { k: 'zarobky', l: 'Zárobky', ic: 'euro' },
  { k: 'cennik', l: 'Cenník', ic: 'tag' },
  { k: 'agenti', l: 'Agenti a rozhrania', ic: 'bot', tabs: [['agenti', 'Smerovanie'], ['rozhrania', 'Rozhrania'], ['dennik', 'Denník']] },
  { k: 'nastavenia', l: 'Nastavenia', ic: 'cog' }
];

function shellHtml() {
  const items = NAV.map(n => '<a class="rail-i" data-k="' + n.k + '" href="#' + n.k + '">' + ic(n.ic, 18)
    + '<span>' + n.l + '</span><span class="nb" hidden></span></a>').join('');
  return '<div class="shell"><nav class="rail" id="rail" aria-label="Hlavné menu"><a class="rail-logo" href="#prehlad">'
    + LOGO + 'Offpeak</a><div class="rail-items">' + items + '</div></nav><div class="main"><div class="shell-head">'
    + '<header class="top">' + btn('', 'rail-toggle', { cls: 'only-m', ic: 'menu', tip: 'Menu' })
    + '<div class="crumb" id="crumb"></div><span class="fresh" id="fresh"></span>'
    + btn('Spustiť kolo', 'sw-action', { v: 'pri', sz: 'sm', ic: 'play', d: { command: 'run-once' }, states: ['Spúšťam', 'Spustené'] })
    + '<span id="repoLink"></span></header><div class="demo-banner" id="demoBanner" hidden>' + ic('info', 15)
    + 'Ukážkové dáta. Tlačidlá menia len túto kópiu, obnovením stránky sa vráti pôvodný stav.</div>'
    + '<div class="head-wrap"><div id="head" class="head"></div></div></div>'
    + '<main class="pg" id="pg"><div class="view" id="view"></div></main></div></div>';
}

function headHtml(v) {
  return (v.back ? btn('', '', { href: v.back, ic: 'back', tip: 'Späť na úlohy' }) : '')
    + '<div class="head-t"><h1>' + esc(v.title) + '</h1>'
    + (v.tag || v.sub ? '<div class="head-meta">' + (v.sub ? '<p>' + figureText(v.sub) + '</p>' : '') + (v.tag || '') + '</div>' : '')
    + '</div><div class="head-a">' + (v.act || '') + '</div>';
}

function patch(selector, html, keepPosition = true) {
  const el = $(selector);
  if (!el || el._source === html) return;
  const active = document.activeElement;
  const id = active?.id;
  const selection = active?.tagName === 'INPUT' ? [active.selectionStart, active.selectionEnd] : null;
  const restore = id && el.contains(active);
  const y = window.scrollY;
  el.innerHTML = html;
  el._source = html;
  if (keepPosition && y && el.closest('#pg')) keepWin(y);
  if (restore) {
    const field = document.getElementById(id);
    field?.focus({ preventScroll: true });
    if (selection && field?.setSelectionRange) field.setSelectionRange(...selection);
  }
}

function render(navigate = false) {
  const [name, arg] = (location.hash.slice(1) || 'prehlad').split('/');
  const nav = NAV.find(n => n.k === name || n.detail === name || n.tabs?.some(t => t[0] === name));
  const view = VIEWS[name]?.(arg) || { title: 'Stránka sa nenašla', html: btn('Späť na prehľad', '', { href: '#prehlad' }) };
  document.title = view.title + ' · Offpeak';
  $$('.rail-i').forEach(el => {
    const on = el.dataset.k === nav?.k;
    el.classList.toggle('on', on);
    if (on) el.setAttribute('aria-current', 'page'); else el.removeAttribute('aria-current');
    const count = NAVB[el.dataset.k]?.() || 0;
    const bubble = $('.nb', el);
    bubble.hidden = !count;
    bubble.textContent = count;
  });
  const tab = nav?.tabs?.find(t => t[0] === name);
  patch('#crumb', '<span class="crumb-root">Offpeak</span><span class="crumb-root">/</span><b>' + esc(nav?.l || view.title)
    + '</b>' + (tab ? '<span class="hide-m">/ &nbsp;' + esc(tab[1]) + '</span>' : ''));
  $('#demoBanner').hidden = S.data.mode !== 'demo';
  patch('#fresh', '<i class="dot' + (S.data.mode === 'live' ? ' live' : '') + '"></i><span>Aktualizované ' + figureText(fmt.ago(S.data.generatedAt)) + '</span>');
  patch('#repoLink', btn('', '', { v: 'sec', sz: 'sm', ic: 'code', cls: 'tip-l tip-b', href: swRepoUrl(), tip: 'Otvoriť repozitár na GitHube' }));
  patch('#head', headHtml(view));
  const tabBar = nav?.tabs ? tabs({ a: 'shell-tab', v: name, opts: nav.tabs }) : '';
  patch('#view', '<div class="stack">' + tabBar + view.html + '</div>', !navigate);
  if (pop.el()) pop.place();
  slide(document);
  if (navigate) {
    $('#rail').classList.remove('open');
    $('#pg').style.minHeight = '';
    window.scrollTo(0, 0);
  }
}

ACT['shell-tab'] = el => {
  if (el.getAttribute('aria-selected') === 'true') toast('Táto karta je otvorená.');
  else location.hash = el.dataset.v;
  did(el.textContent);
};
ACT['rail-toggle'] = () => {
  const open = $('#rail').classList.toggle('open');
  did(open ? 'Menu otvorené.' : 'Menu zatvorené.');
};
document.addEventListener('pointerdown', ev => {
  if (!ev.target.closest('#rail, [data-a="rail-toggle"]')) $('#rail').classList.remove('open');
});
