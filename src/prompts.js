import fs from 'node:fs';

/** Perform one substitution pass so placeholders inside customer text remain literal. */
export function render(templateName, vars) {
  if (!['triage', 'plan', 'execute', 'verify', 'revise', 'verify-revision'].includes(templateName)) throw new Error('Unknown template');
  const template = fs.readFileSync(new URL('../prompts/' + templateName + '.md', import.meta.url), 'utf8');
  return template.replace(/{{([A-Z_]+)}}/g, (_, key) => {
    if (!Object.hasOwn(vars, key)) throw new Error('Missing template variable ' + key);
    return vars[key];
  });
}

export function wrapUntrusted(tag, text) {
  if (!/^[a-z][a-z0-9_]*$/.test(tag)) throw new Error('Invalid tag');
  const safe = String(text).replace(new RegExp('</' + tag, 'gi'), match => '<\\/' + match.slice(2));
  return '<' + tag + '>\n' + safe + '\n</' + tag + '>';
}
