import fs from 'node:fs/promises';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { createSnapshotSource } from './snapshot.js';
import { createActions, launch } from './actions.js';
import { createDashboardServer } from './server.js';

const page = fileURLToPath(new URL('../../dashboard/dist/index.html',import.meta.url));

export async function startDashboard(deps, {port = 4777, open = false, htmlPath = page, token, requirePageToken = false} = {}) {
  let html;
  try { html = await fs.readFile(htmlPath,'utf8'); }
  catch (err) {
    if (err.code !== 'ENOENT') throw err;
    const { buildDashboard } = await import('../../dashboard/build.mjs');
    if (await buildDashboard({out:htmlPath,log:deps.log}) !== 0) throw new Error('Zostavenie dashboardu zlyhalo.');
    html = await fs.readFile(htmlPath,'utf8');
  }
  let settings, getSnapshot, doAction;
  function refresh() {
    const current = deps.reload?.() ?? deps;
    const key = JSON.stringify(current.cfg);
    if (key !== settings) {
      getSnapshot = createSnapshotSource(current);
      doAction = createActions(current, getSnapshot.invalidateIssues);
      settings = key;
    }
  }
  const server = createDashboardServer({html, log:deps.log, ...(token && {token}), requirePageToken,
    getSnapshot:() => { refresh(); return getSnapshot(); },
    doAction:body => { refresh(); return doAction(body); }});
  server.listen(port);
  await once(server,'listening');
  const url = 'http://127.0.0.1:' + server.address().port;
  deps.log(url);
  if (open) {
    try { await launch((deps.platform ?? process.platform) === 'win32' ? 'explorer.exe' : 'xdg-open', [url], deps.spawn); }
    catch (err) { deps.log('Prehliadač sa nepodarilo otvoriť: ' + err.message); }
  }
  return server;
}
