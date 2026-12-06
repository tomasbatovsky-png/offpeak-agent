function agRoleRows() {
  return Object.entries(S.data.roles).map(([role, order]) => [swRoles[role] || role, order.map(swProvider).join(' → ')]);
}
VIEWS.agenti = () => ({ title: 'Smerovanie agentov',
  html: note('', 'Pri overení má prednosť iný poskytovateľ: kontrolu robí iný výrobca než výrobu. Ak nie je dostupný, použije sa dostupný poskytovateľ.')
    + '<div class="grid c2">' + Object.entries(S.data.roles).map(([role, order]) => card({
      t: swRoles[role] || role, ic: ({ triage: 'inbox', plan: 'list', execute: 'code', verify: 'shield' })[role],
      body: '<ol class="ag-order">' + order.map(name => '<li>' + esc(swProvider(name)) + '</li>').join('') + '</ol>'
    })).join('') + '</div>' });

VIEWS.rozhrania = () => {
  const { github, runner, providers } = S.data;
  const repo = '<a href="' + esc(swRepoUrl()) + '">' + esc(S.data.repo) + '</a>';
  const connection = ok => badge(ok ? 'Pripojené' : 'Nedostupné', ok ? 'ok' : 'bad');
  const schedule = { registered: 'Zaregistrovaný', missing: 'Chýba', unknown: 'Neznámy' };
  const gitRows = [['Používateľ', github.user || 'Neuvedený'], ['Repozitár', repo, true]];
  if (github.error) gitRows.push(['Chyba', github.error]);
  return { title: 'Rozhrania', html: '<div class="grid c2">'
    + card({ t: 'GitHub', ic: 'code', act: connection(github.ok), body: kv(gitRows) })
    + card({ t: 'Spúšťač', ic: 'server', body: kv([['Posledné kolo', runner.lastPassAt ? fmt.dt(runner.lastPassAt) : 'Zatiaľ neprebehlo'],
      ['Zámok', runner.locked ? 'Obsadený' : 'Voľný'], ['Plánovač', schedule[runner.scheduler] || 'Neznámy'],
      ['Skúšobný beh', runner.dryRun ? 'Zapnutý' : 'Vypnutý']]) })
    + providers.map(p => card({ t: swProvider(p.name) + ' CLI', ic: 'bot', act: connection(p.cli.ok),
      body: kv([['Verzia', p.cli.version || 'Neznáma'], ['Pripojenie', p.cli.detail || 'Bez údajov']]) })).join('') + '</div>' };
};

function agLedgerTable() {
  const kind = ui('ledgerKind', 'all');
  return table({ rows: S.data.ledger.filter(e => kind === 'all' || kind === e.kind),
    cols: [{ l: 'Čas', cls: 'nowrap num', f: e => fmt.dt(e.ts) }, { l: 'Druh', f: e => badge(swKinds[e.kind] || 'Udalosť', 'mute') },
      { l: 'Úloha', cls: 'num', f: e => e.issue ? '<a href="#uloha/' + esc(e.issue) + '">#' + esc(e.issue) + '</a>' : '' },
      { l: 'Podrobnosti', f: e => figureText(swLedgerText(e)) }], empty: { t: 'Žiadne záznamy' } });
}
VIEWS.dennik = () => ({ title: 'Denník', html: card({ p0: true, body: '<div class="tbar">'
  + chips({ a: 'ag-kind', v: ui('ledgerKind', 'all'), opts: [['all', 'Všetky'], ...Object.entries(swKinds)] })
  + '</div><div id="agLedger">' + agLedgerTable() + '</div>' }) });
ACT['ag-kind'] = el => {
  if (el.getAttribute('aria-pressed') === 'true') toast('Tento filter je zapnutý.');
  uiSet('ledgerKind', pick(el)); patch('#agLedger', agLedgerTable()); did('Filter denníka zmenený.');
};
