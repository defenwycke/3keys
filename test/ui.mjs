// Drives dist/3keys.html in headless Chromium: Create 3 keys -> print preview -> Check cards.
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

await page.goto('file://' + resolve('dist/3keys.html'));
check('page script runs under its own CSP', await page.isVisible('text=A paper vault for your bitcoin'));
const blocked = await page.evaluate(() => fetch('https://example.com').then(() => false, () => true));
check('CSP blocks network access (fetch fails)', blocked);
errors.length = 0; // the blocked probe logs an expected CSP error

const version = JSON.parse((await import('node:fs')).readFileSync('package.json', 'utf8')).version;
check('version shown on the page', (await page.textContent('.brand')).includes(`v${version}`) && await page.isVisible('text=Check this file against SHA256SUMS'), version);
await page.click('[data-act=goAbout]');
check('"How 3keys works" explainer opens from the home screen', await page.isVisible('text=How 3keys works') && await page.isVisible('text=If 3keys disappears'));
await page.click('.row [data-act=home]');
await page.selectOption('#net', 'regtest');
await page.click('[data-act=startCreate]');
check('create starts with a choice: Quick, Extra safe, Printed practice kit', await page.isVisible('[data-act=mode][data-m=quick]') && await page.isVisible('[data-act=mode][data-m=safe]') && await page.isEnabled('[data-act=mode][data-m=printed]'));
await page.click('[data-act=mode][data-m=safe]');
check('online: the dice step refuses to run, airplane mode first', await page.isVisible('text=Turn on airplane mode') && !(await page.$('#rolls')));
await page.context().setOffline(true); // airplane mode: the page carries on by itself
await page.waitForSelector('#rolls');
check('offline: the dice step appears by itself', await page.isVisible('#rolls'));

// One device: make all 3 keys first (dice + passphrase), no words shown yet.
for (let k = 0; k < 3; k++) {
  if (k === 0) {
    await page.fill('#rolls', '0 7 9');
    check('dice: 0, 7 and 9 are removed and the page says why', (await page.inputValue('#rolls')) === '' && (await page.textContent('#rollnote')).includes('a die only shows 1 to 6'));
    for (const v of '316') await page.click(`[data-act=roll][data-v="${v}"]`);
    await page.click('[data-act=unroll]');
    check('dice buttons add rolls, Undo removes the last', (await page.inputValue('#rolls')) === '31' && (await page.textContent('#rollcount')).startsWith('2 /'));
    await page.fill('#rolls', '1'.repeat(50));
    check('dice check: 50 ones are flagged, with the face bars', await page.isVisible('text=This does not look like real dice') && (await page.$$eval('.bars > div', (d) => d.length)) === 6);
    await page.fill('#rolls', '3164252615342661235164523416253416253461524361524361');
    check('dice check: fair-looking rolls pass', await page.isVisible('text=Looks like fair dice'));
    check('the device randomness self-check is shown and passes', await page.isVisible('.rngok'));
    await page.click('#userolls');
    check('the passphrase is chosen before any words are shown', await page.isVisible('.pass') && !(await page.$('.words')) && await page.isVisible('text=Nothing to write yet'));
  } else {
    await page.fill('#rolls', '3164252615342661235164523416253416253461524361524361');
    await page.click('#userolls');
  }
  await page.click('[data-act=keepPass]');
  if (k === 0) check('straight on to Key 2', await page.isVisible('text=Make Key 2 of 3'));
}
check('all 3 keys made: the key cards print next, no words on screen yet', await page.isVisible('text=Your vault exists') && !(await page.$('.words')));
await page.context().setOffline(false);
await page.waitForTimeout(200);
check('printing the key cards is allowed online (no words on screen)', await page.isVisible('text=Your vault exists'));
await page.click('[data-act=printDoc][data-doc=keys]');
const kq = await page.$$eval('#print .kcard', (cs) => cs.map((c) => ({ qr: !!c.querySelector('svg:not(.plogo)'), words: c.querySelectorAll('.lines b').length, text: c.textContent })));
check('key cards: 3, each with the wallet map QR and 12 empty lines', kq.length === 3 && kq.every((c) => c.qr && c.words === 0 && c.text.includes('NOT THE KEY')));
check('extra safe: the passphrase letter prints with the key cards, wallet filled in', /Passphrase letter · wallet [0-9A-F]{8} · copy 1 of 2/.test(await page.textContent('#print')));
const keyCardQr = await scanFirst('#print .kcard svg:not(.plogo)');
const keyIds = await page.$$eval('#print .kcard .foot', (fs) => fs.map((f) => /Key ID (\w{8})/.exec(f.textContent)?.[1]));
check('printing does not leave the pages on screen', !(await page.isVisible('#print .kcard')));
await page.click('[data-act=keysReady]');
check('online: the words refuse to show, airplane mode first', await page.isVisible('text=Turn on airplane mode') && !(await page.$('.words')));
const fpBefore = (await page.textContent('#app')).match(/[0-9A-F]{8}/g);
await page.click('#app [data-act=backToPrint]');
check('Back on that screen returns to printing the same vault, not a new one', await page.isVisible('text=Your vault exists') && (await page.textContent('.fp')).trim().length === 8);
await page.click('[data-act=keysReady]');
await page.context().setOffline(true);
await page.waitForSelector('.words');

