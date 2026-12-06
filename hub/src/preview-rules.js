import {mib} from './shared.js';

/** One table shared by the seller agent (which builds `preview/`) and the hub (which re-validates it). */
export const previewVersion=1;
export const previewLimits=Object.freeze({total:3*mib,screenshot:400*1024,site:2*mib,excerptChars:1500,share:0.3,
  sampleRows:3,sampleBytes:64*1024,text:256*1024});

/** Preset → preview kind. Custom tasks and unknown presets get the generic summary. */
const kinds=Object.freeze({web:'site','web-edit':'site',tool:'site',copy:'text',translate:'text',summary:'text',cv:'text',
  research:'text',table:'table',products:'table'});
export const previewKind=preset=>Object.hasOwn(kinds,preset ?? '')?kinds[preset]:'summary';

/** Screenshot file → [width,height] in CSS pixels at scale 1. Headless Chromium on Windows enforces a
 * minimum window width of about 500 px, so the phone-sized capture is 500 px wide rather than 390. */
export const screenshotSizes=Object.freeze({site:Object.freeze({'desktop.png':[1280,800],'mobile.png':[500,844]}),
  table:Object.freeze({'table.png':[1280,800]})});

/** Static site files allowed in `site/`, with the content type the preview origin serves. */
export const siteTypes=Object.freeze({html:'text/html; charset=utf-8',htm:'text/html; charset=utf-8',css:'text/css; charset=utf-8',
  js:'text/javascript; charset=utf-8',mjs:'text/javascript; charset=utf-8',svg:'image/svg+xml',png:'image/png',jpg:'image/jpeg',
  jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp',ico:'image/x-icon',woff:'font/woff',woff2:'font/woff2',ttf:'font/ttf',otf:'font/otf'});
const textTypes=new Set(['html','htm','css','js','mjs','svg','md','csv','json']);

export const extensionOf=name=>/\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? '';
export const isTextFile=name=>textTypes.has(extensionOf(name));

/** The files a bundle of this kind may contain. `manifest.json` and `summary.json` are always allowed. */
export function previewPathAllowed(kind,name) {
  if(typeof name!=='string') return false;
  if(name==='manifest.json' || name==='summary.json') return true;
  const shots=screenshotSizes[kind] ?? {};
  if(Object.hasOwn(shots,name)) return true;
  if(kind==='site') return name.startsWith('site/') && Object.hasOwn(siteTypes,extensionOf(name));
  if(kind==='text') return name==='excerpt.md';
  if(kind==='table') return name==='sample.csv';
  return false;
}

/** PNG signature and IHDR dimensions, or null for anything else. */
export function pngSize(bytes) {
  const signature=Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]);
  if(!Buffer.isBuffer(bytes) || bytes.length<33 || !bytes.subarray(0,8).equals(signature)) return null;
  if(bytes.readUInt32BE(8)!==13 || bytes.toString('latin1',12,16)!=='IHDR') return null;
  const width=bytes.readUInt32BE(16),height=bytes.readUInt32BE(20);
  return width>0 && height>0 ? {width,height} : null;
}

/** A screenshot is valid when it is a PNG of exactly the expected size and within the byte cap. */
export function validScreenshot(kind,name,bytes) {
  const expected=screenshotSizes[kind]?.[name];
  const size=pngSize(bytes);
  return Boolean(expected && size && size.width===expected[0] && size.height===expected[1] && bytes.length<=previewLimits.screenshot);
}
