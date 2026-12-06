function ovwQueue() {
  const rows = S.data.tasks.filter(swWaits).map(t => {
    const label = t.flags.includes('needs-human') ? 'Vyžaduje ľudskú kontrolu'
      : { quoted: 'Schváliť po platbe', review: 'Skontrolovať a doručiť', failed: 'Skontrolovať zlyhanie' }[t.state];
    return swListRow({ href: '#uloha/' + t.number, title: t.title, sub: '#' + t.number + ' · ' + label,
      lead: swTaskPrice(t.price), end: swStateBadge(t.state) });
  });
  return rows.join('') || empty({ ic: 'check', t: 'Žiadna úloha nečaká na rozhodnutie' });
}
function ovwCapacity() {
  const providers = S.data.providers;
  if (!providers.length) return empty({ ic: 'server', t: 'Bez poskytovateľov' });
  const now = new Date(S.data.generatedAt);
  const windows = providers.filter(p => p.enabled).flatMap(p => p.windows);
  return '<div class="cap-today">' + capScale() + capBand(windows, now, now) + capLegend(now) + '</div>' + providers.map(p => {
    const [label, tone] = swAvailability(p);
    return '<div class="sw-provider"><div class="row sb"><b>' + esc(swProvider(p.name)) + '</b>'
      + badge(label, tone) + '</div>' + swQuota(p) + '</div>';
  }).join('');
}
function ovwActivity() {
  return S.data.ledger.slice(0, 8).map(e => swListRow({ title: swLedgerText(e),
    lead: '<time class="activity-time num" datetime="' + esc(e.ts) + '">' + fmt.t(e.ts) + '<small>' + fmt.d(e.ts) + '</small></time>',
    href: e.issue ? '#uloha/' + e.issue : '', end: e.issue ? '<span class="mono t-mute">#' + esc(e.issue) + '</span>' : '' })).join('')
    || empty({ ic: 'clock', t: 'Zatiaľ bez aktivity' });
}
VIEWS.prehlad = () => {
  const { tasks, money, usage } = S.data;
  const quotes = tasks.filter(t => t.state === 'quoted').length;
  const running = tasks.filter(t => t.state === 'working').length;
  const queued = tasks.filter(t => t.state === 'approved').length;
  const metrics = [
    { l: 'Zarobené tento mesiac', v: swMoney(money.deliveredThisMonth), sub: 'Doručené zákazky' },
    { l: 'Čaká na schválenie', v: fmt.n(quotes), sub: 'Ponuky za ' + swMoney(money.quotedOpen) },
    { l: 'V práci a vo fronte', v: fmt.n(running + queued), sub: 'V práci: ' + running + ' · Vo fronte: ' + queued },
    { l: 'Overenie na prvý pokus', v: usage.verifyFirstPassRate == null ? 'Bez údajov' : fmt.pct(100 * usage.verifyFirstPassRate),
      sub: 'Z overených zákaziek' }
  ];
  return { title: 'Prehľad', sub: new Date(S.data.generatedAt).toLocaleDateString('sk-SK',
    { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
    html: '<div class="figures">' + metrics.map(kpi).join('') + swCoverage() + '</div><div class="grid overview-pair">'
    + card({ t: 'Čaká na teba', act: '<span class="num section-count">' + fmt.n(NAVB.ulohy()) + '</span>', p0: true, body: ovwQueue() })
    + card({ t: 'Kapacita teraz', ic: 'target', act: btn('', '', { href: '#kapacita', ic: 'arrow', tip: 'Poskytovatelia', v: 'ghost', sz: 'sm' }),
      p0: true, body: ovwCapacity() }) + '</div><div class="grid overview-pair start">'
    + card({ t: 'Zárobky po mesiacoch', ic: 'chart', body: swMonthChart() })
    + card({ t: 'Posledná aktivita', ic: 'clock', act: btn('Denník', '', { href: '#dennik', v: 'ghost', sz: 'sm' }),
      p0: true, body: ovwActivity() }) + '</div>' };
};
