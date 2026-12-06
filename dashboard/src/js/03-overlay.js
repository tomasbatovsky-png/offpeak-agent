/* ===================== VRSTVA NAD STRÁNKOU: oznámenie, panel, okno, bublina, ponuka =====================
   Všetko, čo sa má „vynoriť", sa vynorí tu. Stránka pod tým sa nepohne, takže tlačidlo zostane na mieste. */
var OVS = [];           // otvorené panely a okná, posledný je navrchu
var scrimEl = null;
function scrimSync() {
  if (!scrimEl) { scrimEl = document.createElement('div'); scrimEl.className = 'scrim'; scrimEl.hidden = true; document.body.appendChild(scrimEl); scrimEl.addEventListener('click', function () { if (OVS.length) OVS[OVS.length - 1].close(); }); }
  if (OVS.length) { scrimEl.hidden = false; void scrimEl.offsetWidth; scrimEl.classList.add('on'); }
  else { scrimEl.classList.remove('on'); setTimeout(function () { if (!OVS.length) scrimEl.hidden = true; }, 260); }
}
/* keď sa obsah po kliku skráti, prehliadač by oreže posun a tlačidlo by odskočilo. Chýbajúcu výšku preto doplní prázdne miesto dole. */
function keepScroll(b, st) {
  b.style.paddingBottom = '';
  var lack = st + b.clientHeight - b.scrollHeight;
  if (lack > 0) b.style.paddingBottom = (parseFloat(getComputedStyle(b).paddingBottom) || 0) + lack + 'px';
  b.scrollTop = st;
}
function keepWin(y) {
  var p = $('#pg'); p.style.minHeight = '';
  var lack = y + window.innerHeight - document.documentElement.scrollHeight;
  if (lack > 0) p.style.minHeight = (p.offsetHeight + lack) + 'px';
  if (Math.round(window.scrollY) !== Math.round(y)) window.scrollTo(0, y);
}
function ovHtml(o) {
  return '<header class="ov-h"><div class="ov-t"><h2>' + esc(o.t || '') + '</h2><p' + (o.sub ? '' : ' hidden') + '>' + esc(o.sub || '') + '</p></div>' + (o.head || '') +
    '<button type="button" class="ov-x" data-a="ov-close" aria-label="Zavrieť">' + ic('close', 18) + '</button></header>' +
    '<div class="ov-b' + (o.p0 ? ' p0' : '') + '">' + (o.body || '') + '</div>' + (o.foot ? '<footer class="ov-f">' + o.foot + '</footer>' : '');
}
/* drawer.open({ t:'Nadpis', sub:'', body:'<html>', foot:'<html tlačidiel>', w:'sm'|'lg'|'xl', id:'', p0:true, mount:function(el){}, onClose:function(){} })
   drawer.set({ body, foot, t, sub, top:true })  vymení iba časť; pätička s tlačidlami drží miesto
   modal má navyše h:'mid'|'tall' = pevná výška. Použi ju vždy, keď sa obsah okna mení (kroky), inak by sa okno prestredilo. */
