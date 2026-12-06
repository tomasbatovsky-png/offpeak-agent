VIEWS.nastavenia = () => {
  const { pricing, providers } = S.data;
  const sizes = Object.entries(pricing.sizes).map(([size, price]) => ['Veľkosť ' + size, swMoney(price)]);
  return { title: 'Nastavenia', html: note('', 'Upravíš v config/offpeak.yml, dashboard sa obnoví sám.')
    + '<div class="grid c2">' + card({ t: 'Cenník', ic: 'euro', body: kv([...sizes, ['Násobok za prednosť', fmt.n(pricing.rushMultiplier, 2) + ' ×']]) })
    + card({ t: 'Automatické spracovanie', ic: 'check', body: kv([
      ['Schválenie z kreditu', pricing.autoApproveFromCredit ? 'Zapnuté' : 'Vypnuté'],
      ['Automatické doručenie', pricing.autoDeliver.enabled ? 'Zapnuté' : 'Vypnuté'],
      ['Minimálna istota overenia', fmt.pct(pricing.autoDeliver.minConfidence * 100)]]) })
    + card({ t: 'Poradie poskytovateľov', ic: 'bot', body: kv(agRoleRows()) }) + '</div><div class="grid c2">'
    + providers.map(p => card({ t: swProvider(p.name), sub: 'Kapacitné okná', ic: 'cal',
      body: kv(p.windows.map((w, i) => ['Okno ' + (i + 1), capWindowText(w)])), foot: swPause(p) })).join('') + '</div>' };
};
