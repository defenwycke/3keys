// Builds ONE self-contained offline file: dist/paper-vault.html
// Unminified on purpose, so anyone can read what it does. Prints its SHA-256.
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';

const out = await build({
  entryPoints: ['web/app.js'],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  minify: false,
  legalComments: 'inline',
  write: false,
});
let js = out.outputFiles[0].text;
if (/<\/script/i.test(js)) throw new Error('bundle contains </script');
const css = readFileSync('web/style.css', 'utf8');
const hash = 'sha256-' + createHash('sha256').update(js).digest('base64');
const html = readFileSync('web/index.html', 'utf8')
  .replace('%%SCRIPT_HASH%%', hash)
  .replace('%%CSS%%', () => css)
  .replace('%%JS%%', () => js);
mkdirSync('dist', { recursive: true });
writeFileSync('dist/paper-vault.html', html);
const fileHash = createHash('sha256').update(html).digest('hex');
console.log(`dist/paper-vault.html  ${(html.length / 1024).toFixed(0)} KB`);
console.log(`sha256 ${fileHash}`);
