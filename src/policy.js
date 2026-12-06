/** Apply the owner's local prefilter before sending any text to a provider. */
export function checkPolicy(text, { policy }) {
  if (text.length > policy.maxTaskChars) return { ok: false, reason: 'Zadanie je príliš dlhé.' };
  const pattern = policy.blockedPatterns.find(p => new RegExp(p, 'is').test(text));
  return pattern ? { ok: false, reason: 'Zakázaný vzor: ' + pattern } : { ok: true, reason: '' };
}
