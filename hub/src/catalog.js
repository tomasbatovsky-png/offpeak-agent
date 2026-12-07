/** The profile describes one task at the stated scope. n counts measured runs.
 * Profiles sum every Codex call (plan, execute, verify, fix rounds) from the 2026-12-06 lean local hub run
 * (per-role effort: plan medium, execute medium, verify high; short customer REPORT, private CHECKS). All ten passed review. */
function preset(id, type, tokens, sk, en) {
  return Object.freeze({id, type, preview:id, tokens:Object.freeze(tokens),
    sk:Object.freeze(sk), en:Object.freeze(en)});
}

export const catalog = Object.freeze([
  preset('web', 'code', {input:354411, cached:303744, output:6720, bytes:479, n:1}, {
    title:'Webová stránka', unit:'1 stránka, 5 sekcií',
    example:'Potrebujeme jednoduchú stránku pre pekáreň s ponukou chleba a otváracími hodinami.',
    gets:'Dostanete stránku s návodom na bezplatné zverejnenie.',
    template:'Vytvor stránku pre [názov] s piatimi sekciami: [sekcie]. Použi [texty a farby]. Vráť index.html, style.css a návod na bezplatné zverejnenie v README.md.'
  }, {
    title:'One-page website', unit:'1 page, 5 sections',
    example:'Our bakery needs a page showing the bread we sell and our opening hours.',
    gets:'You get a page and a guide to publishing it for free.',
    template:'Build a page for [name] with five sections: [sections]. Use [text and colours]. Return index.html, style.css and free publishing instructions in README.md.'
  }),
  preset('web-edit', 'code', {input:335710, cached:269952, output:3944, bytes:1700, n:1}, {
    title:'Úprava webu', unit:'1 kolo úprav stránky',
    example:'Na našej stránke chcem zväčšiť písmo a upraviť cenník, aby sa dobre čítal aj na mobile.',
    gets:'Dostanete upravené súbory stránky.',
    template:'V priloženej stránke urob tieto úpravy: [zoznam zmien]. Vráť upravené súbory index.html a style.css.'
  }, {
    title:'Website change', unit:'1 round of page edits',
    example:'Please make the price list on our website easier to read on a phone.',
    gets:'You get the updated page files.',
    template:'Make these changes to the attached page: [list of edits]. Return the updated index.html and style.css.'
  }),
  preset('tool', 'code', {input:1481805, cached:1325696, output:20810, bytes:387, n:1}, {
    title:'Malá aplikácia', unit:'1 formulár, 1 výpočet',
    example:'Chcem kalkulačku, ktorá podľa plochy izby odhadne spotrebu farby.',
    gets:'Dostanete kalkulačku, ktorú otvoríte v prehliadači.',
    template:'Vytvor kalkulačku pre [účel]. Z polí [vstupy] vypočítaj [výsledok] podľa [vzorca]. Vráť index.html, style.css a app.js.'
  }, {
    title:'Small web app', unit:'1 form, 1 calculation',
    example:'I need a calculator that estimates how much paint a room will need.',
    gets:'You get a calculator that opens in a browser.',
    template:'Build a calculator for [purpose]. Use [input fields] and [formula] to calculate [result]. Return index.html, style.css and app.js.'
  }),
  preset('copy', 'document', {input:492649, cached:381184, output:7496, bytes:368, n:1}, {
    title:'Texty na web', unit:'5 sekcií stránky',
    example:'Otvárame kvetinárstvo. Na web potrebujeme krátke texty o kyticiach a rozvoze.',
    gets:'Každá sekcia bude mať nadpis a krátky text.',
    template:'Napíš nadpis a odsek pre každú zo sekcií [päť sekcií]. Vychádzaj z [podklady] a píš pre [čitatelia]. Vráť texty.md.'
  }, {
    title:'Website copy', unit:'5 page sections',
    example:'We’re opening a flower shop and need a few lines about our bouquets and local deliveries.',
    gets:'Each section gets a heading and a short paragraph.',
    template:'Write a heading and a paragraph for each of [five sections]. Use [source material] and write for [audience]. Return copy.md.'
  }),
  preset('products', 'document', {input:323045, cached:253056, output:6185, bytes:1163, n:1}, {
    title:'Popisy produktov', unit:'10 produktov',
    example:'Do e-shopu potrebujeme krátke popisy desiatich bylinkových čajov.',
    gets:'Dostanete tabuľku s krátkym opisom každého produktu.',
    template:'Pre desať produktov zo zoznamu [produkty a vlastnosti] napíš po dve vety pre [kupujúci]. Vráť produkty.csv so stĺpcami názov a opis.'
  }, {
    title:'Product descriptions', unit:'10 products',
    example:'I need short descriptions for ten herbal teas in our online shop.',
    gets:'You get a table with a short description of each product.',
    template:'Write two sentences for each of the ten products in [products and features]. Write for [buyers]. Return products.csv with name and description columns.'
  }),
  preset('translate', 'document', {input:309926, cached:262272, output:4213, bytes:1257, n:1}, {
    title:'Preklad', unit:'1 strana textu',
    example:'Naše raňajkové menu potrebujeme aj v nemčine.',
    gets:'Dostanete preklad s pôvodným členením na odseky.',
    template:'Prelož [text alebo prílohu] z jazyka [zdrojový jazyk] do jazyka [cieľový jazyk]. Zachovaj odseky a vráť preklad.docx.'
  }, {
    title:'Translation', unit:'1 page of text',
    example:'We’d like a German version of our breakfast menu.',
    gets:'You get a translation with the original paragraph breaks.',
    template:'Translate [text or attachment] from [source language] into [target language]. Keep the paragraph breaks and return translation.docx.'
  }),
  preset('summary', 'document', {input:404427, cached:346240, output:5666, bytes:4674, n:1}, {
    title:'Zhrnutie dokumentu', unit:'1 dokument, 5 bodov',
    example:'Z priloženej správy chcem päť bodov, ktoré môžem použiť na porade.',
    gets:'Dostanete päť hlavných bodov s odkazmi na časti dokumentu.',
    template:'Zhrň [dokument] do piatich bodov pre [čitatelia]. Pri každom uveď príslušnú časť dokumentu. Vráť zhrnutie.md.'
  }, {
    title:'Document summary', unit:'1 document, 5 points',
    example:'I need five points from the attached report for our team meeting.',
    gets:'You get five main points, each with a reference to its source section.',
    template:'Summarise [document] in five points for [readers]. Name the source section for each point. Return summary.md.'
  }),
  preset('table', 'data', {input:441037, cached:369792, output:5855, bytes:9492, n:1}, {
    title:'Úprava tabuľky', unit:'1 tabuľka, 200 riadkov',
    example:'V zozname výrobkov sa opakujú položky a ceny majú rôzny formát.',
    gets:'Dostanete tabuľku bez duplicitných riadkov a so zjednoteným formátom.',
    template:'V tabuľke [súbor] odstráň duplicity podľa [zoznam stĺpcov]. Zjednoť [formát dátumov alebo čísel]. Vráť súbor tabulka.csv.'
  }, {
    title:'Spreadsheet cleanup', unit:'1 table, 200 rows',
    example:'Our stock list has duplicate products, and the prices are written in different formats.',
    gets:'You get a table with duplicate rows removed and consistent formatting.',
    template:'In [file], remove duplicate rows using [columns]. Standardise [date or number format]. Return the cleaned table in table.csv.'
  }),
  preset('cv', 'document', {input:309835, cached:274048, output:4881, bytes:468, n:1}, {
    title:'Životopis a list', unit:'1 životopis, 1 list',
    example:'Potrebujem vzor životopisu a krátky motivačný list na pozíciu vedúceho predajne.',
    gets:'Dostanete životopis a motivačný list pre vybranú pozíciu.',
    template:'Z podkladov [skúsenosti a vzdelanie] priprav životopis a motivačný list na pozíciu [ponuka práce]. Vráť zivotopis.docx a list.docx.'
  }, {
    title:'CV and cover letter', unit:'1 CV, 1 letter',
    example:'I need a sample CV and a short cover letter for a shop manager role.',
    gets:'You get a CV and cover letter tailored to one job opening.',
    template:'Use [experience and education] to write a CV and cover letter for [job opening]. Return cv.docx and letter.docx.'
  }),
  preset('research', 'research', {input:2530557, cached:2314880, output:14845, bytes:351, n:1}, {
    title:'Porovnanie ponúk', unit:'3 ponuky, 1 tabuľka',
    example:'Chcem porovnať tri ponuky prenájmu kávovaru pre malú kaviareň.',
    gets:'Dostanete porovnávaciu tabuľku so zdrojmi a zdôvodneným výberom.',
    template:'Porovnaj [tri ponuky] podľa [kritériá]. Uveď zdroje a vysvetli výber pre [potreba]. Vráť porovnanie.md s tabuľkou.'
  }, {
    title:'Comparison research', unit:'3 offers, 1 table',
    example:'Please compare three coffee machine rental plans for a small café.',
    gets:'You get a comparison table with sources and a reasoned recommendation.',
    template:'Compare [three offers] using [criteria]. Cite the sources and explain your choice for [need]. Return a table in comparison.md.'
  })
]);

/** Share of a preset's profile used as the placeholder `revision` profile. */
export const revisionShare = 0.15;

/** The catalogue profile `revision`: one light revision (one execute call with minimal context and a short verify,
 * no triage or plan) per preset. UNMEASURED placeholder (n:0): 15 % of the preset's profile. Run
 * scripts/revision-eval.mjs and replace these values with its measurements before enabling revisions (spec §13.11). */
export const revisionProfiles = Object.freeze(Object.fromEntries(catalog.map(({id,tokens}) => [id, Object.freeze({
  input:Math.round(tokens.input*revisionShare), cached:Math.round(tokens.cached*revisionShare),
  output:Math.round(tokens.output*revisionShare), n:0, measured:false
})])));