const cards = [];
for (let k = 0; k < 3; k++) {
  check(`key card ${k + 1}: the screen names its printed Key ID`, await page.isVisible(`text=Key ID ${keyIds[k]}`), keyIds[k]);
  const words = (await page.$$eval('.words div', (ds) => ds.map((d) => d.lastChild.textContent))).join(' ');
  const pass = (await page.textContent('.pass')).trim();
  await page.check('#wrote');
  if (k === 0) {
    await page.click('[data-act=wroteWords]');
    check('the passphrase must be written in the letter too', await page.isVisible('text=Tick the box once the passphrase is in both copies'));
    await page.check('#wrote');
    check('no typing the words back while creating (the check is its own step)', !(await page.$('input[id^=w]:not([type=checkbox]), textarea#words')));
  }
  await page.check('#wrotepass');
  await page.click('[data-act=wroteWords]');
  cards.push({ words, pass });
}
check('created 3 keys with valid words', cards.every((c) => V.isValidMnemonic(c.words)));
check('vault ready screen', await page.isVisible('text=Your vault is ready'));
const fpShown = (await page.textContent('.fp')).trim();

// The wallet map the page built must equal one rebuilt from the cards outside the page.
const map = V.walletMap(cards.map((c) => V.keyFromMnemonic(c.words, c.pass, 'regtest')));
check('wallet fingerprint matches the cards', fpShown === V.walletFingerprint(map), fpShown);

await page.click('[data-act=goPrint]');
check('key card QR scans to the wallet map', keyCardQr === map);
check('key cards carry the Key IDs of the wallet map, in order', JSON.stringify(keyIds) === JSON.stringify(V.parseWalletMap(map, 'regtest').cosigners.map((c) => c.fingerprint.toString(16).padStart(8, '0'))));
check('print page offers spare key cards with the QR', await page.isVisible('[data-act=printDoc][data-doc=keycards]') && !(await page.$('[data-act=printDoc][data-doc=mapcards]')));
await page.fill('#vname', 'Vault <A>');
await page.click('[data-act=printDoc][data-doc=all]');
const named = await page.textContent('#print');
check('vault name printed next to the fingerprint (escaped)', named.includes(`Vault <A> · ${V.walletFingerprint(map)}`) && !(await page.$('#print a')));
const d = new Date(); const today = `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`;
// The letter was printed blank with the blank key cards and filled in then: the kit must not print a second blank one.
check('kit leaves out the passphrase letter printed at the start, and says to seal that one', !named.includes('Passphrase letter ·') && (await page.textContent('#app')).includes('Seal those'));
await page.click('[data-act=printDoc][data-doc=letter]');
const letter = await page.textContent('#print');
check('the letter alone still prints, with the wallet on it', letter.includes(`Passphrase letter · wallet Vault <A> · ${V.walletFingerprint(map)}`));
check('vault birthday: set-up date on the map sheet and in the recovery guide', named.includes(`Set up on${today}`) && named.includes('When it was made'), today);
check('printed papers say practice coins, and that nobody genuine asks for words', named.includes('PRACTICE COINS ONLY') && named.includes('no support desk'));
check('the passphrase letter prints in 2 copies', letter.includes('copy 1 of 2') && letter.includes('copy 2 of 2'));
await page.click('[data-act=printDoc][data-doc=all]');
check('receive cards are not printed before the check', !(await page.$('#print .rcard')) && await page.isDisabled('[data-act=printDoc][data-doc=receive]'));
await page.click('[data-act=preview]');
const svgs = await page.$$eval('#print svg:not(.plogo):not(.vaultpic):not(.clogo):not(.tlogo)', (s) => s.length);
check('print preview: no wallet map cards (the key cards carry the map), map sheet QR + balance sheet QR + 3 key QRs in the guide, no receive cards yet', svgs === 5 && !(await page.$('#print .kcard')) && !(await page.$('#print .mcard')), `${svgs} QR codes`);
const mq = await scan('#print .mapqr svg');
check('map sheet carries the wallet map QR, for online devices', mq === map, mq.slice(0, 40));
const bq = await scan('#print .balsheet .q svg');
check('check-balance sheet QR opens the helper with the map embedded', bq.includes('/3keys-online.html#b=') && decodeURIComponent(bq.split('#b=')[1]) === map, bq.slice(0, 50));
const guideMap = (await page.textContent('#print .map')).replace(/Key \d ▸/g, '').replace(/\s/g, '');
check('recovery guide prints the same wallet map (key by key, labelled)', guideMap === map, guideMap.slice(0, 60));
check('recovery guide: one QR per key, each scanning to that key only', await (async () => {
  const xs = [...map.matchAll(/\]([1-9A-HJ-NP-Za-km-z]+)\/0\/\*/g)].map((m) => m[1]);
  for (let i = 0; i < 3; i++) if ((await scan(`#print .kq.k${i + 1} svg`)) !== xs[i]) return false;
  return true;
})());

