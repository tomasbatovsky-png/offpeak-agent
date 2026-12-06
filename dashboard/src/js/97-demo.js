// Demo mode: actions change the in-memory sample data only, following src/dashboard/actions.js and the runner.
var swDemoLabels = { approve: 'Schválené', deliver: 'Na doručenie', reject: 'Zamietnuté', retry: 'Znova v rade',
  'run-once': 'Kolo', pause: 'Pozastavenie', resume: 'Obnovenie', credit: 'Kredit' };

// Removes float noise (29.99 + 0.01) without dropping sub-cent amounts the form accepts.
function swDemoCents(value) { return Math.round(value * 1e9) / 1e9; }
function swDemoMoney(data) {
  const m = data.money, sum = states => data.tasks.filter(t => states.includes(t.state)).reduce((s, t) => s + (t.price || 0), 0);
  m.quotedOpen = sum(['quoted']);
  m.approvedValue = sum(['approved', 'working', 'review']);
  if (m.subscriptionsMonthly) m.coverageThisMonth = m.deliveredThisMonth / m.subscriptionsMonthly;
}
function swDemoBook(data, t) {
  const m = data.money, price = t.price || 0;
  m.deliveredTotal += price;
  m.deliveredThisMonth += price;
  if (m.byMonth.length) m.byMonth[m.byMonth.length - 1].delivered += price;
  let row = m.byCustomer.find(c => c.customer === t.customer);
  if (!row) m.byCustomer.push(row = { customer: t.customer, delivered: 0, tasks: 0 });
  row.delivered += price; row.tasks += 1;
  const c = data.customers.find(x => x.nick === t.customer);
  if (c) c.delivered += 1;
}
function swDemoRun(data) {
  // Like the runner: marked deliveries and credit-paid quotes need no model; one model step per pass otherwise.
  const done = [];
  for (const t of data.tasks.filter(x => x.state === 'review' && x.flags.includes('deliver'))) {
    t.state = 'delivered'; t.flags = t.flags.filter(f => f !== 'deliver' && f !== 'needs-human'); t.updatedAt = data.runner.lastPassAt;
    data.ledger.unshift({ ts: data.runner.lastPassAt, kind: 'delivered', issue: t.number, price: t.price, currency: data.currency });
    swDemoBook(data, t);
    done.push('úloha #' + t.number + ' doručená');
  }
  if (data.pricing.autoApproveFromCredit) for (const t of data.tasks.filter(x => x.state === 'quoted' && x.price != null)) {
    const c = data.customers.find(x => x.nick === t.customer);
    if (!c || c.credit < t.price) continue;
    c.credit = swDemoCents(c.credit - t.price); t.state = 'approved'; t.updatedAt = data.runner.lastPassAt;
    data.ledger.unshift({ ts: data.runner.lastPassAt, kind: 'credit', customer: c.nick, amount: -t.price, balance: c.credit });
    done.push('úloha #' + t.number + ' zaplatená z kreditu');
  }
  const step = swDemoStep(data);
  return [...done, step].filter(Boolean).join(', ') || 'nebolo čo robiť';
}
function swDemoStep(data) {
  const now = data.runner.lastPassAt;
  const ready = data.providers.filter(p => p.enabled && !p.paused && (p.available || p.exhaustedUntil && Date.parse(p.exhaustedUntil) < Date.parse(now)));
  const find = test => data.tasks.find(test);
  if (!find(x => ['new', 'approved', 'working'].includes(x.state))) return '';
  if (!ready.length) return 'žiadny model nie je k dispozícii, úlohy čakajú';
  let t;
  if ((t = find(x => x.state === 'working'))) { t.state = 'review'; t.updatedAt = now; return 'úloha #' + t.number + ' čaká na kontrolu'; }
  if ((t = find(x => x.state === 'approved'))) { t.state = 'working'; t.updatedAt = now; return 'úloha #' + t.number + ' je v práci'; }
  t = find(x => x.state === 'new');
  t.state = 'quoted'; t.size = 'M'; t.price = data.pricing.sizes.M; t.updatedAt = now;
  data.ledger.unshift({ ts: now, kind: 'quote', issue: t.number, price: t.price, currency: data.currency, size: 'M' });
  if (data.money.byMonth.length) data.money.byMonth[data.money.byMonth.length - 1].quoted += t.price;
  return 'úloha #' + t.number + ' ocenená na ' + swMoney(t.price);
}

function swDemoApply(data, body, now = new Date().toISOString()) {
  const { action, issue: number, provider, customer, amount, pack } = body;
  const event = message => data.ledger.unshift({ ts: now, kind: 'event', issue: number ?? null, provider, action,
    message: swDemoLabels[action] + (number ? ' #' + number : '') + ' · ' + message });
  if (action === 'credit') {
    const c = data.customers.find(x => x.nick === customer);
    if (!c) throw new Error('Neznámy zákazník.');
    if (!Number.isFinite(amount) || Math.abs(amount) > 10000) throw new Error('Neplatná suma.');
    let credit = amount;
    if (pack) {
      const p = data.pricing.creditPacks.find(x => x.pay === Math.abs(amount));
      if (!p) throw new Error('Balík s touto sumou neexistuje.');
      credit = Math.sign(amount) * p.credit;
    }
    c.credit = swDemoCents(c.credit + credit);
    data.ledger.unshift({ ts: now, kind: 'credit', customer, amount: credit, balance: c.credit });
    return 'Zostatok: ' + swMoney(c.credit);
  }
  if (action === 'run-once') {
    data.runner.lastPassAt = now;
    data.generatedAt = now;
    const result = swDemoRun(data);
    swDemoMoney(data);
    event(result);
    return 'Kolo prebehlo: ' + result + '.';
  }
  if (action === 'pause' || action === 'resume') {
    const p = data.providers.find(x => x.name === provider);
    if (!p) throw new Error('Neznámy poskytovateľ.');
    p.paused = action === 'pause';
    p.available = !p.paused && !(p.exhaustedUntil && Date.parse(p.exhaustedUntil) > Date.parse(now));
    event(p.paused ? 'pozastavený' : 'obnovený');
    return p.paused ? 'Poskytovateľ pozastavený.' : 'Poskytovateľ obnovený.';
  }
  const t = data.tasks.find(x => x.number === number);
  if (!t) throw new Error('Zákazka neexistuje.');
  const allowed = action === 'approve' && ['quoted', 'needs-info'].includes(t.state)
    || action === 'deliver' && t.state === 'review' && !t.flags.includes('deliver')
    || action === 'reject' && !['delivered', 'rejected'].includes(t.state)
    || action === 'retry' && t.state === 'failed';
  if (!allowed) throw new Error('Stav zákazky nepovoľuje túto akciu.');
  t.updatedAt = now;
  if (action === 'deliver') {
    // Like the server: mark for delivery; the next run sends the files and books the revenue.
    t.flags = [...t.flags, 'deliver'];
    event('doručí sa v najbližšom kole');
    return 'Zákazka #' + number + ' sa doručí v najbližšom kole.';
  }
  t.state = { approve: 'approved', reject: 'rejected', retry: 'approved' }[action];
  if (action === 'retry') t.flags = t.flags.filter(f => f !== 'needs-human');
  swDemoMoney(data);
  event('hotovo');
  return 'Zákazka #' + number + ': ' + swDemoLabels[action].toLowerCase() + '.';
}
