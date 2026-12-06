/* ===================== SÚČIASTKY: funkcie, ktoré vrátia HTML ===================== */
var OKM = '<span class="okm">' + ic('check', 16, 2.6) + '</span>';
var CH = ['var(--ink)', 'var(--chart-secondary)', 'var(--ink-2)', 'var(--rule-2)'];

/* btn('Uložiť', 'akcia', { v:'pri'|'sec'|'ghost'|'soft'|'danger'|'dghost', sz:'sm'|'lg', ic:'check', states:['Ukladám','Uložené'],
   d:{id:1}, dis:true, tip:'nápoveda', href:'#kam', block:true, cls:'', id:'' })
   states vyhradí šírku pre všetky texty, takže tlačidlo pri zmene textu nezmení rozmer ani miesto. */
function btn(label, a, o) {
  o = o || {};
  var st = o.states ? [label].concat(o.states) : null, icon = o.ic || (st ? 'check' : ''), isz = o.sz === 'sm' ? 15 : 16;
  var ih = icon ? '<span class="bi"><span class="bi0">' + ic(icon, isz, 2) + '</span><span class="spin"></span>' + OKM + '</span>' : '';
  var lh = st ? '<span class="bl">' + st.map(function (s, i) { return '<span class="bl-c' + (i ? '' : ' on') + '">' + esc(s) + '</span>'; }).join('') + '</span>' : (label ? '<span class="bt">' + esc(label) + '</span>' : '');
  var cls = 'btn ' + (o.v || 'sec') + (o.sz ? ' ' + o.sz : '') + (label ? '' : ' ico') + (o.block ? ' block' : '') + (o.cls ? ' ' + o.cls : '');
  var at = (a ? ' data-a="' + a + '"' : '') + dattr(o.d) + (o.id ? ' id="' + o.id + '"' : '') + (o.tip ? ' data-tip="' + esc(o.tip) + '"' : '') + (!label ? ' aria-label="' + esc(o.tip || o.al || a) + '"' : '');
  if (o.href) return '<a class="' + cls + '" href="' + esc(o.href) + '"' + at + '>' + ih + lh + '</a>';
  return '<button type="button" class="' + cls + '"' + at + (o.dis ? ' disabled' : '') + '>' + (o.icr ? lh + ih : ih + lh) + '</button>';
}
// Keep numbers in mixed UI copy in the same face as table figures.
function figureText(value) {
  return String(value ?? '').split(/(\d+(?:[.,:]\d+|[\u00a0\u202f]\d+)*)/).map((part, i) =>
    i % 2 ? '<span class="num">' + part + '</span>' : esc(part)).join('');
}
function badge(text, tone, plain) { return '<span class="bdg' + (tone ? ' ' + tone : '') + (plain ? ' plain' : '') + '"><span>' + figureText(text) + '</span></span>'; }
function stavBadge(stav) { return swStateBadge(stav); }
function apiPill(sig) { var m = String(sig).split(' '); return '<span class="api"><i class="' + esc(m[0]) + '">' + esc(m[0]) + '</i>' + esc(m.slice(1).join(' ')) + '</span>'; }
function avatar(name, cls) { var p = String(name || '?').trim().split(/\s+/); return '<span class="av' + (cls ? ' ' + cls : '') + '" aria-hidden="true">' + esc((p[0][0] + (p[1] ? p[1][0] : '')).toUpperCase()) + '</span>'; }

