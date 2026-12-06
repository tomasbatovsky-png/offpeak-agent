/** Shared presentation only. The surrounding surface supplies the colour tokens. */
export const previewCss = `
.pv-line { fill: none; stroke: var(--rule-2); stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
.pv-fill { fill: var(--rule); }
.pv-soft { fill: var(--fill); stroke: var(--rule); }
.pv-ink { fill: var(--ink-2); }
.pv-ink text { font: 10px sans-serif; }
.pv-accent { fill: var(--accent); }
.pv-accent-wash { fill: var(--accent-wash); }
`;

const rect = (cls,x,y,w,h,r=2) =>
  `<rect class="pv-${cls}" x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}"/>`;
const line = d => `<path class="pv-line" d="${d}"/>`;
const page = (x,y,w,h) => rect('line',x,y,w,h,3);
const browser = page(18,10,124,76) + line('M18 23h124 M24 17h1 m4 0h1 m4 0h1');
const columns = [26,64,102].map(x=>rect('soft',x,62,32,16)).join('');

const illustrations = {
  web: browser + rect('soft',26,30,108,25) + rect('ink',32,35,43,3) +
    line('M32 44h30') + rect('accent',107,43,20,7,3) + columns,

  'web-edit': browser + rect('soft',26,30,108,25) + rect('ink',32,35,43,3) +
    line('M32 44h30') + columns +
    '<path class="pv-accent" d="M63 61h34v18H63z M65 63v14h30V63z"/>' +
    '<path class="pv-ink" d="m92 65 9-9 3 3-9 9-4 1z"/>',

  tool: page(54,5,52,86) + line('M73 11h14') + rect('soft',60,19,40,12) +
    rect('soft',60,36,40,12) + line('M65 25h10 M65 42h16 M60 56h40') +
    // The result reads 42, drawn as two shapes so the illustration needs no font.
    '<path class="pv-accent" d="M70 62h3v7h4v-7h3v17h-3v-7h-7z M84 62h11v10h-8v4h8v3H84V69h8v-4h-8z"/>',

  copy: page(44,8,72,80) + rect('accent-wash',51,17,51,13,3) +
    rect('ink',56,22,39,3) + line('M52 39h55 M52 45h48 M52 51h51 M52 63h54 M52 69h51 M52 75h32'),

  products: page(25,9,110,78) + [16,40,64].map(y=>
    rect('soft',32,y,16,16) + rect('ink',55,y+2,37,2) + line(`M55 ${y+10}h48`)).join('') +
    line('M31 36h98 M31 60h98') + '<path class="pv-accent" d="M110 17h18v10h-18l-5-5z"/>',

  translate: page(12,17,52,62) + page(96,17,52,62) +
    '<g class="pv-ink"><text x="20" y="33">SK</text><text x="104" y="33">EN</text></g>' +
    line('M20 42h36 M20 49h32 M20 56h35 M20 63h23 M104 42h35 M104 49h32 M104 56h35 M104 63h25') +
    '<path class="pv-accent" d="M70 46h13v-5l8 7-8 7v-5H70z"/>',

  summary: page(19,9,47,78) + rect('ink',25,18,26,3) +
    line('M25 29h34 M25 35h31 M25 41h34 M25 47h25 M25 56h34 M25 62h32 M25 68h34 M25 74h21 M71 48h11l-4-4 M82 48l-4 4') +
    page(88,26,54,44) + '<g class="pv-accent"><circle cx="97" cy="36" r="2"/><circle cx="97" cy="48" r="2"/><circle cx="97" cy="60" r="2"/></g>' +
    line('M104 36h29 M104 48h23 M104 60h27'),

  table: rect('accent-wash',58,16,40,64,0) + page(18,16,124,64) +
    line('M18 31h124 M18 47h124 M18 63h124 M58 16v64 M98 16v64') +
    [23,65,106].map(x=>rect('ink',x,22,20,3) + line(`M${x} 39h16 M${x} 55h21 M${x} 71h18`)).join('') +
    '<path class="pv-ink" d="m22 58 116-6v1.5l-116 6z"/>',

  cv: page(44,7,72,82) + rect('soft',49,12,17,72) + '<circle class="pv-fill" cx="57.5" cy="25" r="6"/>' +
    line('M52 39h11 M52 46h9 M52 53h10 M73 30h25 M73 43h34 M73 49h32 M73 55h22 M73 67h34 M73 73h27') +
    rect('accent',73,19,32,4),

  research: page(17,15,126,66) + line('M17 31h126 M17 48h126 M17 65h126 M68 15v66 M94 15v66 M120 15v66') +
    rect('ink',25,21,30,3) + line('M25 40h29 M35 57h22 M25 73h32 M76 39l3 3 6-7 M102 39l3 3 6-7 M76 56l3 3 6-7 M102 56l3 3 6-7 M126 56l3 3 6-7 M102 73l3 3 6-7') +
    '<path class="pv-accent" d="m26 50 2 4 4 .6-3 3 .7 4.2-3.7-2-3.7 2 .7-4.2-3-3 4-.6z"/>'
};

/** Return trusted inline markup for one catalog preview. */
export function previewSvg(id) {
  if (!Object.hasOwn(illustrations,id)) throw new RangeError('preview');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 96" aria-hidden="true">${illustrations[id]}</svg>`;
}
