import { readFileSync, writeFileSync } from 'node:fs';
import { linkWeb } from './link-web.mjs';

const { bundle, files, sections } = linkWeb(new URL('../web-src/', import.meta.url));
const output = new URL('../visionqc-extension.js', import.meta.url);
if (process.argv.includes('--check')) {
  if (readFileSync(output, 'utf8') !== bundle) throw Error('Stale visionqc-extension.js. Run npm run build:web');
} else {
  writeFileSync(output, bundle);
}
console.log('Web modules:', files, 'sections:', sections);
