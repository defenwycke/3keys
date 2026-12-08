// Builds two self-contained files: dist/3keys.html (offline, no network at all)
// and dist/3keys-online.html (reads the public blockchain; never asks for key words).
// Unminified on purpose, so anyone can read what it does. Prints its SHA-256.
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
// THREEKEYS_CHANNEL=next: the development build served at /3keys/next/, with a banner saying it is not a signed release.
const CHANNEL = process.env.THREEKEYS_CHANNEL === 'next' ? 'next' : '';
const OUT = CHANNEL ? 'dist-next' : 'dist';

const PAGES = [
  { entry: 'web/app.js', out: `${OUT}/3keys.html`, title: '3keys', connect: "'none'" },
  { entry: 'web/online.js', out: `${OUT}/3keys-online.html`, title: '3keys · online helper',
    connect: 'https: http://127.0.0.1:* http://localhost:*' },
];
mkdirSync(OUT, { recursive: true });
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
  define: { __VERSION__: JSON.stringify(pkg.version), __CHANNEL__: JSON.stringify(CHANNEL) },
});
let js = out.outputFiles[0].text;
if (/<\/script/i.test(js)) throw new Error('bundle contains </script');
const css = readFileSync('web/style.css', 'utf8');
const hash = 'sha256-' + createHash('sha256').update(js).digest('base64');
const html = readFileSync('web/index.html', 'utf8')
  .replace('%%SCRIPT_HASH%%', hash)
  .replace('%%CONNECT%%', page.connect)
  .replace('<title>3keys</title>', `<title>${page.title}</title>`)
  .replace('%%CSS%%', () => css)
  .replace('%%JS%%', () => js);
writeFileSync(page.out, html);
const fileHash = createHash('sha256').update(html).digest('hex');
console.log(`${page.out}  ${(html.length / 1024).toFixed(0)} KB  sha256 ${fileHash}`);
}
