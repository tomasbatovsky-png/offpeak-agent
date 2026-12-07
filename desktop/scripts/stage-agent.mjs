// Copy the seller agent into desktop/staging/agent for electron-builder's extraResources, build its dashboard
// page and install its two runtime dependencies there. The packaged app runs this copy with Electron's Node.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const trees = ['src', 'prompts', 'schemas', 'dashboard/src'];
export const files = ['dashboard/build.mjs', 'dashboard/demo/snapshot.json', 'config/offpeak.example.yml', 'package-lock.json',
  'hub/config.example.json',
  ...['pricing', 'catalog', 'ledger', 'leakscan', 'shared', 'archive', 'tokens', 'input', 'previews', 'preview-rules']
    .map(name => 'hub/src/' + name + '.js')];

function copyTree(root, out, dir) {
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const name = dir + '/' + entry.name;
    if (entry.isDirectory()) copyTree(root, out, name);
    else if (entry.isFile()) copyFile(root, out, name);
  }
}
function copyFile(root, out, name) {
  fs.mkdirSync(path.dirname(path.join(out, name)), { recursive: true });
  fs.copyFileSync(path.join(root, name), path.join(out, name), fs.constants.COPYFILE_EXCL);
}

/** Relative module imports and module-relative URLs that point at a missing staged file. */
export function missingImports(dir) {
  const missing = [];
  const modules = /\b(?:from\s*|import\s*(?:\(\s*)?)(['"])(\.{1,2}\/[^'"\n]+)\1/g;
  const urls = /\bnew\s+URL\s*\(\s*(['"])([^'"\n]+)\1\s*,\s*import\.meta\.url\s*\)/g;
  function visit(prefix) {
    for (const entry of fs.readdirSync(path.join(dir, prefix), { withFileTypes: true })) {
      const name = path.posix.join(prefix, entry.name);
      if (entry.isDirectory()) { if (entry.name !== 'node_modules') visit(name); continue; }
      if (!/\.m?js$/.test(name)) continue;
      const source = fs.readFileSync(path.join(dir, name), 'utf8');
      for (const regex of [modules, urls]) for (const [, , target] of source.matchAll(regex)) {
        if (!/\.(?:m?js|json)$/.test(target)) continue;
        if (!fs.existsSync(path.join(dir, path.posix.dirname(name), target))) missing.push(name + ' -> ' + target);
      }
    }
  }
  visit('');
  return missing;
}

/** @param {{root: string, out: string, install?: boolean, log?: Function}} options */
export async function stageAgent({ root, out, install = true, log = console.log }) {
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  for (const tree of trees) copyTree(root, out, tree);
  for (const name of files) copyFile(root, out, name);
  const { version, type, engines, dependencies } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  fs.writeFileSync(path.join(out, 'package.json'), JSON.stringify({ name: 'offpeak-agent', version, private: true, type, engines, dependencies }, null, 2) + '\n');
  const { buildDashboard } = await import(pathToFileURL(path.join(out, 'dashboard/build.mjs')).href);
  if (await buildDashboard({ out: path.join(out, 'dashboard/dist/index.html'), log }) !== 0) throw new Error('Dashboard build failed.');
  const missing = missingImports(out);
  if (missing.length) throw new Error('Missing staged imports:\n' + missing.join('\n'));
  if (install) {
    const npm = process.env.npm_execpath;
    if (!npm || !/\.c?js$/.test(npm)) throw new Error('Run this through npm (npm run build) so npm can be started without a shell.');
    const result = spawnSync(process.execPath, [npm, 'ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'],
      { cwd: out, shell: false, stdio: 'inherit', windowsHide: true });
    if (result.status !== 0) throw new Error('npm ci failed in the staged agent.');
  }
  return out;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const desktop = fileURLToPath(new URL('../', import.meta.url));
  stageAgent({ root: path.resolve(desktop, '..'), out: path.join(desktop, 'staging', 'agent') })
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
