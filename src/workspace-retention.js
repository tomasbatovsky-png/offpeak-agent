import fs from 'node:fs';
import path from 'node:path';
import { taskEntry } from './workspace.js';
import { hubArchivePath } from './hub-task.js';

const finalDelivery = new Set(['settled','accepted','refunded','quarantined']);
const terminal = new Set(['delivered','released','failed','ended','expired',...finalDelivery]);

function checkDirectory(dir) {
  if (path.relative(dir,fs.realpathSync(dir)) || !fs.lstatSync(dir).isDirectory()) throw new Error('Unsafe workspace directory');
}

function unlinkEntry(file) {
  checkDirectory(path.dirname(file));
  fs.unlinkSync(file);
}

/** Unlink nested links themselves. Verify each directory before traversing it. */
function removeDirectory(dir) {
  checkDirectory(dir);
  for (const name of fs.readdirSync(dir)) {
    const child=path.join(dir,name);
    if (path.relative(dir,fs.realpathSync(dir))) throw new Error('Workspace directory changed');
    const stat=fs.lstatSync(child);
    if (stat.isDirectory() && !stat.isSymbolicLink()) removeDirectory(child);
    else unlinkEntry(child);
  }
  checkDirectory(dir);
  fs.rmdirSync(dir);
}

/** Run under the pass lock, before contacting the hub or GitHub. */
export function sweepWorkspaces({cfg,store,now,log,preview}) {
  if (preview || cfg.runner.dryRun) return;
  const ts=+now(),cutoff=ts-cfg.workspace.retentionDays*86400000;
  const leases=Object.entries(store.loadState().hubTasks ?? {});
  const inUse=new Set(leases.filter(([,l])=>!terminal.has(l.status)).map(([,l])=>l.issue));
  for (const [id,lease] of leases) {
    const hasZip=lease.archive && lease.archiveRemovedAt==null;
    if (!terminal.has(lease.status) || !lease.issue || lease.workspaceRemovedAt!=null && !hasZip) continue;
    if (!Number.isSafeInteger(lease.finalAt)) {
      // Earlier runners did not store the time of settlement.
      store.updateState(s=>{s.hubTasks[id].finalAt=ts;});
      continue;
    }
    if (lease.status!=='quarantined' && lease.finalAt>cutoff || inUse.has(lease.issue)) continue;
    const removeZip=hasZip && (finalDelivery.has(lease.status) || lease.finalAt<=cutoff-7*86400000);
    if (lease.workspaceRemovedAt!=null && !removeZip) continue;
    try {
      const dir=taskEntry(cfg.workspace.root,lease.issue);
      if (lease.workspaceRemovedAt==null) {
        const stat=fs.lstatSync(dir,{throwIfNoEntry:false});
        if (stat?.isSymbolicLink()) {
          unlinkEntry(dir);
          log('Removed the workspace link for hub issue #'+lease.issue+'.');
        } else if (stat) removeDirectory(dir);
        store.updateState(s=>{s.hubTasks[id].workspaceRemovedAt=ts;});
      }
      if (removeZip) {
        const file=hubArchivePath(cfg.workspace.root,lease);
        const stat=fs.lstatSync(file,{throwIfNoEntry:false});
        if (stat) unlinkEntry(file);
        store.updateState(s=>{s.hubTasks[id].archiveRemovedAt=ts;});
      }
    } catch {
      log('Could not safely remove retained files for hub issue #'+lease.issue+'. Will retry next pass.');
    }
  }
}
