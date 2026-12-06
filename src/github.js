import { runProcess } from './proc.js';
import { assertTaskRef } from './git.js';

const fields = 'number,title,body,labels,author';
export class GhError extends Error {}

/** @typedef {{author:string, body:string, createdAt:string}} IssueComment */
/**
 * @typedef {object} Issue
 * @property {number} number
 * @property {string} title
 * @property {string} body
 * @property {string[]} labels
 * @property {string} author
 * @property {IssueComment[]} comments
 * @property {string} [createdAt]
 * @property {string} [updatedAt]
 * @property {string} [state]
 */

/** @returns {Issue} */
function normalize(issue) {
  return { ...issue, author: issue.author?.login ?? '', labels: issue.labels.map(l => l.name),
    comments: (issue.comments ?? []).map(({ author, body, createdAt }) => ({ author: author?.login ?? '', body, createdAt })) };
}

/** GitHub port; multiline bodies travel exclusively over stdin. */
export class GhCli {
  constructor({ repo, ghCommand = 'gh', run = runProcess }) {
    Object.assign(this, { repo, ghCommand, run });
  }

  async call(args, body) {
    const { code, stdout, stderr } = await this.run(this.ghCommand, args, body === undefined ? {} : { input: body });
    if (code !== 0) throw new GhError(stderr.trim() || 'gh exit ' + code);
    return stdout.trim();
  }

  login() {
    this.user ??= this.call(['api', 'user', '--jq', '.login']).then(login => {
      if (!login) throw new GhError('Missing authenticated GitHub login');
      return login;
    }).catch(err => { this.user = null; throw err; });
    return this.user;
  }
  async listIssues({ label, state = 'open' }) {
    const raw = await this.call(['issue', 'list', '-R', this.repo, '--state', state, ...(label ? ['--label', label] : []),
      '--limit', '200', '--json', fields + ',createdAt,updatedAt']);
    return JSON.parse(raw).map(normalize);
  }
  async getIssue(number) {
    return normalize(JSON.parse(await this.call(['issue', 'view', String(number), '-R', this.repo,
      '--json', fields + ',comments,state,createdAt'])));
  }
  comment(number, body) {
    return this.call(['issue', 'comment', String(number), '-R', this.repo, '--body-file', '-'], body.slice(0, 60000));
  }
  setIssueBody(number, body) {
    return this.call(['issue','edit',String(number),'-R',this.repo,'--body-file','-'],body);
  }
  async setLabels(number, { add = [], remove = [] }) {
    if (!add.length && !remove.length) return;
    await this.call(['issue', 'edit', String(number), '-R', this.repo,
      ...add.flatMap(l => ['--add-label', l]), ...remove.flatMap(l => ['--remove-label', l])]);
  }
  async createIssue({ title, body, labels }) {
    const url = await this.call(['issue', 'create', '-R', this.repo, '--title', title, '--body-file', '-',
      ...labels.flatMap(l => ['--label', l])], body);
    const match = /\/issues\/(\d+)$/.exec(url);
    if (!match) throw new GhError('Unexpected issue URL: ' + url);
    return Number(match[1]);
  }
  async closeIssue(number, comment) {
    if (comment) await this.comment(number, comment);
    await this.call(['issue', 'close', String(number), '-R', this.repo]);
  }
  deleteIssue(number) {
    return this.call(['issue', 'delete', String(number), '-R', this.repo, '--yes']);
  }
  async ensureLabels(defs) {
    for (const { name, color, description } of defs) {
      await this.call(['label', 'create', name, '--color', color, '--description', description, '--force', '-R', this.repo]);
    }
  }
  async prInfo(branch) {
    try {
      return JSON.parse(await this.call(['pr', 'view', branch, '-R', this.repo, '--json', 'state,url']));
    } catch (err) {
      if (err instanceof GhError && /no pull requests? found/i.test(err.message)) return null;
      throw err;
    }
  }
  async prState(branch) { return (await this.prInfo(branch))?.state ?? null; }
  async openPrUrl(branch) {
    const pr = await this.prInfo(branch);
    return pr?.state === 'OPEN' ? pr.url : null;
  }
  createPR({ branch, title, body }) {
    return this.call(['pr', 'create', '-R', this.repo, '--head', branch, '--title', title, '--body-file', '-'], body);
  }
  mergePR(branch) {
    assertTaskRef(branch);
    return this.call(['pr','merge',branch,'-R',this.repo,'--squash','--delete-branch']);
  }
}

/** An independently opened PR can win the race between lookup and creation. */
export async function ensureDeliveryPR(gh, pr) {
  const existing = await gh.openPrUrl(pr.branch);
  if (existing) return existing;
  try { return await gh.createPR(pr); }
  catch (err) {
    const concurrent = await gh.openPrUrl(pr.branch).catch(() => null);
    if (concurrent) return concurrent;
    throw err;
  }
}
