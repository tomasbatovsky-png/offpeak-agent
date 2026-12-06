// Node 22 resolves an explicit test directory through its index in process isolation.
import { readdirSync } from 'node:fs';

const files = readdirSync(new URL('./', import.meta.url), { withFileTypes: true })
  .filter(entry => entry.isFile() && entry.name.endsWith('.test.js'))
  .map(entry => entry.name).sort();
for (const name of files) await import(new URL(name, import.meta.url));