/* card({ t:'Nadpis', sub:'', ic:'bot', act:'<html vpravo v hlavičke>', body:'<html>', foot:'<html pätičky>', p0:true, cls:'', id:'' }) */
function card(o) {
  return '<section class="card' + (o.cls ? ' ' + o.cls : '') + '"' + (o.id ? ' id="' + o.id + '"' : '') + '>' +
    (o.t ? '<header class="card-h"><div class="ch-t"><h2>' + esc(o.t) + '</h2>' + (o.sub ? '<p>' + figureText(o.sub) + '</p>' : '') + '</div>' + (o.act || '') + '</header>' : '') +
    '<div class="card-b' + (o.p0 ? ' p0' : '') + '"' + (o.bid ? ' id="' + o.bid + '"' : '') + '>' + (o.body || '') + '</div>' +
    (o.foot ? '<footer class="card-f">' + o.foot + '</footer>' : '') + '</section>';
}
/* kpi({ l:'Dopyty', v:'128', d:'+12 %', dir:'up'|'down', ic:'inbox', spark:[1,3,2], sub:'' }) */
function kpi(o) {
  return '<div class="kpi"><div class="kpi-l">' + esc(o.l) + '</div><div class="kpi-v"' + (o.count != null ? ' data-count="' + o.count + '"' : '') + '>' + esc(o.v) + '</div>' +
    '<div class="kpi-d' + (o.dir ? ' ' + o.dir : '') + '">' + (o.dir === 'up' ? ic('up', 13, 2.4) : o.dir === 'down' ? ic('down', 13, 2.4) : '') + figureText(o.d || o.sub || '') + '</div>' +
    (o.progress != null ? prog(o.progress, 'accent') : '') + (o.spark ? '<div class="kpi-s">' + spark(o.spark) + '</div>' : '') + '</div>';
}
/* table({ cols:[{ l:'Názov', k:'t', al:'r'|'c', w:'30%', f:function(row,i){return html} }], rows:[], rowA:'akcia', rowD:function(row){return {id:row.id}}, empty:{...} }) */
function table(o) {
  var rows = o.rows || [];
  if (!rows.length) return empty(o.empty || { ic: 'inbox', t: 'Zatiaľ tu nič nie je' });
  return '<div class="tbl"><table><thead><tr>' + o.cols.map(function (c) { return '<th class="' + (c.al || '') + '"' + (c.w ? ' style="width:' + c.w + '"' : '') + '>' + esc(c.l || '') + '</th>'; }).join('') + '</tr></thead><tbody>' +
    rows.map(function (r, i) {
      return '<tr' + (o.rowA ? ' class="clk" tabindex="0" data-a="' + o.rowA + '"' + dattr(o.rowD ? o.rowD(r) : { id: r.id }) : '') + (o.rowId ? ' id="' + o.rowId(r) + '"' : '') + '>' +
        o.cols.map(function (c) { return '<td class="' + (c.al || '') + (c.cls ? ' ' + c.cls : '') + '">' + (c.f ? c.f(r, i) : figureText(r[c.k])) + '</td>'; }).join('') + '</tr>';
    }).join('') + '</tbody></table></div>';
}
function empty(o) { return '<div class="empty">' + '<span class="empty-i">' + ic(o.ic || 'inbox', 24) + '</span><b>' + esc(o.t) + '</b>' + (o.sub ? '<span>' + esc(o.sub) + '</span>' : '') + (o.act ? '<div class="mt12">' + o.act + '</div>' : '') + '</div>'; }
function note(tone, html, icon) { return '<div class="note' + (tone ? ' ' + tone : '') + '">' + ic(icon || (tone === 'ok' ? 'check' : tone === 'warn' || tone === 'bad' ? 'alert' : 'info'), 17) + '<div>' + html + '</div></div>'; }
function kv(list) { return '<dl class="kv">' + list.map(function (x) { return '<dt>' + figureText(x[0]) + '</dt><dd>' + (x[2] ? x[1] : figureText(x[1])) + '</dd>'; }).join('') + '</dl>'; }
function prog(v, tone) { return '<div class="prog' + (tone ? ' ' + tone : '') + '" style="--v:' + Math.max(0, Math.min(100, v)) + '"><i></i></div>'; }
function steps(list, cur) {
  return '<div class="steps">' + list.map(function (s, i) { return (i ? '<span class="step-l' + (i <= cur ? ' dn' : '') + '"></span>' : '') + '<span class="step' + (i < cur ? ' dn' : i === cur ? ' on' : '') + '"><i>' + (i < cur ? ic('check', 13, 3) : i + 1) + '</i>' + esc(s) + '</span>'; }).join('') + '</div>';
}

