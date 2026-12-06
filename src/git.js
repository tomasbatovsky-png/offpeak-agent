import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runProcess } from './proc.js';
import { rejectProviderConfigPath } from './publication.js';

export function assertTaskRef(ref) {
  if (typeof ref !== 'string' || !/^task\/\d+$/.test(ref) || ref.trim() !== ref) throw new Error('Invalid delivery ref');
}

function copyDeliverables(source, dest) {
  fs.cpSync(source, dest, { recursive: true, force: false, errorOnExist: true, filter: file => {
    const stat = fs.lstatSync(file);
    const name = path.basename(file);
    rejectProviderConfigPath(path.relative(source, file));
    if (name.toLowerCase() === '.git') throw new Error('Unexpected .git in deliverables');
    if (!stat.isFile() && !stat.isDirectory()) throw new Error('Unsupported link or special file: ' + file);
    return true;
  } });
}

/** Publish only out/ from an isolated worktree based on origin's default branch. */
export class GitDelivery {
  constructor({ repoDir, run = runProcess }) { Object.assign(this, { repoDir, run }); }

  async publish({ issue, slug, sourceDir, checkOutput }) {
    if (!Number.isSafeInteger(issue.number) || issue.number < 1 || !/^[a-z0-9-]+$/.test(slug)) {
      throw new Error('Invalid delivery name');
    }
    const git = async (args, cwd = this.repoDir) => {
      const result = await this.run('git', args, { cwd });
      if (result.code !== 0) throw new Error(result.stderr || 'git ' + args[0] + ' failed');
      return result.stdout.trim();
    };
    await git(['fetch', 'origin']);
    const ref = await git(['symbolic-ref', 'refs/remotes/origin/HEAD']).catch(() => '');
    const base = ref.match(/^refs\/remotes\/origin\/(.+)$/)?.[1] ?? 'main';
    const branch = 'task/' + issue.number;
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-worktree-'));
    const tree = path.join(temp, 'tree');
    let primaryError;
    try {
      await git(['worktree', 'add', '-B', branch, tree, 'origin/' + base]);
      const parent = path.join(tree, 'deliveries');
      const rel = 'deliveries/' + issue.number + '-' + slug;
      if (fs.lstatSync(parent, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('Linked deliveries directory');
      fs.mkdirSync(parent, { recursive: true });
      if (fs.lstatSync(path.join(tree, rel), { throwIfNoEntry: false })) throw new Error('Delivery path already exists');
      copyDeliverables(sourceDir, path.join(tree, rel));
      checkOutput?.(path.join(tree, rel));
      await git(['add', rel], tree);
      await git(['commit', '-m', 'delivery: #' + issue.number + ' ' + issue.title], tree);
      assertTaskRef(branch);
      await git(['push', '-u', 'origin', branch, '--force-with-lease'], tree);
      return { branch };
    } catch (err) {
      primaryError = err;
      throw err;
    } finally {
      try { await git(['worktree', 'remove', '--force', tree]); }
      catch (err) {
        if (!primaryError) throw err;
        primaryError.message += '\nWorktree cleanup: ' + err.message;
      }
      finally { fs.rmSync(temp, { recursive: true, force: true }); }
    }
  }
}
