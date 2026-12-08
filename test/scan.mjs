// QR scanning in the built pages: a fake camera (a video file of a QR code) and a photo upload.
import { chromium } from 'playwright-core';
import { readdirSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import encodeQR from 'qr';
import * as V from '../src/vault.js';

let failures = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`); if (!ok) failures++; };
const cache = `${process.env.HOME}/.cache/ms-playwright`;
const shell = readdirSync(cache).filter((d) => d.startsWith('chromium_headless_shell')).sort().pop();
const exe = join(cache, shell, 'chrome-headless-shell-linux64', 'chrome-headless-shell');
const dir = mkdtempSync(join(tmpdir(), 'pv-scan-'));

// A Y4M video (what Chromium's fake camera plays) showing one QR code, black on white.
function y4m(text, W = 640, H = 480, frames = 10) {
  const m = encodeQR(text, 'raw', { ecc: 'medium' });
  const n = m.length;
  const k = Math.floor((H - 40) / n);
  const x0 = Math.floor((W - n * k) / 2), y0 = Math.floor((H - n * k) / 2);
  const Y = Buffer.alloc(W * H, 235);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (m[r][c]) {
    for (let dy = 0; dy < k; dy++) Y.fill(16, (y0 + r * k + dy) * W + x0 + c * k, (y0 + r * k + dy) * W + x0 + (c + 1) * k);
  }
  const UV = Buffer.alloc((W / 2) * (H / 2) * 2, 128);
  const parts = [Buffer.from(`YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1 C420jpeg\n`)];
  for (let f = 0; f < frames; f++) parts.push(Buffer.from('FRAME\n'), Y, UV);
  return Buffer.concat(parts);
}

// A Y4M video that plays several QR codes in turn (an animated code), each held for a few frames.
function y4mMulti(texts, hold = 4) {
  const one = texts.map((t) => y4m(t, 640, 480, 1));
  const head = one[0].subarray(0, one[0].indexOf(0x0a) + 1);
  const frames = one.map((b) => b.subarray(head.length));
  const out = [head];
  for (let loop = 0; loop < 3; loop++) for (const f of frames) for (let h = 0; h < hold; h++) out.push(f);
  return Buffer.concat(out);
}

const keys = [1, 2].map(() => V.keyFromMnemonic(V.newMnemonic(), 'p', 'regtest'));
const setup = V.setupCode(keys, 'regtest');
const video = join(dir, 'qr.y4m');
writeFileSync(video, y4m(setup));

const browser = await chromium.launch({
  executablePath: exe,
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${video}`],
});
try {
  const errors = [];
  const requests = [];
  const page = await browser.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => { if (!/^(file|data|blob):/.test(r.url())) requests.push(r.url()); });
  await page.goto('file://' + resolve('dist/3keys.html'));
  await page.context().setOffline(true);
  await page.click('a[data-act=goMulti]');
  await page.click('[data-scan=setup]');
  await page.waitForFunction(() => document.getElementById('setup').value.length > 0, null, { timeout: 20000 });
  check('live camera scan fills the setup code (under the page CSP)', (await page.inputValue('#setup')) === setup);
  check('scanner closes after a read and stops the camera', !(await page.$('.scanner')));
  await page.click('[data-act=continueChain]');
  check('scanned setup code continues the vault at Key 3', await page.isVisible('text=Key 3 of 3'));

  // Photo path: a GIF of a QR code, as a phone camera app would hand back a picture.
  const map = V.walletMap([...keys, V.keyFromMnemonic(V.newMnemonic(), 'q', 'regtest')]);
  const gif = join(dir, 'map.gif');
  writeFileSync(gif, Buffer.from(encodeQR(map, 'gif', { scale: 4 })));
  await page.close();
  const page2 = await browser.newPage();
  page2.on('pageerror', (e) => errors.push(e.message));
  page2.on('request', (r) => { if (!/^(file|data|blob):/.test(r.url())) requests.push(r.url()); });
  await page2.goto('file://' + resolve('dist/3keys.html'));
  await page2.click('[data-act=startCheck]');
  await page2.click('[data-scan=map]');
  await page2.setInputFiles('.scanner input[type=file]', gif);
  await page2.waitForFunction(() => document.getElementById('map').value.length > 0, null, { timeout: 15000 });
  check('photo scan fills the wallet map', (await page2.inputValue('#map')) === map);
  check('offline page: no errors, zero network requests', errors.length === 0 && requests.length === 0, errors.join(' | ') + requests.join(' '));

  // Online helper: a hardware wallet's address QR (bitcoin: link, upper case) becomes a plain address.
  const online = await browser.newPage();
  await online.goto('file://' + resolve('dist/3keys-online.html'));
  const addr = V.addresses(map, 'regtest', 0, 1)[0].address;
  const gif2 = join(dir, 'addr.gif');
  writeFileSync(gif2, Buffer.from(encodeQR(`bitcoin:${addr.toUpperCase()}?amount=0`, 'gif', { scale: 4 })));
  await online.evaluate(() => {
    const i = document.createElement('input'); i.id = 'dest'; document.body.appendChild(i);
  });
  await online.evaluate(() => { const b = document.createElement('button'); b.dataset.scan = 'dest'; b.id = 'sb'; document.body.appendChild(b); });
  await online.click('#sb');
  await online.setInputFiles('.scanner input[type=file]', gif2);
  await online.waitForFunction(() => document.getElementById('dest').value.length > 0, null, { timeout: 15000 });
  check('address QR "bitcoin:BCRT1…?amount" becomes the plain lower-case address', (await online.inputValue('#dest')) === addr);
  // Animated code: a long text split into parts; the live scanner collects every part, then fills the field.
  const { qrParts } = await import('../web/qrpass.js');
  const long = 'x'.repeat(10) + Array.from({ length: 2000 }, (_, i) => (i * 7919 % 36).toString(36)).join('');
  const parts = qrParts(long);
  const video2 = join(dir, 'anim.y4m');
  writeFileSync(video2, y4mMulti(parts));
  const b2 = await chromium.launch({ executablePath: exe, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${video2}`] });
  try {
    const p3 = await b2.newPage();
    await p3.goto('file://' + resolve('dist/3keys.html'));
    await p3.click('[data-act=startSweep]');
    await p3.click('[data-scan=code]');
    await p3.waitForFunction(() => document.getElementById('code').value.length > 0, null, { timeout: 30000 });
    check(`animated QR: all ${parts.length} parts collected into the field`, (await p3.inputValue('#code')) === long);
  } finally { await b2.close(); }
} catch (e) {
  console.error(e);
  failures++;
} finally {
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
process.exit(failures ? 1 : 0);