/* field({ l:'Názov', v:hodnota, i:'handler písania', c:'handler zmeny', d:{}, type:'text'|'textarea'|'number'|'email'|'password'|'url'|'date'|'time',
   ph:'', hint:'', err:'', max:60 (počítadlo znakov), rows:3, pre:'€', suf:'ks', mono:true, dis:true, ro:true, id:'', opt:true (nepovinné),
   al:'názov poľa bez nadpisu', sm:true, nohint:true (bez riadku pod poľom), cls:'', min:1, step:1 })
   Riadok pod poľom má stálu výšku. Správu doň zapíše fieldMsg(id, text, 'err'|'ok'|''). */
function field(o) {
  var id = o.id || uid('f'), v = o.v == null ? '' : o.v, t = o.type || 'text';
  var at = ' id="' + id + '" class="inp' + (o.mono ? ' mono' : '') + (o.err ? ' err' : '') + (o.sm ? ' sm' : '') + '"' + (o.i ? ' data-i="' + o.i + '"' : '') + (o.c ? ' data-c="' + o.c + '"' : '') + dattr(o.d) +
    (o.ph ? ' placeholder="' + esc(o.ph) + '"' : '') + (o.dis ? ' disabled' : '') + (o.ro ? ' readonly' : '') + (o.max ? ' data-max="' + o.max + '"' : '') + (o.al ? ' aria-label="' + esc(o.al) + '"' : '');
  var ctl = t === 'textarea' ? '<textarea' + at + ' rows="' + (o.rows || 3) + '">' + esc(v) + '</textarea>'
    : '<input type="' + t + '"' + at + ' value="' + esc(v) + '"' + (o.min != null ? ' min="' + o.min + '"' : '') + (o.step ? ' step="' + o.step + '"' : '') + ' autocomplete="off" spellcheck="false">';
  if (o.pre || o.suf) ctl = '<div class="inpw' + (o.pre ? ' has-pre' : '') + (o.suf ? ' has-suf' : '') + '">' + (o.pre ? '<span class="pre">' + o.pre + '</span>' : '') + ctl + (o.suf ? '<span class="suf">' + o.suf + '</span>' : '') + '</div>';
  var cnt = o.max ? '<span class="fld-c' + (String(v).length > o.max ? ' over' : '') + '" data-cnt="' + id + '">' + String(v).length + ' / ' + o.max + '</span>' : (o.opt ? '<span class="opt">nepovinné</span>' : '');
  return '<div class="fld' + (o.cls ? ' ' + o.cls : '') + '">' + (o.l ? '<label class="fld-l" for="' + id + '"><span>' + esc(o.l) + '</span>' + cnt + '</label>' : '') + ctl +
    (o.nohint ? '' : '<div class="fld-h' + (o.err ? ' err' : '') + '" data-hint="' + id + '">' + (o.err ? esc(o.err) : (o.hint || '')) + '</div>') + '</div>';
}
/* select({ l:'Rola', v:'admin', c:'handler zmeny', opts:[['admin','Správca'],['editor','Redaktor']], hint:'', d:{}, id:'' }) */
function select(o) {
  var id = o.id || uid('s');
  return '<div class="fld' + (o.cls ? ' ' + o.cls : '') + '">' + (o.l ? '<label class="fld-l" for="' + id + '"><span>' + esc(o.l) + '</span></label>' : '') +
    '<select id="' + id + '" class="inp' + (o.sm ? ' sm' : '') + '"' + (o.c ? ' data-c="' + o.c + '"' : '') + dattr(o.d) + (o.dis ? ' disabled' : '') + '>' +
    o.opts.map(function (x) { var val = Array.isArray(x) ? x[0] : x, lab = Array.isArray(x) ? x[1] : x; return '<option value="' + esc(val) + '"' + (String(val) === String(o.v) ? ' selected' : '') + '>' + esc(lab) + '</option>'; }).join('') + '</select>' +
    (o.nohint ? '' : '<div class="fld-h" data-hint="' + id + '">' + (o.hint || '') + '</div>') + '</div>';
}
function fieldMsg(id, text, tone) { var h = $('[data-hint="' + id + '"]'), f = document.getElementById(id); if (h) { h.textContent = text || ''; h.className = 'fld-h' + (tone ? ' ' + tone : ''); } if (f) f.classList.toggle('err', tone === 'err'); }
/* toggle({ l:'Iko je zapnuté', sub:'popis', on:true, a:'akcia', d:{}, dis:true, rev:true })   v handleri: var on = flip(el); */
function toggle(o) {
  return '<button type="button" class="tg' + (o.rev ? ' rev' : '') + '" role="switch" aria-checked="' + (!!o.on) + '" data-a="' + o.a + '"' + dattr(o.d) + (o.dis ? ' disabled' : '') + (o.tip ? ' data-tip="' + esc(o.tip) + '"' : '') + (o.l ? '' : ' aria-label="' + esc(o.al || o.a) + '"') + '>' +
    '<span class="tg-sw"></span>' + (o.l ? '<span class="tg-t"><b>' + esc(o.l) + '</b>' + (o.sub ? '<small>' + esc(o.sub) + '</small>' : '') + '</span>' : '') + '</button>';
}
/* prepne prepínač na mieste (bez prekreslenia) a vráti nový stav */
function flip(el) { var on = el.getAttribute('aria-checked') !== 'true'; el.setAttribute('aria-checked', String(on)); return on; }
/* seg({ a:'akcia', v:'aktuálna', opts:[['v','Text','ikona']], d:{}, sm:true, id:'kľúč ukazovateľa' })   v handleri: var v = pick(el); */
function seg(o) {
  return '<div class="seg' + (o.sm ? ' sm' : '') + '" role="tablist" data-slide="' + esc(o.id || o.a) + '"><span class="seg-th"></span>' + o.opts.map(function (x) {
    var on = String(x[0]) === String(o.v); return '<button type="button" role="tab" aria-selected="' + on + '" class="seg-b' + (on ? ' on' : '') + '" data-a="' + o.a + '" data-v="' + esc(x[0]) + '"' + dattr(o.d) + '>' + (x[2] ? ic(x[2], 14) : '') + esc(x[1]) + '</button>';
  }).join('') + '</div>';
}
/* tabs({ a:'akcia', v:'aktuálna', opts:[['v','Text', pocet]], id:'' })   karty vo vnútri stránky; v handleri: var v = pick(el); patch('#telo', ...) */
function tabs(o) {
  return '<div class="tabs" role="tablist" data-slide="' + esc(o.id || o.a) + '"><span class="tabs-ind"></span>' + o.opts.map(function (x) {
    var on = String(x[0]) === String(o.v); return '<button type="button" role="tab" aria-selected="' + on + '" class="tab' + (on ? ' on' : '') + '" data-a="' + o.a + '" data-v="' + esc(x[0]) + '"' + dattr(o.d) + '>' + esc(x[1]) + (x[2] != null ? '<span class="tc">' + x[2] + '</span>' : '') + '</button>';
  }).join('') + '</div>';
}
/* chips({ a:'akcia', v:'aktuálna', opts:[['v','Text', pocet]] })   filter; v handleri: var v = pick(el); */
function chips(o) {
  return '<div class="row g6 wrap">' + o.opts.map(function (x) { var on = String(x[0]) === String(o.v); return '<button type="button" class="chip' + (on ? ' on' : '') + '" aria-pressed="' + on + '" data-a="' + o.a + '" data-v="' + esc(x[0]) + '"' + dattr(o.d) + '>' + esc(x[1]) + (x[2] != null ? '<span class="tc">' + x[2] + '</span>' : '') + '</button>'; }).join('') + '</div>';
}
/* označí kliknutú voľbu v seg, tabs alebo chips priamo na mieste, posunie ukazovateľ a vráti hodnotu */
function pick(el) {
  $$('[data-a="' + el.dataset.a + '"]', el.parentNode).forEach(function (b) { var on = b === el; b.classList.toggle('on', on); if (b.hasAttribute('aria-selected')) b.setAttribute('aria-selected', String(on)); if (b.hasAttribute('aria-pressed')) b.setAttribute('aria-pressed', String(on)); });
  slide(el.parentNode.parentNode || document);
  return el.dataset.v;
}
/* kĺzavý ukazovateľ: pamätá si poslednú polohu podľa kľúča data-slide, takže kĺže aj po prekreslení */
var SLIDE = {};
function slide(root) {
  $$('[data-slide]', root || document).forEach(function (box) {
    var on = box.querySelector(':scope > .on'), ind = box.querySelector(':scope > .seg-th, :scope > .tabs-ind, :scope > .ttabs-ind, :scope > .rail-ind'); if (!ind) return;
    var k = box.dataset.slide, vert = ind.classList.contains('rail-ind'), now = on ? (vert ? { y: on.offsetTop } : { x: on.offsetLeft, w: on.offsetWidth }) : null, old = SLIDE[k];
    var put = function (p) { if (vert) ind.style.setProperty('--y', p.y + 'px'); else { ind.style.setProperty('--x', p.x + 'px'); ind.style.setProperty('--w', p.w + 'px'); } };
    ind.style.opacity = now ? '' : '0';
    if (!now) return;
    if (!ind.dataset.set) { ind.style.transition = 'none'; put(old || now); void ind.offsetWidth; ind.style.transition = ''; ind.dataset.set = '1'; }
    put(now); SLIDE[k] = now;
  });
}