// Scan printed QR codes back: rasterise the SVG in the page, decode in Node.
async function scanFirst(selector) { return scan(selector); }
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

await page.click('[data-act=startCheck]');
check('check starts with an empty wallet map: it must come from the paper', (await page.inputValue('#map')) === '');
await page.fill('#map', map);
await page.click('[data-act=loadMap]');
check('a typed wallet map needs the fingerprint from the printed card', await page.isVisible('text=also type the wallet fingerprint'));
await page.fill('#map', map);
await page.fill('#mapfp', '00000000');
await page.click('[data-act=loadMap]');
check('a wrong fingerprint is refused', await page.isVisible('text=does not match the fingerprint you typed'));
await page.fill('#map', map);
await page.fill('#mapfp', V.walletFingerprint(map).toLowerCase());
await page.click('[data-act=loadMap]');
await page.fill('#words', cards[1].words);
await page.fill('#pass', 'wrong passphrase');
await page.click('[data-act=checkKey]');
check('wrong passphrase is refused', await page.isVisible('text=do not open this vault'));
check('after a wrong passphrase the words stay, ready for the passphrase again', (await page.inputValue('#words')) === cards[1].words && (await page.inputValue('#pass')) === '' && (await page.$eval('.wordpad', (p) => p.dataset.target)) === 'pass');
// On-page word keyboard: enter card 1 by tapping letters only (the phone keyboard is never used).
async function padType(text) {
  for (const word of text.split(/[ -]/)) {
    const field = await page.$eval('.wordpad', (p) => p.dataset.target);
    const id = field === 'words' ? '#words' : '#pass';
    const before = (await page.inputValue(id)).split(/[\s-]+/).filter(Boolean).length;
    for (const c of word) {
      await page.click(`.wordpad [data-wp=key][data-c="${c}"]`);
      if ((await page.inputValue(id)).split(/[\s-]+/).filter(Boolean).length > before) break;
    }
    if ((await page.inputValue(id)).split(/[\s-]+/).filter(Boolean).length === before) await page.click(`.wordpad [data-wp=pick][data-w="${word}"]`);
  }
}
await page.fill('#words', '');
await page.click('.wordpad [data-wp=tab][data-t=words]');
check('word fields never open the phone keyboard', (await page.getAttribute('#words', 'inputmode')) === 'none' && (await page.getAttribute('#pass', 'inputmode')) === 'none');
await page.click('.wordpad [data-wp=key][data-c="q"]');
const qnext = await page.$$eval('.wordpad [data-wp=key]:not([disabled])', (b) => b.map((x) => x.dataset.c).join(''));
check('keyboard only allows letters that lead to a real word (q → u)', qnext === 'u', qnext);
await page.click('.wordpad [data-wp=back]');
for (const c of 'ze') await page.click(`.wordpad [data-wp=key][data-c="${c}"]`);
const zsugg = await page.$$eval('.wordpad [data-wp=pick]', (b) => b.map((x) => x.dataset.w).join(' '));
await page.click('.wordpad [data-wp=key][data-c="b"]');
check('suggestions while several words fit, entered once only one fits (z,e → zebra zero; b → zebra)', zsugg === 'zebra zero' && (await page.inputValue('#words')) === 'zebra', zsugg);
await page.click('.wordpad [data-wp=undo]');
await padType('can car win');
check('words that start many others (can, car, win) can be entered', (await page.inputValue('#words')) === 'can car win');
await page.fill('#words', '');
await page.click('.wordpad [data-wp=tab][data-t=words]');
await padType(cards[0].words);
check('after 12 words the keyboard moves on to the passphrase', (await page.$eval('.wordpad', (p) => p.dataset.target)) === 'pass' && (await page.inputValue('#words')) === cards[0].words);
await padType(cards[0].pass);
check('passphrase entered on the keyboard', (await page.inputValue('#pass')) === cards[0].pass);
await page.click('[data-act=checkKey]');
check('a card entered only on the on-page keyboard checks out', await page.isVisible('text=This is Key 1 of 3'));
for (const n of [2, 3]) {
  await page.fill('#words', cards[n - 1].words.toUpperCase() + '  ');
  await page.fill('#pass', cards[n - 1].pass);
  await page.click('[data-act=checkKey]');
}
check('all three cards verified', await page.isVisible('text=All three cards open this vault'));
await page.click('[data-act=printDoc][data-doc=receive]');
const printed = await page.$$eval('#print .rcard .a', (a) => a.map((x) => x.textContent.replace(/\s/g, '')));
check('after the check: 20 receive cards print, matching the cards', JSON.stringify(printed) === JSON.stringify(V.addresses(map, 'regtest', 0, 20).map((a) => a.address)));
const rq = await scan('#print .rcard svg:not(.plogo)');
check('receive card #1 QR scans to address #1', rq.toLowerCase() === V.addresses(map, 'regtest', 0, 1)[0].address, rq);

