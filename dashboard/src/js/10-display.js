var swStates = {
  new: ['Nová', 'mute'], 'needs-info': ['Čaká na doplnenie', 'info'], quoted: ['Ponuka', 'info'],
  approved: ['Schválená', 'line'], working: ['V práci', 'live'], review: ['Na kontrolu', 'warn'],
  delivered: ['Doručená', 'ok'], rejected: ['Zamietnutá', 'mute'], failed: ['Zlyhala', 'bad']
};
var swRoles = { triage: 'Posúdenie', plan: 'Plánovanie', execute: 'Spracovanie', verify: 'Overenie' };
var swKinds = { agent: 'Volanie agenta', quote: 'Ponuka', delivered: 'Doručenie', credit: 'Kredit', event: 'Udalosť' };
var swDays = ['po', 'ut', 'st', 'št', 'pi', 'so', 'ne'];
var swWeekKeys = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

function swStateBadge(state) {
  const [label, tone] = swStates[state] || ['Neznámy stav', 'mute'];
  return badge(label, tone);
}
function swWaits(task) {
  return ['quoted', 'review', 'failed'].includes(task.state) || task.flags.includes('needs-human');
}
function swInWork(task) { return ['approved', 'working'].includes(task.state); }
function swMoney(value) {
  if (value == null) return 'bez ceny';
  return new Intl.NumberFormat('sk-SK', { style: 'currency', currency: S.data.currency,
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 }).format(value);
}
function swTaskPrice(value) {
  return '<span class="queue-price ' + (value == null ? 'unpriced' : 'num') + '">' + esc(swMoney(value)) + '</span>';
}
function swProvider(name) { return ({ codex: 'Codex', claude: 'Claude' })[name] || name; }
function swDuration(ms) {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return fmt.n(seconds) + ' s';
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? fmt.n(minutes) + ' min' : fmt.n(Math.floor(minutes / 60)) + ' h ' + minutes % 60 + ' min';
}
function swRepoUrl() {
  return 'https://github.com/' + S.data.repo.split('/').map(encodeURIComponent).join('/');
}
function swGitUrl(value) {
  try {
    const url = new URL(value);
    return url.origin === 'https://github.com' && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}
function swDayTime(iso) {
  const date = new Date(iso);
  return swDays[(date.getDay() + 6) % 7] + ' ' + fmt.t(date);
}
function swAvailability(p) {
  if (!p.enabled) return ['Vypnuté', 'bad'];
  if (p.paused) return ['Pozastavené', 'warn'];
  if (!p.cli.ok) return ['Rozhranie nedostupné', 'bad'];
  if (Date.parse(p.exhaustedUntil) > Date.parse(S.data.generatedAt)) return ['Limit do ' + swDayTime(p.exhaustedUntil), 'warn'];
  if (p.reason === 'window-quota-reached') return ['Kvóta vyčerpaná', 'warn'];
  if (p.available) return [p.activeWindowEnd ? 'V okne do ' + swDayTime(p.activeWindowEnd) : 'Dostupné', 'ok'];
  if (p.nextWindowStart) return ['Mimo okna, ďalšie ' + swDayTime(p.nextWindowStart), 'warn'];
  return [p.reason === 'outside-window' ? 'Mimo okna' : 'Nedostupné', 'warn'];
}
/* limit predplatného Codexu, ako ho hlási samotný Codex */
function swCodexMeter() {
  const m = S.data.codexMeter;
  if (!m || m.usedPercent == null) return '';
  const name = m.windowMinutes === 10080 ? 'Týždenný limit' : m.windowMinutes === 300 ? 'Päťhodinový limit' : 'Limit predplatného';
  const tone = m.usedPercent >= 90 ? 'bad' : m.usedPercent >= 70 ? 'warn' : 'accent';
  return '<div class="sw-quota"><div class="row sb"><span>' + name + (m.resetsAt ? ' · obnova ' + swDayTime(m.resetsAt) : '')
    + '</span><b class="num">' + fmt.pct(m.usedPercent) + '</b></div>' + prog(m.usedPercent, tone) + '</div>';
}
function swQuota(p) {
  return (p.name === 'codex' ? swCodexMeter() : '') + '<div class="sw-quota"><div class="row sb"><span>Úlohy v okne</span><b class="num">'
    + fmt.n(p.windowTasks) + ' / ' + fmt.n(p.maxTasksPerWindow) + '</b></div>'
    + prog(p.maxTasksPerWindow ? 100 * p.windowTasks / p.maxTasksPerWindow : 0, p.available ? 'accent' : '') + '</div>';
}
function swListRow({ title, sub, href, end = '', lead = '', icon }) {
  const tag = href ? 'a' : 'div';
  return '<' + tag + ' class="li"' + (href ? ' href="' + esc(href) + '"' : '') + '>'
    + lead + (icon ? '<span class="li-i">' + ic(icon, 17) + '</span>' : '') + '<span class="li-t"><b>' + figureText(title)
    + '</b>' + (sub ? '<small>' + figureText(sub) + '</small>' : '') + '</span>' + end + '</' + tag + '>';
}
function swLedgerText(e) {
  if (e.kind === 'credit') return e.customer + ' · ' + swMoney(e.amount) + ' · zostatok ' + swMoney(e.balance);
  if (e.kind === 'agent') return swProvider(e.provider) + ' · ' + (swRoles[e.role] || 'Volanie')
    + (e.rateLimited ? ' · dosiahnutý limit' : e.ok === false ? ' · zlyhalo' : '') + ' · ' + swDuration(e.durationMs || 0);
  if (e.kind === 'quote' || e.kind === 'delivered') return swKinds[e.kind] + ' · ' + swMoney(e.price);
  return e.message || 'Udalosť';
}
function swCoverage() {
  const {coverageThisMonth, subscriptionsMonthly} = S.data.money;
  const percent = coverageThisMonth == null ? null : 100 * coverageThisMonth;
  return kpi({ l: 'Pokrytie predplatného', ic: 'euro', progress: percent,
    v: percent == null ? 'Nezadané' : fmt.pct(percent),
    sub: percent == null ? 'doplňte subscriptions v configu'
      : (S.data.mode === 'demo' ? 'Ukážkové predplatné' : 'Mesačné predplatné') + ' ' + swMoney(subscriptionsMonthly) });
}
function swMonthChart() {
  const series = S.data.money.byMonth;
  if (!series.length) return empty({ ic: 'chart', t: 'Zatiaľ bez zárobkov' });
  const months = series.map(row => {
    const [year, month] = row.month.split('-').map(Number);
    const label = new Date(year, month - 1, 1).toLocaleDateString('sk-SK', { month: 'short', year: 'numeric' });
    return { l: label, bars: [
      { l: label + ' · doručené', v: row.delivered, c: 'var(--accent-edge)' },
      { l: label + ' · ponuky', v: row.quoted, c: CH[1] }
    ] };
  });
  return chartBars({ data: months, h: 198, unit: S.data.currency, al: 'Doručené zákazky a ponuky podľa mesiaca' })
    + '<div class="sw-legend"><span><i class="dot sw-main"></i>Doručené</span><span><i class="dot"></i>Ponuky</span></div>';
}
function swPause(p) {
  return toggle({ l: 'Pozastaviť', a: 'sw-action', on: p.paused, d: { command: p.paused ? 'resume' : 'pause', provider: p.name } });
}
NAVB.ulohy = () => S.data.tasks.filter(swWaits).length;
