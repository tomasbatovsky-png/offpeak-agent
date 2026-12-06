/** Wrap every external write port. Reads observe the real queue and ledger. */
export function dryRunPorts(deps) {
  if (deps.preview) return deps;
  const { gh, log, store } = deps;
  const note = msg => log('[dry-run] ' + msg);
  const github = {
    login: () => gh.login(), openPrUrl: branch => gh.openPrUrl(branch), listIssues: opts => gh.listIssues(opts), getIssue: n => gh.getIssue(n), prState: branch => gh.prState(branch),
    comment: (n, body) => note('#' + n + ' komentár ' + body),
    setLabels: (n, change) => note('#' + n + ' labely ' + JSON.stringify(change)),
    createPR: pr => note('PR ' + pr.title), closeIssue: n => note('Zatvoriť #' + n),
    mergePR: branch => note('Zlúčiť ' + branch),
    createIssue: issue => note('Vytvoriť issue ' + issue.title), ensureLabels: () => note('Vytvoriť labely'),
  };
  return { ...deps, preview: true, gh: github, git: { publish: ({ issue }) => note('Publikovať #' + issue.number) },
    store: { loadState: () => store.loadState(), readLedger: () => store.readLedger(), saveState: () => note('Uložiť stav'),
      listCustomers: () => store.listCustomers(), addCustomer: () => note('Pridať zákazníka'),
      changeCredit: () => note('Zmeniť kredit'), chargeIssue: () => null, refundIssue: () => note('Skontrolovať vrátenie kreditu'),
      updateState: () => note('Uložiť stav'), heartbeat: () => {}, isLocked: () => store.isLocked(),
      acquireLock: () => () => {}, appendLedger: e => note('Ledger ' + JSON.stringify(e)) },
    providers: Object.fromEntries(Object.keys(deps.cfg.providers).map(name => [name,
      { run: job => note('#' + job.issue + ' ' + job.role + ' (' + name + ')') }])) };
}