// Dice only: the words must come from the rolls alone (COLDCARD / SeedSigner method), for every key.
await page.click('[data-act=home]');
await page.click('[data-act=startCreate]');
await page.click('[data-act=mode][data-m=safe]');
await page.check('#diceonly');
check('dice only: no device-only shortcut, and the device-randomness status is hidden', !(await page.isVisible('[data-act=skipRolls]')) && !(await page.isVisible('.rngok')) && !(await page.isVisible('.rngbad')));
const diceRolls = ['31642526153426612351645234162534162534615243615243', '66666123451234512345123451234512345123451234512345662', '12345612345612345612345612345612345612345612345612'];
for (let k = 0; k < 3; k++) {
  await page.fill('#rolls', diceRolls[k]);
  await page.click('#userolls');
  await page.click('[data-act=keepPass]');
  if (k === 0) {
    check('dice only carries on to the next key', await page.isChecked('#diceonly'));
    // The same rolls again: same words, other passphrase. One card plus the letter could then spend: refused.
    await page.fill('#rolls', diceRolls[0]);
    await page.click('#userolls');
    await page.click('[data-act=keepPass]');
    check('dice only: the same rolls for two keys are refused (same words, whatever the passphrase)', await page.isVisible('text=same words as an earlier one') && await page.isVisible('text=Make Key 2 of 3'));
  }
}
await page.click('[data-act=keysReady]');
check('words only show once the key cards are printed', await page.isVisible('text=Print the 3 key cards first') && !(await page.$('.words')));
await page.click('[data-act=printDoc][data-doc=keys]');
await page.click('[data-act=keysReady]');
for (let k = 0; k < 2; k++) {
  const w = (await page.$$eval('.words div', (ds) => ds.map((d) => d.lastChild.textContent))).join(' ');
  if (k === 0) {
    await page.setViewportSize({ width: 375, height: 800 });
    const out = await page.evaluate(() => [...document.querySelectorAll('#app *')].filter((e) => e.getBoundingClientRect().right > document.documentElement.clientWidth + 1).map((e) => e.tagName).slice(0, 5));
    check('phone width (375px): nothing on the words screen runs off the edge', out.length === 0, out.join(' '));
    await page.setViewportSize({ width: 1280, height: 720 });
  }
  check(`dice only key ${k + 1}: words = SHA-256 of the rolls`, w === V.diceOnlyMnemonic(diceRolls[k]), w.split(' ').slice(0, 3).join(' ') + ' …');
  check(`dice only key ${k + 1}: shows how to check elsewhere`, await page.isVisible('#dicecheck'));
  await page.check('#wrote');
  await page.check('#wrotepass');
  await page.click('[data-act=wroteWords]');
}

