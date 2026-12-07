// Builds two self-contained files: dist/paper-vault.html (offline, no network at all)
// and dist/paper-vault-online.html (reads the public blockchain; never asks for key words).
// Unminified on purpose, so anyone can read what it does. Prints its SHA-256.
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';

const PAGES = [
  { entry: 'web/app.js', out: 'dist/paper-vault.html', title: 'Paper Vault', connect: "'none'" },
  { entry: 'web/online.js', out: 'dist/paper-vault-online.html', title: 'Paper Vault · online helper',
    connect: 'https: http://127.0.0.1:* http://localhost:*' },
];
mkdirSync('dist', { recursive: true });
for (const page of PAGES) {
const out = await build({
  entryPoints: [page.entry],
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
  .replace('%%CONNECT%%', page.connect)
  .replace('<title>Paper Vault</title>', `<title>${page.title}</title>`)
  .replace('%%CSS%%', () => css)
  .replace('%%JS%%', () => js);
writeFileSync(page.out, html);
const fileHash = createHash('sha256').update(html).digest('hex');
console.log(`${page.out}  ${(html.length / 1024).toFixed(0)} KB  sha256 ${fileHash}`);
}
