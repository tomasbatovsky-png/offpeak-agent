var detailTypes = { code: 'Kód', document: 'Dokument', research: 'Prieskum', data: 'Dáta', other: 'Iné' };
function detailSteps(t) {
  const pipeline = ['new', 'quoted', 'approved', 'working', 'review', 'delivered'];
  if (t.state === 'needs-info') pipeline.splice(1, 0, 'needs-info');
  if (t.state === 'rejected') pipeline.splice(t.price == null ? 1 : 2, pipeline.length, 'rejected');
  if (t.state === 'failed') pipeline.splice(t.rounds ? 4 : t.price == null ? 1 : 3, pipeline.length, 'failed');
  return '<div class="scroll-x sw-steps">' + steps(pipeline.map(k => swStates[k][0]), pipeline.indexOf(t.state)) + '</div>';
}
var detailIdle = { new: 'Čaká na ocenenie.', approved: 'Prevezme ju najbližšie kolo.', working: 'Agent na nej pracuje.',
  delivered: 'Úloha je doručená.', rejected: 'Úloha je zamietnutá.', review: 'Doručí sa v najbližšom kole.' };
function detailActions(t) {
  // Only the actions possible right now: a greyed-out button gives no feedback on a phone tap.
  const actions = [
    ['Schváliť', 'approve', t.state === 'quoted', 'pri'],
    ['Doručiť', 'deliver', t.state === 'review' && !t.flags.includes('deliver'), 'pri'],
    ['Skúsiť znova', 'retry', t.state === 'failed', 'pri'],
    ['Zamietnuť', 'reject', ['new', 'needs-info', 'quoted'].includes(t.state), 'sec']
  ].filter(a => a[2]);
  const url = swGitUrl(t.url);
  return (actions.length ? '' : '<span class="act-idle">' + esc(detailIdle[t.state] || '') + '</span>')
    + actions.map(([label, command, , v]) => btn(label, 'sw-action',
      { sz: 'sm', v, ic: { approve: 'check', deliver: 'send', reject: 'close', retry: 'refresh' }[command], d: { command, issue: t.number } })).join('')
    + (url ? btn('GitHub', '', { href: url, ic: 'ne', sz: 'sm', v: 'ghost', tip: 'Otvoriť na GitHube' }) : '');
}
function detailVerify(v) {
  if (!v) return empty({ ic: 'shield', t: 'Overenie zatiaľ neprebehlo' });
  const result = v.verdict === 'pass' ? badge('Splnené', 'ok') : badge('Nesplnené', 'bad');
  const confidence = v.confidence * 100;
  const rows = table({ rows: v.criteria, cols: [
    { l: 'Kritérium', cls: 'num', k: 'id' }, { l: 'Výsledok', f: c => c.met ? badge('✓ Áno', 'ok') : badge('✗ Nie', 'bad') },
    { l: 'Dôkaz', k: 'evidence' }], empty: { t: 'Bez posúdených kritérií' } });
  const flags = v.hallucinationFlags.map(f => note(f.severity === 'high' ? 'bad' : 'warn',
    '<b>' + (f.severity === 'high' ? 'Vysoké riziko' : 'Nízke riziko') + ':</b> ' + esc(f.description))).join('');
  return '<div class="stack s12"><div class="row sb"><span>Výsledok overenia</span>' + result
    + '</div><div class="row sb"><span>Istota overenia</span><b class="num">' + fmt.pct(confidence) + '</b></div>'
    + prog(confidence) + rows + flags + '</div>';
}
/* tokeny celej úlohy; vstup obsahuje aj časť z vyrovnávacej pamäte */
function detailTokens(k) {
  if (!k || k.input == null) return 'Nemerané';
  const total = k.input + k.output;
  return fmt.n(total) + (k.input ? ' · ' + fmt.pct(100 * k.cachedInput / k.input) + ' z pamäte' : '');
}
VIEWS.uloha = n => {
  const t = S.data.tasks.find(task => String(task.number) === n);
  if (!t) return null;
  const url = swGitUrl(t.prUrl);
  const summary = '<p>' + figureText(t.summary || 'Súhrn zatiaľ nie je k dispozícii.') + '</p>'
    + '<hr class="sep">' + kv([['Typ', detailTypes[t.type] || 'Neurčený'], ['Veľkosť', t.size || 'Neurčená'],
      ['Cena', swTaskPrice(t.price), true], ['Kolá', t.rounds], ['Volania agentov', t.agentCalls], ['Čas agentov', swDuration(t.agentMs)],
      ['Náklad Claude', fmt.usd(t.costUsd)], ['Tokeny', detailTokens(t.tokens)],
      ['Hodnota v API', t.apiEquivalentUsd == null ? 'Nemerané' : fmt.usd(t.apiEquivalentUsd, 4)]]);
  const criteria = t.acceptanceCriteria.length ? '<ol class="sw-criteria">' + t.acceptanceCriteria.map(c => '<li>' + figureText(c) + '</li>').join('')
    + '</ol>' : empty({ ic: 'list', t: 'Kritériá zatiaľ nie sú určené' });
  return { title: t.title, sub: '#' + t.number + ' · ' + (t.customer || 'Zákazník neuvedený'), tag: swStateBadge(t.state),
    back: '#ulohy', act: detailActions(t), html: card({ body: detailSteps(t) })
    + '<div class="grid c2 start">' + card({ t: 'Súhrn úlohy', ic: 'file', body: summary,
      foot: url ? btn('Otvoriť návrh zmien', '', { href: url, sz: 'sm', ic: 'ne' }) : '' })
    + '<div class="stack">' + card({ t: 'Akceptačné kritériá', ic: 'list', body: criteria })
    + card({ t: 'Overenie', ic: 'shield', body: detailVerify(t.verify) }) + '</div></div>' };
};
