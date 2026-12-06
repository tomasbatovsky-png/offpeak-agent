VIEWS.zarobky = () => {
  const { money, tasks, usage } = S.data;
  const delivered = tasks.filter(t => t.state === 'delivered');
  const hours = Object.values(usage.totals).reduce((sum, p) => sum + p.ms, 0) / 3600000;
  const count = delivered.length;
  const metrics = [
    ['Doručené spolu', swMoney(money.deliveredTotal)], ['Tento mesiac', swMoney(money.deliveredThisMonth)],
    ['Otvorené ponuky', swMoney(money.quotedOpen)], ['Schválené v práci', swMoney(money.approvedValue)],
    ['Priemerná cena', count ? swMoney(money.deliveredTotal / count) : 'Bez údajov'],
    ['Zárobok na hodinu práce agentov', hours ? swMoney(money.deliveredTotal / hours) : 'Bez údajov']
  ];
  const customers = money.byCustomer.map(c => ({ l: c.customer || 'Neuvedený', v: c.delivered, sub: swMoney(c.delivered) }));
  return { title: 'Zárobky', html: '<div class="figures figures-earnings">' + metrics.map(([l, v]) => kpi({ l, v })).join('')
    + swCoverage() + '</div><div class="grid c2">' + card({ t: 'Zárobky po mesiacoch', ic: 'chart', body: swMonthChart() })
    + card({ t: 'Podľa zákazníkov', ic: 'users', body: customers.length ? hbars(customers, { lw: 136, vw: 78 }) : empty({ t: 'Bez doručených zákaziek' }) })
    + '</div>' + card({ t: 'Balíky kreditu', ic: 'euro', p0: true, body: table({ rows: S.data.pricing.creditPacks,
      cols: [{l:'Platba', cls:'num', f:p => swMoney(p.pay)}, {l:'Pripísaný kredit', cls:'num', f:p => swMoney(p.credit)}] }) })
    + card({ t: 'Doručené úlohy', act: '<span class="num section-count">' + fmt.n(delivered.length) + '</span>', p0: true, body: taskTable(delivered) }) };
};