/* ---- grafy: čisté SVG, farby z loga, pri príchode na stránku sa dokreslia ---- */
function spark(v) {
  var w = 96, h = 34, mx = Math.max.apply(null, v), mn = Math.min.apply(null, v), r = (mx - mn) || 1;
  var pts = v.map(function (y, i) { return [(i / Math.max(1, v.length - 1)) * w, h - 3 - ((y - mn) / r) * (h - 8)]; });
  var d = pts.map(function (p, i) { return (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1); }).join(' ');
  return '<svg viewBox="0 0 ' + w + ' ' + h + '" width="' + w + '" height="' + h + '" fill="none" aria-hidden="true"><path d="' + d + ' L' + w + ' ' + h + ' L0 ' + h + ' Z" fill="currentColor" opacity=".12" class="ch-area"/><path d="' + d + '" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="ch-line" style="--len:260"/></svg>';
}
function niceMax(m) { if (m <= 0) return 1; var p = Math.pow(10, Math.floor(Math.log10(m))), f = m / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; }
/* chartLine({ labels:['1. 11.',...], series:[{ l:'Návštevy', data:[..], c:'var(--ink)' }], h:220, unit:'' }) */
function chartLine(o) {
  var W = 720, H = o.h || 220, pl = 46, pr = 10, pt = 12, pb = 28, n = o.labels.length, iw = W - pl - pr, ih = H - pt - pb;
  const mx = niceMax(Math.max(1, ...o.series.map(s => Math.max(...s.data))));
  const tickStep = Math.max(1, niceMax(mx / 5));
  var X = function (i) { return pl + (n > 1 ? i / (n - 1) : 0) * iw; }, Y = function (v) { return pt + ih - (v / mx) * ih; }, g = '';
  for (let value = 0; value <= mx; value += tickStep) {
    const y = Y(value);
    g += '<line x1="' + pl + '" x2="' + (W - pr) + '" y1="' + y + '" y2="' + y + '" stroke="var(--line)" stroke-dasharray="' + (value ? '3 4' : '0') + '"/>'
      + '<text x="' + (pl - 8) + '" y="' + (y + 4) + '" text-anchor="end" font-size="11" fill="var(--mute)">' + fmt.n(value) + '</text>';
  }
  var every = Math.ceil(n / 8); o.labels.forEach(function (l, i) { if (i % every === 0 || i === n - 1) g += '<text x="' + X(i) + '" y="' + (H - 8) + '" text-anchor="' + (i === n - 1 ? 'end' : i ? 'middle' : 'start') + '" font-size="11" fill="var(--mute)">' + esc(l) + '</text>'; });
  var body = o.series.map(function (s, si) {
    var c = s.c || CH[si % CH.length], len = 0, d = s.data.map(function (v, i) { if (i) len += Math.hypot(X(i) - X(i - 1), Y(v) - Y(s.data[i - 1])); return (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(v).toFixed(1); }).join(' ');
    return (si === 0 ? '<path class="ch-area" d="' + d + ' L' + X(n - 1) + ' ' + (pt + ih) + ' L' + pl + ' ' + (pt + ih) + ' Z" fill="' + c + '" opacity=".09"/>' : '') +
      '<path class="ch-line" style="--len:' + Math.ceil(len) + '" d="' + d + '" fill="none" stroke="' + c + '" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>' +
      s.data.map(function (v, i) { return '<circle cx="' + X(i).toFixed(1) + '" cy="' + Y(v).toFixed(1) + '" r="9" fill="transparent"><title>' + esc(o.labels[i] + ': ' + fmt.n(v) + (o.unit ? ' ' + o.unit : '') + ' (' + s.l + ')') + '</title></circle>'; }).join('');
  }).join('');
  var lg = o.series.length > 1 ? '<div class="row g16 wrap mt8">' + o.series.map(function (s, si) { return '<span class="row g6 t-sm t-mute"><i class="dot" style="background:' + (s.c || CH[si % CH.length]) + '"></i>' + esc(s.l) + '</span>'; }).join('') + '</div>' : '';
  return '<div class="chart"><svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(o.al || 'Graf') + '" font-family="inherit">' + g + body + '</svg>' + lg + '</div>';
}
/* A category holds a single { l, v, c } or a group { l, bars: [{ l, v, c }, ...] }. */
function chartBars(o) {
  const W = 720, H = o.h || 200, pl = 10, pt = 22, pb = 26;
  const n = o.data.length, slot = (W - 2 * pl) / Math.max(1, n), ih = H - pt - pb;
  const groups = o.data.map(d => d.bars || [d]);
  const mx = niceMax(Math.max(0, ...groups.flatMap(bars => bars.map(d => d.v))));
  const body = groups.map((bars, i) => {
    const center = pl + (i + .5) * slot;
    const width = Math.min(46, slot * .62 / bars.length), gap = Math.min(6, width * .15);
    const rects = bars.map((d, j) => {
      const x = center + (j - (bars.length - 1) / 2) * (width + gap);
      const height = Math.max(0, d.v / mx * ih), y = pt + ih - height;
      const value = fmt.n(d.v, o.dec);
      return '<rect class="ch-bar" style="animation-delay:' + Math.min(150, i * 15) + 'ms" x="' + (x - width / 2).toFixed(1)
        + '" y="' + y.toFixed(1) + '" width="' + width.toFixed(1) + '" height="' + height.toFixed(1) + '" fill="' + (d.c || CH[0])
        + '"><title>' + esc(d.l + ': ' + value + (o.unit ? ' ' + o.unit : '')) + '</title></rect>'
        + (o.sparse && n > 12 ? '' : '<text x="' + x + '" y="' + (y - 6) + '" text-anchor="middle" font-size="11" font-weight="700" fill="var(--ink-2)">' + value + '</text>');
    }).join('');
    const showLabel = !o.sparse || i % Math.ceil(n / 8) === 0 || i === n - 1;
    const label = o.data[i].axis ?? o.data[i].l;
    return '<g>' + rects + (showLabel ? '<text x="' + center + '" y="' + (H - 8) + '" text-anchor="middle" font-size="11" fill="var(--mute)">' + esc(label) + '</text>' : '') + '</g>';
  }).join('');
  return '<div class="chart"><svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(o.al || 'Graf')
    + '" font-family="inherit"><line x1="' + pl + '" x2="' + (W - pl) + '" y1="' + (pt + ih) + '" y2="' + (pt + ih) + '" stroke="var(--line)"/>'
    + body + '</svg></div>';
}
/* donut([{ l:'Organické', v:52, c:'' }], { size:140, mid:'spolu', midV:'1 204' })   vráti koláč s legendou */
/* percentá legendy zaokrúhlené tak, aby spolu dali 100: chýbajúci bod dostane časť s najväčším zvyškom */
function donutPct(parts, tot) {
  var raw = parts.map(function (p) { return p.v / tot * 100; }), out = raw.map(Math.floor);
  var left = Math.round(raw.reduce(function (a, b) { return a + b; }, 0)) - out.reduce(function (a, b) { return a + b; }, 0);
  raw.map(function (v, i) { return [v - out[i], i]; }).sort(function (a, b) { return b[0] - a[0]; }).slice(0, Math.max(0, left)).forEach(function (x) { out[x[1]] += 1; });
  return out;
}
function donut(parts, o) {
  o = o || {}; var sz = o.size || 140, r = sz / 2 - 11, C = 2 * Math.PI * r, tot = parts.reduce(function (a, p) { return a + p.v; }, 0) || 1, off = 0, pc = donutPct(parts, tot);
  var arcs = parts.map(function (p, i) { var len = p.v / tot * C, s = '<circle cx="' + sz / 2 + '" cy="' + sz / 2 + '" r="' + r + '" fill="none" stroke="' + (p.c || CH[i % CH.length]) + '" stroke-width="16" stroke-dasharray="' + Math.max(0, len - 2).toFixed(2) + ' ' + (C - len + 2).toFixed(2) + '" stroke-dashoffset="' + (-off).toFixed(2) + '"><title>' + esc(p.l + ': ' + fmt.n(p.v)) + '</title></circle>'; off += len; return s; }).join('');
  return '<div class="row g20"><svg class="none" width="' + sz + '" height="' + sz + '" viewBox="0 0 ' + sz + ' ' + sz + '" role="img" aria-label="' + esc(o.al || 'Podiely') + '"><g transform="rotate(-90 ' + sz / 2 + ' ' + sz / 2 + ')">' + arcs + '</g>' +
    (o.midV ? '<text x="50%" y="48%" text-anchor="middle" font-size="20" font-weight="800" fill="var(--ink)" font-family="inherit">' + esc(o.midV) + '</text><text x="50%" y="62%" text-anchor="middle" font-size="11" fill="var(--mute)" font-family="inherit">' + esc(o.mid || '') + '</text>' : '') + '</svg>' +
    '<div class="col g6 grow">' + parts.map(function (p, i) { return '<div class="row g8 t-sm"><i class="dot" style="background:' + (p.c || CH[i % CH.length]) + '"></i><span class="grow clip">' + esc(p.l) + '</span><b class="num">' + fmt.pct(pc[i]) + '</b></div>'; }).join('') + '</div></div>';
}
/* hbars([{ l:'Google', v:412, sub:'34 %' }], { unit:'' })   vodorovné pruhy s popisom a hodnotou */
function hbars(list, o) {
  o = o || {}; var mx = Math.max.apply(null, list.map(function (x) { return x.v; })) || 1;
  return '<div class="col g8">' + list.map(function (x) { return '<div class="row g12"><span class="clip t-sm" style="width:' + (o.lw || 130) + 'px;flex:none">' + esc(x.l) + '</span><div class="grow">' + prog(x.v / mx * 100, x.tone) + '</div><b class="num t-sm" style="width:' + (o.vw || 64) + 'px;flex:none;text-align:right">' + esc(x.sub || fmt.n(x.v)) + '</b></div>'; }).join('') + '</div>';
}
