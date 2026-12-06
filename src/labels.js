export const STATES = ['op:new', 'op:needs-info', 'op:quoted', 'op:approved', 'op:working',
  'op:review', 'op:delivered', 'op:rejected', 'op:failed'];

export const LABEL_DEFS = [
  ['op:new', 'C5DEF5', 'Nová zákazka na posúdenie'],
  ['op:needs-info', 'FBCA04', 'Čaká na doplnenie zadania'],
  ['op:quoted', 'BFDADC', 'Cena pripravená na schválenie'],
  ['op:approved', '0E8A16', 'Schválené na spracovanie'],
  ['op:working', '1D76DB', 'Práca prebieha'],
  ['op:review', '5319E7', 'Výsledok čaká na kontrolu'],
  ['op:delivered', '006B75', 'Výsledok bol doručený'],
  ['op:rejected', 'B60205', 'Zamietnuté zadanie'],
  ['op:failed', 'D93F0B', 'Spracovanie zlyhalo'],
  ['op:rush', 'FF9F1C', 'Prednostné spracovanie s príplatkom'],
  ['op:needs-human', 'F9D0C4', 'Overenie vyžaduje kontrolu majiteľa'],
  ['op:deliver', '0075CA', 'Majiteľ schválil doručenie'],
].map(([name, color, description]) => ({ name, color, description }));

const canonicalLabel = label => label.replace(/^sw:/, 'op:');
export const hasLabel = (labels, label) => labels.some(raw => canonicalLabel(raw) === label);
export const stateOf = issue => STATES.findLast(label => hasLabel(issue.labels, label)) ?? null;

/** GitHub filters by the literal label. Mixed-prefix issues can appear in both results. */
export async function listStateIssues(gh, label, state = 'open') {
  const current = await gh.listIssues({label, state});
  const legacy = await gh.listIssues({label:label.replace(/^op:/, 'sw:'), state});
  return [...new Map([...current, ...legacy].map(issue => [issue.number, issue])).values()];
}

/** Keep the issue snapshot consistent for subsequent transitions in this pass. */
export async function transition(gh, issue, to, flags = [], dropFlags = []) {
  if (!STATES.includes(to)) throw new Error('Unknown state ' + to);
  const add = new Set([to, ...flags.map(canonicalLabel)]);
  const remove = [];
  for (const label of issue.labels) {
    const name = canonicalLabel(label);
    // Only migrate labels defined by the runner. Custom labels can contain buyer text.
    if (name !== label && LABEL_DEFS.some(def=>def.name===name)) {
      remove.push(label);
      if (!STATES.includes(name) && !dropFlags.includes(name)) add.add(name);
    } else if ((STATES.includes(name) && name !== to) || dropFlags.includes(name)) {
      remove.push(label);
    }
  }
  await gh.setLabels(issue.number, { add: [...add], remove });
  issue.labels = [...new Set([...issue.labels.filter(l => !remove.includes(l)), ...add])];
}