function mkLayer(kind) {
  var el = null, wrap = null, opener = null, cur = null;
  var api = {
    open: function (o) {
      pop.close(); if (el) api.close(true);
      opener = document.activeElement; cur = o;
      el = document.createElement('div'); el.className = kind + (o.w ? ' ' + o.w : '') + (o.h ? ' ' + o.h : '') + (o.cls ? ' ' + o.cls : '');
      el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', o.t || ''); el.tabIndex = -1; if (o.id) el.id = o.id;
      el.innerHTML = ovHtml(o);
      if (kind === 'modal') {
        wrap = document.createElement('div'); wrap.className = 'modal-w'; wrap.style.pointerEvents = 'auto'; if (OVS.length) wrap.style.background = 'var(--scrim)';
        wrap.addEventListener('mousedown', function (e) { if (e.target === wrap) api.close(); }); wrap.appendChild(el); document.body.appendChild(wrap);
      } else document.body.appendChild(el);
      OVS.push(api); scrimSync(); void el.offsetWidth; el.classList.add('on'); slide(el);
      var f = el.querySelector('[data-focus]') || el.querySelector('.ov-b input:not([type=hidden]):not([disabled]), .ov-b textarea, .ov-b select') || el;
      try { f.focus({ preventScroll: true }); } catch (e) { /* nič */ }
      if (o.mount) o.mount(el);
      return el;
    },
    set: function (o) {
      if (!el) return null;
      if (o.t != null) { $('.ov-t h2', el).textContent = o.t; el.setAttribute('aria-label', o.t); }
      if (o.sub != null) { var p = $('.ov-t p', el); p.textContent = o.sub; p.hidden = !o.sub; }
      if (o.body != null) { var b = $('.ov-b', el), st = b.scrollTop; b.innerHTML = o.body; keepScroll(b, o.top ? 0 : st); }
      if (o.foot != null) { var f = $('.ov-f', el); if (f) f.innerHTML = o.foot; }
      slide(el); if (o.mount) o.mount(el);
      return el;
    },
    close: function (now) {
      if (!el) return;
      var e = el, w = wrap, c = cur, i = OVS.indexOf(api); if (i >= 0) OVS.splice(i, 1);
      el = null; wrap = null; cur = null; pop.close();
      e.classList.remove('on'); if (w) w.style.background = 'transparent';
      var kill = function () { var n = w || e; if (n.parentNode) n.parentNode.removeChild(n); };
      if (now) kill(); else setTimeout(kill, 330);
      scrimSync();
      if (opener && document.body.contains(opener)) { try { opener.focus({ preventScroll: true }); } catch (x) { /* nič */ } }
      if (c && c.onClose) c.onClose();
    },
    el: function () { return el; },
    isOpen: function () { return !!el; },
    is: function (id) { return !!el && el.id === id; },   // je navrchu práve toto okno? Pýtaj sa pred close() v oneskorenom kroku.
    body: function () { return el ? $('.ov-b', el) : null; }
  };
  return api;
}
var drawer = mkLayer('drawer'), modal = mkLayer('modal');
ACT['ov-close'] = function (el) { var d = el.closest('.drawer, .modal'); if (d && d.classList.contains('modal')) modal.close(); else drawer.close();  did('Zatvorené.'); };
ACT['pop-close'] = function () { pop.close();  did('Zatvorené.'); };

/* pop.open(tlačidlo, '<html>', { side:'bottom'|'top'|'right'|'left', align:'start'|'end'|'center', w:320, cls:'' })
   Bublina sa ukotví k tlačidlu. Druhý klik na to isté tlačidlo ju zavrie. Tlačidlo sa nepohne. */
