VIEWS.zakaznici = () => ({
  title: 'Zákazníci',
  html: card({ p0: true, body: table({ rows: S.data.customers, empty: { ic: 'users', t: 'Zatiaľ bez zákazníkov' },
    cols: [
      { l: 'Prezývka', k: 'nick' },
      { l: 'Kredit', al: 'r', f: c => swMoney(c.credit) },
      { l: 'Úlohy', al: 'r', k: 'tasks' },
      { l: 'Doručené', al: 'r', k: 'delivered' },
      { l: '', al: 'r', f: c => btn('Pridať kredit', 'customer-credit', { sz: 'sm', d: { customer: c.nick } }) }
    ] }) })
});

ACT['customer-credit'] = el => {
  const customer = el.dataset.customer;
  modal.open({ t: 'Pridať kredit', sub: customer, w: 'sm',
    body: field({ l: 'Suma (' + S.data.currency + ')', id: 'credit-amount', type: 'number', step: 'any' })
      + '<label class="credit-pack"><input id="credit-pack" type="checkbox"> podľa balíka</label>',
    foot: btn('Zrušiť', 'ov-close') + btn('Pridať kredit', 'customer-save', { v: 'pri', d: { customer }, states: ['Ukladám', 'Uložené'] })
  });
};
ACT['customer-save'] = async el => {
  const amount = $('#credit-amount').valueAsNumber;
  if (!Number.isFinite(amount) || Math.abs(amount) > 10000) {
    fieldMsg('credit-amount', 'Zadajte sumu od -10 000 do 10 000.', 'err');
    return;
  }
  const dialog = modal.el();
  if (await swSend(el, { action: 'credit', customer: el.dataset.customer, amount, pack: $('#credit-pack').checked })
      && dialog === modal.el()) modal.close();
};
