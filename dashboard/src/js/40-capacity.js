function capWindowText(w) {
  if (w.always) return 'Nepretržite';
  if (w.lastDaysOfMonth) return 'Posledné dni v mesiaci: ' + w.lastDaysOfMonth;
  return w.days.map(d => swDays[swWeekKeys.indexOf(d)]).join(', ') + ' · ' + w.from + ' až ' + w.to;
}
function capCard(p) {
  const [label, tone] = swAvailability(p);
  return card({ t: swProvider(p.name), ic: 'server', act: badge(label, tone), body: '<div class="stack">'
    + kv([['Rozhranie CLI', p.cli.version || 'Bez verzie'], ['Pripojenie', p.cli.detail || (p.cli.ok ? 'Pripravené' : 'Nedostupné')],
      ['Roly', p.roles.map(r => swRoles[r]).join(', ')], ['Limit do', p.exhaustedUntil ? fmt.dt(p.exhaustedUntil) : 'Bez obmedzenia']])
    + swQuota(p) + '</div>', foot: swPause(p) });
}
VIEWS.kapacita = () => ({ title: 'Kapacita', html: '<div class="grid c2">' + S.data.providers.map(capCard).join('') + '</div>' });

function capMinute(time) {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}
// Ranges are local clock minutes, with an exclusive end for drawing adjacent windows.
function capSegments(windows, date) {
  const day = date.getDay();
  const today = swWeekKeys[(day + 6) % 7], yesterday = swWeekKeys[(day + 5) % 7];
  const last = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  const monthEnd = windows.some(w => w.lastDaysOfMonth && date.getDate() > last - w.lastDaysOfMonth);
  const ranges = [];
  for (const w of windows) {
    if (w.always) return { regular: [[0, 1440]], monthEnd };
    if (w.lastDaysOfMonth) continue;
    const start = capMinute(w.from), end = capMinute(w.to) + 1;
    const overnight = w.from > w.to;
    if (w.days.includes(today)) ranges.push([start, overnight ? 1440 : end]);
    if (overnight && w.days.includes(yesterday)) ranges.push([0, end]);
  }
  const merged = [];
  for (const [start, end] of ranges.sort((a, b) => a[0] - b[0])) {
    const prev = merged.at(-1);
    if (prev && prev[1] >= start) prev[1] = Math.max(prev[1], end);
    else merged.push([start, end]);
  }
  return { regular: merged, monthEnd };
}
function capClock(minute) {
  return String(Math.floor(minute / 60)).padStart(2, '0') + ':' + String(minute % 60).padStart(2, '0');
}
function capScale() {
  return '<div class="cap-scale num" aria-hidden="true">' + ['00', '06', '12', '18', '24'].map(h => '<span>' + h + '</span>').join('') + '</div>';
}
function capBand(windows, date, now) {
  const { regular, monthEnd } = capSegments(windows, date);
  const current = date.toDateString() === now.toDateString();
  const time = now.getHours() * 60 + now.getMinutes();
  const details = [fmt.d(date)];
  if (regular.length) details.push('Pravidelné okno: ' + regular.map(([a, b]) => capClock(a) + ' až ' + capClock(b - 1)).join(', '));
  if (monthEnd) details.push('koniec mesiaca: celý deň');
  if (!regular.length && !monthEnd) details.push('Bez plánovaného okna');
  if (current) details.push('Teraz ' + fmt.t(now));
  const description = details.join(' · ');
  return '<div class="cap-band" role="img" aria-label="' + esc(description) + '" title="' + esc(description) + '">'
    + (monthEnd ? '<i class="cap-segment month-end" style="--start:0;--minutes:1440"></i>' : '')
    + regular.map(([a, b]) => '<i class="cap-segment" style="--start:' + a + ';--minutes:' + (b - a) + '"></i>').join('')
    + '<span class="cap-ticks" aria-hidden="true">' + '<i></i>'.repeat(24) + '</span>'
    + (current ? '<i class="cap-now" style="--start:' + time + '"></i>' : '') + '</div>'
    + (monthEnd ? '<small class="cap-month-label" aria-hidden="true">koniec mesiaca</small>' : '');
}
function capLegend(now) {
  return '<div class="sw-legend"><span><i class="cap-key"></i>Pravidelné okno</span>'
    + '<span><i class="cap-key month-end"></i>Koniec mesiaca</span>'
    + '<span><i class="cap-key now"></i>Teraz · <time class="num">' + swDayTime(now) + '</time></span></div>';
}
function capWeek(p, now) {
  const today = (now.getDay() + 6) % 7;
  const rows = swDays.map((name, day) => {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - today + day);
    return '<tr' + (day === today ? ' aria-current="date"' : '') + '><th scope="row">' + name
      + '</th><td>' + capBand(p.windows, date, now) + '</td></tr>';
  }).join('');
  const end = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const notes = p.windows.filter(w => w.lastDaysOfMonth).map(w => {
    const start = new Date(now.getFullYear(), now.getMonth(), Math.max(1, end - w.lastDaysOfMonth + 1));
    const finish = new Date(now.getFullYear(), now.getMonth(), end);
    return note('', 'Koniec mesiaca: <span class="num">' + fmt.d(start) + '</span> až <span class="num">' + fmt.d(finish) + '</span>.');
  }).join('');
  return card({ t: swProvider(p.name), sub: p.windows.map(capWindowText).join(' / '),
    body: '<table class="cap-week"><caption class="sr">Týždenné okná podľa hodín</caption>'
      + '<thead><tr><th scope="col">Deň</th><th scope="col"><span class="sr">Hodiny</span>' + capScale()
      + '</th></tr></thead><tbody>' + rows + '</tbody></table>' + capLegend(now) + notes });
}
VIEWS.okna = () => ({ title: 'Okná kapacity', html: S.data.providers.map(p => capWeek(p, new Date(S.data.generatedAt))).join('') });

