function catalogTokenLine(tokens) {
  if (!tokens) return '<small class="t2">Tokeny nezmerané</small>';
  const total = tokens.input + tokens.output;
  const label = total >= 1e6 ? fmt.n(total / 1e6, 2) + NB + 'M tokenov'
    : fmt.n(total) + NB + plural(total, 'token', 'tokeny', 'tokenov');
  const detail = 'Vstup ' + fmt.n(tokens.input) + ' (z toho z pamäte ' + fmt.n(tokens.cached) + '), výstup ' + fmt.n(tokens.output);
  return '<small class="t2" title="' + detail + '">' + label + '</small>';
}

function catalogComparison({ measured: { n, actualUsd, quotedUsd, tokens } }) {
  if (!n) return '<span class="catalog-empty">\u2014</span>';
  const median = value => value == null ? '\u2014' : fmt.n(value, 2);
  const pair = median(actualUsd) + ' / ' + median(quotedUsd) + NB + 'USD';
  let warning = '';
  if (actualUsd != null && quotedUsd != null && Math.max(actualUsd, quotedUsd) > 2 * Math.min(actualUsd, quotedUsd)) {
    const reason = actualUsd > quotedUsd ? 'Nameraný API ekvivalent prekročil dvojnásobok odhadu.' : 'Odhad prekročil dvojnásobok nameraného API ekvivalentu.';
    warning = ' <span title="' + reason + '">' + badge('Odchýlka', 'warn') + '</span>';
  }
  return '<span class="catalog-mobile">Merania ' + fmt.n(n) + ' · </span>'
    + '<span class="catalog-pair" title="Skutočnosť / odhad (mediány API ekvivalentu)">' + pair + '</span>' + warning + catalogTokenLine(tokens);
}

function catalogSummary(presets) {
  if (!presets.length) return '';
  const prices = presets.map(p => p.weekendCents);
  const web = presets.find(p => p.id === 'web');
  const average = Math.round(prices.reduce((sum, cents) => sum + cents, 0) / prices.length);
  const summary = 'Najlacnejšie od ' + fmt.eur(Math.min(...prices) / 100)
    + (web ? ' · web od ' + fmt.eur(web.weekendCents / 100) : '') + ' · priemer ' + fmt.eur(average / 100);
  return '<p class="catalog-summary t-sm">' + figureText(summary) + '</p>';
}

VIEWS.cennik = () => {
  const presets = S.data.catalog || [];
  const body = table({ rows: presets, cols: [
    { l: 'Úloha', cls: 'catalog-task', f: p => '<div class="catalog-item"><span class="catalog-preview">' + (SW_PREVIEWS[p.id] || '')
      + '</span><div><b class="t1">' + esc(p.title) + '</b><small class="t2">' + figureText(p.unit) + '</small></div></div>' },
    { l: 'Kupujúci platí', al: 'r', cls: 'catalog-buyer', f: p => '<b>' + fmt.eur(p.weekendCents / 100)
      + '</b><small class="t2">expres ' + fmt.eur(p.expressCents / 100) + '</small>' },
    { l: 'Vy dostanete', al: 'r', cls: 'catalog-seller t-pri', f: p => '<span class="catalog-mobile">vy </span>' + fmt.eur(p.sellerCents / 100) },
    { l: 'Merania', al: 'r', cls: 'catalog-count', f: p => p.measured.n ? fmt.n(p.measured.n) : '\u2014' },
    { l: 'Skutočnosť / odhad', al: 'r', cls: 'catalog-comparison', f: catalogComparison }
  ] });
  return { title: 'Cenník', sub: 'Takto vidia ceny kupujúci. Vy dostanete 80 %.',
    html: catalogSummary(presets) + card({ cls: 'catalog', body, p0: true }) };
};