var pop = (function () {
  var el = null, anchor = null, opt = null;
  function place() {
    if (!el) return; if (!anchor || !document.body.contains(anchor)) { api.close(); return; }
    var r = anchor.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight, vw = window.innerWidth, vh = window.innerHeight, gap = 8, top, left, side = opt.side || 'bottom', al = opt.align || 'start';
    if (side === 'right' || side === 'left') { left = side === 'right' ? r.right + gap : r.left - gap - w; top = r.top + r.height / 2 - Math.min(h / 2, 28); }
    else {
      top = r.bottom + gap; if (side === 'top' || (top + h > vh - 8 && r.top - gap - h > 48)) top = r.top - gap - h;
      left = al === 'end' ? r.right - w : al === 'center' ? r.left + r.width / 2 - w / 2 : r.left;
    }
    left = Math.max(8, Math.min(left, vw - w - 8)); top = Math.max(48, Math.min(top, vh - h - 8));
    el.style.left = Math.round(left) + 'px'; el.style.top = Math.round(top) + 'px';
    el.style.setProperty('--ox', Math.round(r.left + r.width / 2 - left) + 'px'); el.style.setProperty('--oy', top < r.top ? '100%' : '0%');
  }
  var api = {
    open: function (a, html, o) {
      if (el && el.contains(a)) a = anchor; // klik vo vnútri bubliny (položka ponuky): nová bublina sa ukotví k pôvodnému tlačidlu
      else if (el && anchor === a) { api.close(); did('Zatvorené.'); return null; } // druhý klik na to isté tlačidlo bublinu zavrie
      api.close(); anchor = a; opt = o || {};
      el = document.createElement('div'); el.className = 'pop' + (opt.cls ? ' ' + opt.cls : ''); el.setAttribute('role', opt.role || 'dialog'); if (opt.w) el.style.width = opt.w + 'px';
      el.innerHTML = html; document.body.appendChild(el); place(); void el.offsetWidth; el.classList.add('on');
      a.setAttribute('aria-expanded', 'true');
      var f = el.querySelector('[data-focus], input, textarea, select, button, a[href]'); if (f) { try { f.focus({ preventScroll: true }); } catch (e) { /* nič */ } }
      return el;
    },
    close: function () {
      if (!el) return; var e = el, a = anchor; el = null; anchor = null;
      if (a) { a.removeAttribute('aria-expanded'); if (e.contains(document.activeElement) && document.body.contains(a)) { try { a.focus({ preventScroll: true }); } catch (x) { /* nič */ } } }
      e.classList.remove('on'); var rm = function () { if (e.parentNode) e.parentNode.removeChild(e); };
      setTimeout(rm, 200);
    },
    el: function () { return el; }, anchor: function () { return anchor; }, place: place
  };
  document.addEventListener('pointerdown', function (ev) { if (el && !el.contains(ev.target) && !(anchor && anchor.contains(ev.target))) api.close(); }, true);
  window.addEventListener('scroll', function () { if (el) place(); }, true);
  window.addEventListener('resize', function () { if (el) api.close(); });
  return api;
})();
/* menu(tlačidlo, [{ l:'Text', sub:'', ic:'pen', a:'akcia', d:{}, href:'#kam', tone:'bad', on:true }, '-', { h:'Nadpis skupiny' }], { align:'end' }) */
function menu(a, items, o) {
  var html = '<div class="menu" role="menu">' + items.map(function (x) {
    if (x === '-') return '<div class="menu-sep"></div>'; if (x.h) return '<div class="menu-h">' + esc(x.h) + '</div>';
    var inner = (x.ic ? ic(x.ic, 16) : '') + '<span class="grow">' + esc(x.l) + (x.sub ? '<small>' + esc(x.sub) + '</small>' : '') + '</span>' + (x.on ? '<span class="mk">' + ic('check', 15, 2.6) + '</span>' : '');
    var cls = 'menu-i' + (x.tone ? ' ' + x.tone : '') + (x.on ? ' on' : '');
    return x.href ? '<a role="menuitem" class="' + cls + '" href="' + esc(x.href) + '" data-menu="1">' + inner + '</a>'
      : '<button type="button" role="menuitem" class="' + cls + '" data-a="' + x.a + '"' + dattr(x.d) + ' data-menu="1"' + (x.dis ? ' disabled' : '') + '>' + inner + '</button>';
  }).join('') + '</div>';
  var el = pop.open(a, html, Object.assign({ role: 'menu' }, o || {}));
  /* po výbere sa ponuka zavrie; ak akcia medzitým otvorila inú bublinu (potvrdenie), tá zostane */
  if (el) el.addEventListener('click', function (ev) { if (ev.target.closest('[data-menu]')) later(function () { if (pop.el() === el) pop.close(); }, 0); });
  return el;
}
/* confirmPop(tlačidlo, { t:'Zmazať článok?', sub:'Táto akcia sa nedá vrátiť.', ok:'Zmazať', tone:'danger'|'pri', a:'akcia-potvrdenia', d:{} })
   Potvrdenie sa vynorí pri tlačidle. Tlačidlo „ok" je bežné [data-a], obslúži ho ACT[a]. */
