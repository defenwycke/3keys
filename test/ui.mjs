// Drives dist/paper-vault.html in headless Chromium: Create 3 keys -> print preview -> Check cards.
// Also proves the page makes zero network requests and that its CSP blocks fetch().
import { chromium } from 'playwright-core';
import { existsSync, readdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import * as V from '../src/vault.js';
import decodeQR from 'qr/decode.js';

const cache = `${process.env.HOME}/.cache/ms-playwright`;
const shell = readdirSync(cache).filter((d) => d.startsWith('chromium_headless_shell')).sort().pop();
const exe = join(cache, shell, 'chrome-headless-shell-linux64', 'chrome-headless-shell');
if (!existsSync(exe)) throw new Error('no headless chromium at ' + exe);

let failures = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`); if (!ok) failures++; };

const browser = await chromium.launch({ executablePath: exe });
const page = await browser.newPage();
const errors = [];
const requests = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('request', (r) => { if (!r.url().startsWith('file:') && !r.url().startsWith('data:')) requests.push(r.url()); });

await page.goto('file://' + resolve('dist/paper-vault.html'));
check('page script runs under its own CSP', await page.isVisible('text=A paper vault for your bitcoin'));
const blocked = await page.evaluate(() => fetch('https://example.com').then(() => false, () => true));
check('CSP blocks network access (fetch fails)', blocked);
errors.length = 0; // the blocked probe logs an expected CSP error

await page.selectOption('#net', 'regtest');
await page.click('[data-act=startCreate]');

const cards = [];
for (let k = 0; k < 3; k++) {
  if (k === 0) {
    await page.fill('#rolls', '3164252615342661235164523416253416253461524361524361');
    await page.click('#userolls');
  } else {
    await page.click('[data-act=skipRolls]');
  }
  const words = (await page.$$eval('.words div', (ds) => ds.map((d) => d.lastChild.textContent))).join(' ');
  await page.check('#wrote');
  await page.click('[data-act=wroteWords]');
  const asked = await page.$$eval('input[id^=w]', (is) => is.map((i) => Number(i.id.slice(1))));
  for (const i of asked) await page.fill('#w' + i, words.split(' ')[i]);
  await page.click('[data-act=confirmWords]');
  const pass = (await page.textContent('.pass')).trim();
  await page.click('[data-act=keepPass]');
  await page.fill('#pc', pass);
  await page.click('[data-act=confirmPass]');
  cards.push({ words, pass });
}
check('created 3 keys with valid words', cards.every((c) => V.isValidMnemonic(c.words)));
check('vault ready screen', await page.isVisible('text=Your vault is ready'));
const fpShown = (await page.textContent('.fp')).trim();

// The wallet map the page built must equal one rebuilt from the cards outside the page.
const map = V.walletMap(cards.map((c) => V.keyFromMnemonic(c.words, c.pass, 'regtest')));
check('wallet fingerprint matches the cards', fpShown === V.walletFingerprint(map), fpShown);

await page.click('[data-act=goPrint]');
await page.click('[data-act=preview]');
const svgs = await page.$$eval('#print svg', (s) => s.length);
check('print preview: 3 key-card QRs + 20 receive QRs', svgs === 23, `${svgs} QR codes`);
const guideMap = (await page.textContent('#print .map')).trim();
check('recovery guide prints the same wallet map', guideMap === map);
const printed = await page.$$eval('#print .rcard .a', (a) => a.map((x) => x.textContent.replace(/\s/g, '')));
check('20 printed receive addresses match the cards', JSON.stringify(printed) === JSON.stringify(V.addresses(map, 'regtest', 0, 20).map((a) => a.address)));

// Scan printed QR codes back: rasterise the SVG in the page, decode in Node.
async function scan(selector) {
  const img = await page.$eval(selector, async (svg) => {
    const s = new XMLSerializer().serializeToString(svg);
    const im = new Image();
    im.src = 'data:image/svg+xml;base64,' + btoa(s);
    await im.decode();
    const size = 600;
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, size, size);
    g.drawImage(im, 40, 40, size - 80, size - 80);
    return { width: size, height: size, data: Array.from(g.getImageData(0, 0, size, size).data) };
  });
  return decodeQR({ width: img.width, height: img.height, data: new Uint8Array(img.data) });
}
check('key card QR scans to the wallet map', (await scan('#print .kcard svg')) === map);
const rq = await scan('#print .rcard svg');
check('receive card #1 QR scans to address #1', rq.toLowerCase() === V.addresses(map, 'regtest', 0, 1)[0].address, rq);

await page.click('[data-act=startCheck]');
await page.click('[data-act=loadMap]');
await page.fill('#words', cards[1].words);
await page.fill('#pass', 'wrong passphrase');
await page.click('[data-act=checkKey]');
check('wrong passphrase is refused', await page.isVisible('text=do not open this vault'));
for (const n of [2, 3, 1]) {
  await page.fill('#words', cards[n - 1].words.toUpperCase() + '  ');
  await page.fill('#pass', cards[n - 1].pass);
  await page.click('[data-act=checkKey]');
}
check('all three cards verified', await page.isVisible('text=All three cards open this vault'));

// Dice only: the words must come from the rolls alone (COLDCARD / SeedSigner method), for every key.
await page.click('[data-act=home]');
await page.click('[data-act=startCreate]');
await page.check('#diceonly');
check('dice only: no "device randomness only" shortcut', !(await page.isVisible('[data-act=skipRolls]')));
const diceRolls = ['31642526153426612351645234162534162534615243615243', '66666123451234512345123451234512345123451234512345662'];
for (let k = 0; k < 2; k++) {
  await page.fill('#rolls', diceRolls[k]);
  await page.click('#userolls');
  const w = (await page.$$eval('.words div', (ds) => ds.map((d) => d.lastChild.textContent))).join(' ');
  check(`dice only key ${k + 1}: words = SHA-256 of the rolls`, w === V.diceOnlyMnemonic(diceRolls[k]), w.split(' ').slice(0, 3).join(' ') + ' …');
  check(`dice only key ${k + 1}: shows how to check elsewhere`, await page.isVisible('#dicecheck'));
  await page.check('#wrote');
  await page.click('[data-act=wroteWords]');
  const asked = await page.$$eval('input[id^=w]', (is) => is.map((i) => Number(i.id.slice(1))));
  for (const i of asked) await page.fill('#w' + i, w.split(' ')[i]);
  await page.click('[data-act=confirmWords]');
  const pass = (await page.textContent('.pass')).trim();
  await page.click('[data-act=keepPass]');
  await page.fill('#pc', pass);
  await page.click('[data-act=confirmPass]');
  if (k === 0) check('dice only carries on to the next key', await page.isChecked('#diceonly'));
}

check('no page errors', errors.length === 0, errors.join(' | '));
check('zero network requests', requests.length === 0, requests.join(' '));
await browser.close();
console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
process.exit(failures ? 1 : 0);
