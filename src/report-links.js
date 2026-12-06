// Ignore literal examples while retaining indented continuations of prose and lists.
function prose(markdown) {
  let fence = '';
  let inParagraph = false;
  const containers = [];
  const quote = /^ {0,3}>[ \t]?/;
  const listItem = /^ {0,3}(?:[-+*]|\d{1,9}[.)])(?: {1,4}(?! )|[ \t])/;
  const lines = markdown.split(/\r?\n/).map(line => {
    // Continue open block quotes and list items before interpreting their content.
    for (const [i, prefix] of containers.entries()) {
      const continuation = prefix.exec(line);
      if (continuation) line = line.slice(continuation[0].length);
      else if (prefix === quote || line.trim()) {
        containers.length = i;
        fence = '';
        inParagraph = false;
        break;
      }
    }
    while (!fence) {
      const quoted = quote.exec(line);
      const marker = quoted ?? listItem.exec(line);
      if (!marker) break;
      containers.push(quoted ? quote : new RegExp('^ {' + marker[0].length + '}'));
      line = line.slice(marker[0].length);
      inParagraph = false;
    }
    const marker = /^ {0,3}(\x60{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker?.[1].startsWith(fence) && !marker[2].trim()) fence = '';
      return '';
    }
    if (marker && !(marker[1][0] === '\x60' && marker[2].includes('\x60'))) {
      fence = marker[1];
      inParagraph = false;
      return '';
    }
    if (!line.trim()) { inParagraph = false; return ''; }
    if (!inParagraph && /^(?: {4}|\t)/.test(line)) return '';
    inParagraph = true;
    return line;
  });
  return lines.join('\n')
    .replace(/(?<!\x60)(\x60+)(?!\x60)[\s\S]*?(?<!\x60)\1(?!\x60)/g, ' ')
    .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ');
}

// Bare destinations can contain balanced parentheses. Angle brackets delimit
// filenames containing spaces. The optional title belongs to neither path.
function inlineLink(text, open) {
  let i = open + 1;
  while (i < text.length && /\s/.test(text[i])) i++;
  const angled = text[i] === '<';
  if (angled) i++;
  const start = i;
  let depth = 0;
  for (; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') { i++; continue; }
    if (angled) {
      if (c === '>') break;
      if (c === '\n' || c === '<') return null;
    } else {
      if (/\s/.test(c) || (c === ')' && depth === 0)) break;
      if (c === '(') depth++;
      if (c === ')') depth--;
    }
  }
  if (depth || (angled && text[i] !== '>')) return null;
  const target = text.slice(start, i);
  const end = /(?:\s+(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\((?:\\.|[^)\\])*\)))?\s*\)/y;
  end.lastIndex = angled ? i + 1 : i;
  return end.test(text) ? {target, next:end.lastIndex} : null;
}

const labelKey = label => label.trim().replace(/\s+/g, ' ').toLowerCase();

/** Yield destinations of Markdown links and images, including used reference definitions. */
export function* reportTargets(markdown) {
  const definitions = new Map();
  const definition = /^ {0,3}\[([^\]\n]+)\]:[ \t]*(?:\n[ \t]*)?(?:<([^>\n]*)>|(\S+))[^\n]*$/gm;
  const body = prose(markdown).replace(definition, (_, label, angled, bare) => {
    const key = labelKey(label);
    if (!definitions.has(key)) definitions.set(key, angled ?? bare);
    return '';
  });
  const opens = [];
  for (let i = 0; i < body.length; i++) {
    if (body[i] === '\\') { i++; continue; }
    if (body[i] === '[') opens.push(i);
    if (body[i] !== ']' || !opens.length) continue;
    const open = opens.pop();
    if (body[i + 1] === '(') {
      const link = inlineLink(body, i + 1);
      if (link) {
        yield link.target;
        i = link.next - 1;
        continue;
      }
    }
    if (!definitions.size) continue;
    const reference = /\[([^\][\n]*)\]/y;
    reference.lastIndex = i + 1;
    const match = reference.exec(body);
    const key = labelKey(match?.[1] || body.slice(open + 1, i));
    if (definitions.has(key)) {
      yield definitions.get(key);
      if (match) i = reference.lastIndex - 1;
    }
  }
}