function confirmPop(a, o) {
  return pop.open(a, '<div class="conf"><b>' + esc(o.t) + '</b>' + (o.sub ? '<p>' + esc(o.sub) + '</p>' : '') + '<div class="row g8 end">' +
    btn('Nechať tak', 'pop-close', { v: 'ghost', sz: 'sm' }) + btn(o.ok || 'Potvrdiť', o.a, { v: o.tone || 'danger', sz: 'sm', d: o.d, cls: 'conf-ok' }) + '</div></div>', { align: o.align || 'end', side: o.side });
}
/* deny(tlačidlo, 'dôvod'): ukáže pri tlačidle, prečo akcia nejde (napr. chýba právo) */
function deny(a, text) { pop.open(a, '<div class="pop-b row top g8" style="max-width:280px">' + '<span class="t-warn">' + ic('lock', 16) + '</span><span class="t-sm t-sb">' + esc(text) + '</span></div>', { align: 'end' }); }

/* toast('Uložené', 'ok'|'bad'|'warn'|'', { sub:'druhý riadok', life:4200, act:{ l:'Vrátiť späť', a:'akcia', d:{} } })
   Oznámenie vyjde vľavo dole nad stránkou. Nikdy nezaberá miesto v rozložení. */
var toastBox = null;
function toast(text, tone, o) {
  o = o || {};
  if (!toastBox) { toastBox = document.createElement('div'); toastBox.className = 'toasts'; toastBox.setAttribute('role', 'status'); toastBox.setAttribute('aria-live', 'polite'); document.body.appendChild(toastBox); }
  var life = o.life || 4200, t = document.createElement('div'); t.className = 'toast' + (tone ? ' ' + tone : ''); t.style.setProperty('--life', life + 'ms');
  t.innerHTML = '<span class="ti">' + ic(tone === 'ok' ? 'check' : tone === 'bad' || tone === 'warn' ? 'alert' : 'info', 15, 2.4) + '</span><span class="tx">' + esc(text) + (o.sub ? '<small>' + esc(o.sub) + '</small>' : '') + '</span>' +
    (o.act ? '<button type="button" class="ta" data-a="' + o.act.a + '"' + dattr(o.act.d) + ' data-toast="1">' + esc(o.act.l) + '</button>' : '');
  toastBox.appendChild(t);
  while (toastBox.children.length > 4) toastBox.removeChild(toastBox.firstChild);
  var out = function () { if (!t.parentNode) return; t.classList.add('out'); setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 260); };
  var timer = setTimeout(out, life);
  t.addEventListener('click', function (ev) { if (ev.target.closest('[data-toast]')) { clearTimeout(timer); setTimeout(out, 0); } });
  return t;
}
/* Esc zavrie to, čo je navrchu. Tab drží fokus vo vnútri otvoreného panela alebo okna. */
document.addEventListener('keydown', function (ev) {
  if (ev.key === 'Escape') { if (pop.el()) { pop.close(); ev.preventDefault(); } else if (OVS.length) { OVS[OVS.length - 1].close(); ev.preventDefault(); } return; }
  if (ev.key !== 'Tab' || !OVS.length || pop.el()) return;
  var box = OVS[OVS.length - 1].el(); if (!box) return;
  var f = $$('a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]', box).filter(function (n) { return n.offsetParent !== null; });
  if (!f.length) { ev.preventDefault(); return; }
  var first = f[0], last = f[f.length - 1], act = document.activeElement;
  if (!box.contains(act)) { first.focus(); ev.preventDefault(); }
  else if (ev.shiftKey && act === first) { last.focus(); ev.preventDefault(); }
  else if (!ev.shiftKey && act === last) { first.focus(); ev.preventDefault(); }
});
