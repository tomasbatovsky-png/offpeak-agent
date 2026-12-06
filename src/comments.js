export const marker = kind => '<!-- offpeak:' + kind + ' -->';

/** Return a comparable body only for a marked comment by the authenticated owner. */
export function trustedBody(comment, login) {
  if (!login || comment.author !== login || !/^<!-- (?:offpeak|sparework):/.test(comment.body)) return null;
  return comment.body.replaceAll('<!-- sparework:', '<!-- offpeak:');
}
