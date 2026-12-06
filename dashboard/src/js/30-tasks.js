var taskFilters = [['all', 'Všetky'], ['owner', 'Čaká na mňa'], ['work', 'V práci'], ['done', 'Hotové'], ['rejected', 'Zamietnuté']];

function taskTable(rows) {
  return table({ rows, rowA: 'task-open', rowD: t => ({ issue: t.number }),
    empty: { ic: 'search', t: 'Žiadne zodpovedajúce úlohy' },
    cols: [
      { l: 'Cena', f: t => swTaskPrice(t.price) },
      { l: 'Názov', f: t => '<a class="sw-task" href="#uloha/' + esc(t.number) + '">' + figureText(t.title)
        + '</a><small class="task-id num">#' + esc(t.number) + '</small>' },
      { l: 'Stav', f: t => swStateBadge(t.state) }, { l: 'Zákazník', f: t => figureText(t.customer || 'Neuvedený') },
      { l: 'Veľkosť', f: t => esc(t.size || 'Neurčená') }, { l: 'Aktualizované', cls: 'nowrap num', f: t => fmt.dt(t.updatedAt) }
    ] });
}
function taskRows() {
  const filter = ui('taskFilter', 'all'), search = ui('taskSearch', '').trim().toLocaleLowerCase('sk');
  return S.data.tasks.filter(t => {
    const state = filter === 'all' || (filter === 'owner' && swWaits(t)) || (filter === 'work' && swInWork(t))
      || (filter === 'done' && t.state === 'delivered') || (filter === 'rejected' && t.state === 'rejected');
    return state && ('#' + t.number + ' ' + t.title + ' ' + (t.customer || '')).toLocaleLowerCase('sk').includes(search);
  });
}
VIEWS.ulohy = () => ({ title: 'Úlohy',
  html: card({ p0: true, body: '<div class="tbar">' + chips({ a: 'task-filter', opts: taskFilters, v: ui('taskFilter', 'all') })
    + field({ type: 'search', id: 'taskSearch', i: 'task-search', sm: true, nohint: true, cls: 'srch',
      al: 'Hľadať úlohu', ph: 'Hľadať číslo, názov, zákazníka', v: ui('taskSearch', '') })
    + '</div><div id="taskRows">' + taskTable(taskRows()) + '</div>' }) });
ACT['task-open'] = el => { did('Úloha otvorená.'); location.hash = 'uloha/' + el.dataset.issue; };
ACT['task-filter'] = el => {
  if (el.getAttribute('aria-pressed') === 'true') toast('Tento filter je zapnutý.');
  uiSet('taskFilter', pick(el)); patch('#taskRows', taskTable(taskRows())); did('Filter úloh zmenený.');
};
INP['task-search'] = el => { uiSet('taskSearch', el.value); patch('#taskRows', taskTable(taskRows())); };