// ---- Opened by another page: refuse to run (an opener on the same site could read what is typed).
{
  const [popup] = await Promise.all([page.waitForEvent('popup'), page.evaluate((u) => window.open(u), page.url())]);
  await popup.waitForLoadState();
  check('opened by another page: refuses to run', (await popup.textContent('#app')).includes('opened by another page'));
  await popup.close();
}

// ---- Quick: this device picks the words; no dice, no passphrases.
await page.reload(); // mid-create (Key 3 of the dice-only vault): start over
await page.selectOption('#net', 'regtest');
await page.click('[data-act=startCreate]');
await page.context().setOffline(false);
await page.waitForTimeout(200);
await page.click('[data-act=mode][data-m=quick]');
check('quick: the keys are not made while online', await page.isVisible('text=Turn on airplane mode') && !(await page.isVisible('text=Your vault exists')));
await page.context().setOffline(true);
check('quick: rolls first, the keys are not made before 50 rolls', await page.isDisabled('[data-act=makeQuick]'));
await page.fill('#rolls', '31642526153426612351645234162534162534615243615243');
await page.click('[data-act=makeQuick]');
check('quick: no dice, no passphrases: straight to printing the key cards', await page.isVisible('text=Your vault exists') && !(await page.$('#rolls')));
await page.click('[data-act=printDoc][data-doc=keys]');
check('quick: key cards say "No passphrase", and no letter prints', (await page.textContent('#print .kcard')).includes('No passphrase') && !(await page.textContent('#print')).includes('Passphrase letter'));
await page.click('[data-act=keysReady]');
const quick = [];
for (let k = 0; k < 3; k++) {
  quick.push((await page.$$eval('.words div', (ds) => ds.map((d) => d.lastChild.textContent))).join(' '));
  if (k === 0) check('quick: no passphrase to write', !(await page.$('.pass')) && !(await page.$('#wrotepass')));
  await page.check('#wrote');
  await page.click('[data-act=wroteWords]');
}
check('quick: no passphrase step, vault ready after 3 cards', await page.isVisible('text=Your vault is ready'));
const qmap = V.walletMap(quick.map((w) => V.keyFromMnemonic(w, '', 'regtest')));
check('quick: wallet = the 3 cards with no passphrase', (await page.textContent('.fp')).trim() === V.walletFingerprint(qmap));
await page.click('[data-act=goPrint]');
check('quick: no passphrase letter to print', !(await page.$('[data-act=printDoc][data-doc=letter]')));
await page.click('[data-act=printDoc][data-doc=all]');
check('quick: kit has no passphrase letter', !(await page.textContent('#print')).includes('Passphrase letter'));
await page.click('[data-act=startCheck]');
await page.fill('#map', qmap);
await page.fill('#mapfp', V.walletFingerprint(qmap));
await page.click('[data-act=loadMap]');
check('check: receive addresses stay hidden until all 3 cards pass', !(await page.$('.addr')) && await page.isVisible('text=The receive addresses show once all 3 key cards have passed'));
check('check: the papers can be printed again from the wallet map alone', await page.isVisible('[data-act=reprint][data-doc=guide]'));
await page.click('[data-act=reprint][data-doc=map]');
const remap = await page.textContent('#print');
check('reprinted map sheet of a Quick vault says it has no passphrases', remap.includes('no passphrases') && !remap.includes('passphrase letter'));
await page.fill('#words', quick[2]);
await page.fill('#pass', '');
await page.click('[data-act=checkKey]');
check('quick: a card checks out with the passphrase left empty', await page.isVisible('text=This is Key 3 of 3'));
await page.click('.row [data-act=home]');
await page.click('[data-act=startRefill]');
await page.fill('#map', qmap);
await page.selectOption('#batch', '2');
await page.click('[data-act=printRefill]');
check('refill refuses receive cards for an unchecked vault made here', await page.isVisible('text=have not passed Check yet') && !(await page.$('#print .rcard')));
// Rebuild the wallet map from all 3 cards, entered out of order.
await page.click('.row [data-act=home]');
await page.click('[data-act=startCheck]');
await page.click('[data-act=startRebuild]');
check('rebuild: the network can still be chosen before the first card', await page.isVisible('#net'));
await page.fill('#rfp', V.walletFingerprint(qmap));
await page.click('[data-act=rebuildFp]');
check('rebuild: once the fingerprint is in, the network is fixed (round 4)', !(await page.$('#net')));
// Online, the card screen is blocked, and the network cannot be switched to dodge the block.
await page.context().setOffline(false);
await page.waitForSelector('text=Turn on airplane mode');
check('rebuild online: blocked, and no network picker to switch to another network', !(await page.$('#net')));
await page.context().setOffline(true);
await page.waitForSelector('#words');
for (const n of [2, 0, 1]) { await page.fill('#words', quick[n]); await page.fill('#pass', ''); await page.click('[data-act=rebuildKey]'); }
check('rebuild: 3 cards in any order rebuild the wallet map', await page.isVisible('text=Wallet map rebuilt'));
await page.click('[data-act=goPrint]');
check('rebuild: receive cards unlocked (all 3 cards were needed)', await page.isEnabled('[data-act=printDoc][data-doc=receive]'));

