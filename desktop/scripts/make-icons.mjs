// Regenerate the raster icons in desktop/assets from the geometry in icon-art.mjs (the SVGs show the same mark).
// Usage: npm run icons (from desktop/)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderAssets } from './icon-art.mjs';

const dir = fileURLToPath(new URL('../assets/', import.meta.url));
fs.mkdirSync(dir, { recursive: true });
for (const [name, bytes] of Object.entries(renderAssets())) {
  fs.writeFileSync(path.join(dir, name), bytes);
  console.log(name, bytes.length, 'bytes');
}
