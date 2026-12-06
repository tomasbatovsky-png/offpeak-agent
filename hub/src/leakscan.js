// Secret patterns from src/leakscan.js, shared by intake, attribution and delivery.
const secrets = [
  /gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}/,
  /sk-(?:ant-)?[A-Za-z0-9_-]{20,}/,
  /AKIA[0-9A-Z]{16}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /xox[baprs]-[A-Za-z0-9-]{10,}/
];
export function cleanText(value) {
  const path=value.replace(/\\+/g,'/');
  return !secrets.some(re=>re.test(value)) && !/(?:\/home|\/users)\/[^/\s"'<>]+/i.test(path);
}

const email=/[\p{L}\d.!#$%&'*+/=?^_\x60{|}~-]+@[\p{L}\d-]+(?:\.[\p{L}\d-]+)+/gu;
const phone=/(?<![\p{L}\p{N}_])(?:(?:\+|00[ ]?)\d(?:[ ()./-]*\d){6,14}|(?:\(\d{3}\)[ -]?|\d{3}[ ./-])\d{3}[ ./-]\d{4}|0\d{3}[ ./-]\d{3}[ ./-]\d{3})(?![\p{L}\p{N}_])(?:[ \t]*(?:ext\.?|x)[ \t]*\d+)?/giu;
const numberRun=/(?<![\p{L}\p{N}_])(?:\+|\()?\d(?:[ ()./-]*\d){6,}\)?(?![\p{L}\p{N}_])(?:[ \t]*(?:ext\.?|x)[ \t]*\d+)?/giu;
const publicNumberRun=/(?<![\p{L}\p{N}_])(?:tel:[ \t]*)?\+?\(?\d(?:[ ()./-]*\d){6,}\)?(?![\p{L}\p{N}_])(?:[ \t]*(?:ext\.?|x)[ \t]*\d+)?/giu;
// E.164 assigns 1 and 7 one digit, these prefixes two digits, and the rest three.
const callingCode=/^(?:[17]|2[07]|3[0-469]|4[013-9]|5[1-8]|6[0-6]|8[1246]|9[0-58]|\d{3})/;
const digits=number=>number.split(/ext\.?|x/i,1)[0].replace(/\D/g,'');
const label=/^((?:#{1,6}[ \t]*)?(?:name|meno|buyer|customer|zákazník|contact|kontakt|address|adresa)[ \t]*:[ \t]*)([^\r\n]+)/gim;
const introduction=/\b((?:my name is|volám sa|moje meno je)[ \t]+)([^.,!?\r\n]+)/giu;
const literal=value=>value.replace(/[\\^$.*+?()[\]{}|]/g,'\\$&');
const wholeValue=pattern=>'(?<![\\p{L}\\p{M}\\p{N}_])(?:'+pattern+')(?![\\p{L}\\p{M}\\p{N}_])';

/** Strip contact fields from the buyer's free text at both boundaries. */
export function redactBrief(brief,fields={}) {
  const personal=new Set();
  for (const source of [fields,fields.buyer]) {
    for (const field of ['name','email','contact','phone','address','buyerName','buyerEmail','buyerContact']) {
      const value=source?.[field];
      if (typeof value==='string' && value.trim().length>=3) personal.add(value.trim());
    }
  }
  const redactValue=(match,prefix,value)=>value.trim().length>=3 ? prefix+'[redacted]' : match;
  brief=brief.replace(label,redactValue).replace(introduction,redactValue);
  for (const value of [...personal].sort((a,b)=>b.length-a.length)) {
    brief=brief.replace(new RegExp(wholeValue(literal(value)),'giu'),'[redacted]');
  }
  return brief.replace(email,'[redacted]').replace(phone,'[redacted]');
}

/** Agents may quote a contact without its label or reformat a number for a tel: link. */
export function contactRedactor(original='', {omitBrief=false,scrubDigits=false}={}) {
  const known=new Set(Array.from(original.matchAll(email),m=>literal(m[0])));
  for(const pattern of [label,introduction]) {
    for(const [,,value] of original.matchAll(pattern)) {
      if(value.trim().length>=3) known.add(literal(value.trim()));
    }
  }
  const suffixes=new Set();
  const compactOrTel=/(?<![\p{L}\p{N}_])(?:0\d{9}|tel:[ \t]*\+?\d(?:[ ()./-]*\d){6,14})(?![\p{L}\p{N}_])/giu;
  for(const [match] of [...original.matchAll(phone),...original.matchAll(compactOrTel)]) {
    const number=match.replace(/^tel:\s*/i,'');
    const full=digits(number);
    suffixes.add(full);
    const national=/^(?:\+|00)/.test(number) ? full.replace(/^00/,'').replace(callingCode,'') : full;
    const significant=national.replace(/^0/,'');
    if(significant.length>=7) suffixes.add(significant);
  }
  const numbers=[...suffixes];
  const pattern=known.size ? new RegExp(wholeValue([...known].sort((a,b)=>b.length-a.length).join('|')),'giu') : null;
  const quote=omitBrief && original.replaceAll('\r\n','\n');
  return (text,fields)=>{
    if(quote) text=text.replaceAll('\r\n','\n').replaceAll(quote,'[redacted]');
    if(numbers.length) text=text.replace(email,'[redacted]').replace(numberRun,run=>{
      const value=digits(run);
      return numbers.some(suffix=>value.endsWith(suffix)) ? '[redacted]' : run;
    });
    const safe=redactBrief(text,fields);
    const redacted=pattern ? safe.replace(pattern,'[redacted]') : safe;
    if(!scrubDigits) return redacted;
    // Whole contact fields can contain digits. Scrub remaining numbers and tel: prefixes last.
    return redacted.replace(publicNumberRun,'[redacted]').replace(/\btel:[ \t]*\+?\[redacted\]/gi,'[redacted]');
  };
}