// ---- Printed practice kit: everything made and printed, words and wallet map QR on each key card.
await page.click('[data-act=home]');
await page.selectOption('#net', 'mainnet');
await page.click('[data-act=startCreate]');
check('printed kit: not offered for real bitcoin', !(await page.isEnabled('[data-act=mode][data-m=printed]')));
await page.reload();
await page.selectOption('#net', 'regtest');
await page.click('[data-act=startCreate]');
await page.click('[data-act=mode][data-m=printed]');
check('printed kit: vault ready at once, marked practice', await page.isVisible('text=Your vault is ready') && await page.isVisible('text=Practice kit'));
const pfp = (await page.textContent('.fp')).trim();
await page.click('[data-act=goPrint]');
await page.click('[data-act=preview]');
const pwords = await page.$$eval('#print .kcard', (cs) => cs.map((c) => [...c.querySelectorAll('.lines b')].map((b) => b.textContent).join(' ')));
const pmap = V.walletMap(pwords.map((w) => V.keyFromMnemonic(w, '', 'regtest')));
check('printed kit: 3 key cards with 12 valid words each, matching the wallet', pwords.length === 3 && pwords.every((w) => V.isValidMnemonic(w)) && V.walletFingerprint(pmap) === pfp);
const psvg = await page.$$eval('#print svg:not(.plogo):not(.vaultpic):not(.clogo):not(.tlogo)', (x) => x.length);
check('printed kit: wallet map QR on each key card (+20 receive, +3 key QRs in the guide, +1 map sheet, +1 check-balance sheet), no separate map cards', psvg === 28 && !(await page.$('#print .mcard')), `${psvg} QR codes`);
check('printed kit: key card QR scans to the wallet map', (await scan('#print .kcard svg:not(.plogo)')) === pmap);
check('printed kit: receive cards print without a check (practice only)', (await page.$$eval('#print .rcard', (c) => c.length)) === 20);
await page.click('[data-act=home]');