function capUsageDays() {
  const now = new Date(S.data.generatedAt);
  const rows = new Map(S.data.usage.byDay.map(d => [d.date, d]));
  return Array.from({ length: 30 }, (_, i) => {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29 + i);
    const key = [day.getFullYear(), String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0')].join('-');
    return { label: day.getDate() + '. ' + (day.getMonth() + 1) + '.', row: rows.get(key) || {} };
  });
}
VIEWS.spotreba = () => {
  const { usage, providers } = S.data;
  const days = capUsageDays();
  const series = providers.map(p => ({ l: swProvider(p.name), data: days.map(d => d.row[p.name]?.calls || 0) }));
  const time = days.map(d => ({ l: d.label, v: providers.reduce((n, p) => n + (d.row[p.name]?.ms || 0), 0) / 60000 }));
  const events = usage.rateLimitEvents.map(e => swListRow({ title: swProvider(e.provider), sub: fmt.dt(e.ts), icon: 'clock' })).join('');
  return { title: 'Spotreba', sub: 'Posledných 30 dní',
    html: note('', 'Presný zostatok limitu predplatného CLI nehlási. Ukazujeme volania, čas a udalosti limitu.')
    + '<div class="grid c2">' + kpi({ l: 'Celkový náklad Claude', v: fmt.usd(usage.totals.claude?.costUsd || 0), ic: 'euro', sub: 'Podľa účtovného denníka' })
    + card({ t: 'Udalosti limitu', p0: true, body: events || empty({ t: 'Bez udalostí limitu' }) }) + '</div>'
    + card({ t: 'Volania podľa poskytovateľa', body: chartLine({ labels: days.map(d => d.label), series, al: 'Volania za deň' }) })
    + card({ t: 'Čas agentov podľa dňa', sub: 'V minútach', body: chartBars({ data: time, sparse: true, dec: 1, unit: 'min', al: 'Čas agentov za deň' }) }) };
};
