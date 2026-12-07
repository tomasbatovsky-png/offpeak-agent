import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { assetPixels, decodeIco, decodePng, icoSizes, renderApp, renderAssets } from '../desktop/scripts/icon-art.mjs';

const asset = name => fs.readFileSync(new URL('../desktop/assets/' + name, import.meta.url));

test('every committed raster icon is byte for byte the deterministic generator output', () => {
  const generated = renderAssets();
  assert.deepEqual(Object.keys(generated).sort(), ['icon.ico', 'icon.png', 'tray-2x.png', 'tray.png', 'trayTemplate-2x.png', 'trayTemplate.png']);
  for (const [name, bytes] of Object.entries(generated)) assert.ok(asset(name).equals(bytes), name + ' differs; run npm run icons in desktop/');
});

test('committed PNG icons decode to the pixels drawn from the mark geometry', () => {
  for (const [name, { size, rgba }] of Object.entries(assetPixels())) {
    const decoded = decodePng(asset(name));
    assert.equal(decoded.size, size, name);
    assert.ok(decoded.rgba.equals(rgba()), name);
  }
});

test('the Windows ICO holds every size as a PNG of the same mark', () => {
  const images = decodeIco(asset('icon.ico'));
  assert.deepEqual(images.map(i => i.size), icoSizes);
  for (const { size, png } of images) assert.ok(decodePng(png).rgba.equals(renderApp(size)), String(size));
});

test('tray icons are monochrome: one color, varying only in alpha', () => {
  for (const name of ['tray.png', 'tray-2x.png', 'trayTemplate.png', 'trayTemplate-2x.png']) {
    const { rgba } = decodePng(asset(name));
    const colors = new Set();
    let opaque = 0;
    for (let i = 0; i < rgba.length; i += 4) {
      colors.add(rgba.readUIntBE(i, 3));
      if (rgba[i + 3] > 0) opaque++;
    }
    assert.equal(colors.size, 1, name);
    assert.ok(opaque > rgba.length / 4 / 8, name + ' is nearly empty');
  }
  assert.ok(fs.readFileSync(new URL('../desktop/assets/icon.svg', import.meta.url), 'utf8').includes('<svg'));
});