// ---- each key on its own device: a chain of setup codes across 3 browser contexts (3 "devices").
async function device(net) {
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('request', (r) => { if (!r.url().startsWith('file:') && !r.url().startsWith('data:')) requests.push(r.url()); });
  await p.goto('file://' + resolve('dist/3keys.html'));
  await ctx.setOffline(true);
  if (net) await p.selectOption('#net', net);
  await p.click('a[data-act=goMulti]');
  return p;
}
async function makeKey(p, rolls, ownPass) {
  await p.check('#diceonly');
  await p.fill('#rolls', rolls);
  await p.click('#userolls');
  const w = (await p.$$eval('.words div', (ds) => ds.map((d) => d.lastChild.textContent))).join(' ');
  await p.check('#wrote');
  await p.click('[data-act=wroteWords]');
  let pass = (await p.textContent('.pass')).trim();
  if (ownPass) { await p.click('[data-act=ownPass]'); await p.fill('#ownpass', ownPass); pass = ownPass; }
  await p.click('[data-act=keepPass]');
  return { words: w, pass };
}
const roll50 = () => Array.from({ length: 50 }, () => 1 + Math.floor(Math.random() * 6)).join('');
const multi = [];
const rolls1 = roll50();
let p = await device('regtest');
await p.click('[data-act=startChain]');
multi.push(await makeKey(p, rolls1));
const setup1 = await p.inputValue('#keycode');
await p.context().close();

p = await device(); // network left on mainnet: the setup code must switch it
await p.fill('#setup', setup1);
await p.click('[data-act=continueChain]');
await makeKey(p, rolls1, multi[0].pass); // same rolls + passphrase as device 1 -> same key
check('next device refuses a repeat of an earlier key', await p.isVisible('text=same as an earlier one'));
multi.push(await makeKey(p, roll50()));
const setup2 = await p.inputValue('#keycode');
await p.context().close();

const mk2 = multi.map((m) => V.keyFromMnemonic(m.words, m.pass, 'regtest'));
check('setup codes hold only public parts', setup1 === V.setupCode(mk2.slice(0, 1), 'regtest') && setup2 === V.setupCode(mk2, 'regtest') && !/prv/i.test(setup2));

p = await device();
await p.fill('#setup', setup2);
await p.click('[data-act=continueChain]');
multi.push(await makeKey(p, roll50()));
const mk = multi.map((m) => V.keyFromMnemonic(m.words, m.pass, 'regtest'));
const map3 = V.walletMap(mk);
check('the device that makes Key 3 finishes the vault', (await p.textContent('.fp')).trim() === V.walletFingerprint(map3), V.walletFingerprint(map3));
const comb = p;
await comb.click('[data-act=goPrint]');
await comb.click('[data-act=preview]');
const mapQrs = await comb.$$eval('#print .q svg', (s) => s.length);
check('the kit prints wallet map cards, not key cards', !(await comb.$('#print .kcard')) && (await comb.isVisible('text=Keep with Key card 3')), `${mapQrs} QR codes`);
await comb.click('[data-act=startCheck]');
await comb.fill('#map', map3);
await comb.fill('#mapfp', V.walletFingerprint(map3));
await comb.click('[data-act=loadMap]');
for (const n of [1, 2, 3]) {
  await comb.fill('#words', multi[n - 1].words);
  await comb.fill('#pass', multi[n - 1].pass);
  await comb.click('[data-act=checkKey]');
}
check('every card from the 3 devices opens the vault', await comb.isVisible('text=All three cards open this vault'));

// Fallback: combine 3 separate key codes.
multi.forEach((m, i) => { m.code = V.keyCode(mk[i], i + 1, 'regtest'); });
await comb.click('[data-act=home]');
await comb.click('a[data-act=goMulti]');
await comb.click('[data-act=startCombine]');
await comb.fill('#kc1', multi[0].code);
await comb.fill('#kc2', multi[0].code);
await comb.fill('#kc3', multi[2].code);
await comb.click('[data-act=combine]');
check('combine refuses a code in the wrong box', await comb.isVisible('text=was made as Key 1'));
await comb.fill('#kc2', multi[1].code.replace('3KKEY1;key=2;net=regtest;', '')); // bare [origin]xpub works too
await comb.fill('#kc3', multi[0].code.replace('3KKEY1;key=1;net=regtest;', ''));
await comb.click('[data-act=combine]');
check('combine refuses the same key twice', await comb.isVisible('text=same key as an earlier one'));
await comb.fill('#kc3', multi[2].code);
await comb.click('[data-act=combine]');
check('combined wallet map = map from the 3 cards', (await comb.textContent('.fp')).trim() === V.walletFingerprint(map3));

check('no page errors', errors.length === 0, errors.join(' | '));
check('zero network requests', requests.length === 0, requests.join(' '));
await browser.close();
console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
process.exit(failures ? 1 : 0);
