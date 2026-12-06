/* ===================== JADRO: pomôcky, registre, stav ===================== */
var $ = function (s, r) { return (r || document).querySelector(s); };
var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
var ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ESC[c]; }); }
function clone(o) { return JSON.parse(JSON.stringify(o)); }
function uid(p) { return (p || 'x') + Math.random().toString(36).slice(2, 8); }
function debounce(f, ms) { var t; return function () { var a = arguments, me = this; clearTimeout(t); t = setTimeout(function () { f.apply(me, a); }, ms || 160); }; }
function byId(list, id) { for (var i = 0; i < (list || []).length; i++) if (String(list[i].id) === String(id)) return list[i]; return null; }
function dattr(d) { var s = ''; if (d) Object.keys(d).forEach(function (k) { if (d[k] != null) s += ' data-' + k + '="' + esc(d[k]) + '"'; }); return s; }
function plural(n, one, few, many) { return n === 1 ? one : (n >= 2 && n <= 4 ? few : many); }
function slugify(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80); }
function minsAgo(m) { return Date.now() - m * 60000; }
function daysAgo(d) { return Date.now() - d * 86400000; }
/* formáty: slovenské čísla, dátumy a peniaze; medzera v čísle je nedeliteľná */
var NB = ' ';
var fmt = {
  n: function (v, dec) {
    v = Number(v) || 0; var s = v.toFixed(dec || 0).split('.');
    s[0] = s[0].replace(/\B(?=(\d{3})+(?!\d))/g, NB);
    return s.join(',');
  },
  eur: function (v, dec) { return fmt.n(v, dec == null ? 2 : dec) + NB + '€'; },
  usd: function (v, dec) { return fmt.n(v, dec == null ? 2 : dec) + NB + 'USD'; },
  pct: function (v, dec) { return fmt.n(v, dec || 0) + NB + '%'; },
  d: function (t) { var x = new Date(t); return x.getDate() + '.' + NB + (x.getMonth() + 1) + '.' + NB + x.getFullYear(); },
  t: function (t) { var x = new Date(t); return ('0' + x.getHours()).slice(-2) + ':' + ('0' + x.getMinutes()).slice(-2); },
  dt: function (t) { return fmt.d(t) + ' ' + fmt.t(t); },
  ago: function (t) {
    var m = Math.round((Date.now() - new Date(t).getTime()) / 60000);
    if (m < 1) return 'práve teraz';
    if (m < 60) return 'pred ' + m + NB + 'min';
    var h = Math.round(m / 60); if (h < 24) return 'pred ' + h + NB + 'h';
    var d = Math.round(h / 24); if (d === 1) return 'včera';
    if (d < 30) return 'pred ' + d + NB + 'dňami';
    return fmt.d(t);
  },
  kb: function (b) { return b >= 1048576 ? fmt.n(b / 1048576, 1) + NB + 'MB' : fmt.n(Math.max(1, Math.round(b / 1024))) + NB + 'kB'; }
};

var ACT = Object.create(null);
var VIEWS = Object.create(null);
var INP = Object.create(null);
var CHG = Object.create(null);
var NAVB = Object.create(null);
var S = { data: DEMO_SNAPSHOT, ui: {} };
function ui(key, fallback) { return S.ui[key] === undefined ? fallback : S.ui[key]; }
function uiSet(key, value) { S.ui[key] = value; }
