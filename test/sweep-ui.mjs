// Full sweep through both built pages, against a real Bitcoin Core regtest node:
// online helper finds deposits (its Esplora calls are answered from Core) -> sweep code ->
// offline page rebuilds, shows destination, signs with keys 3 and 1 -> online helper broadcasts -> Core mines it.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import * as V from '../src/vault.js';

const BITCOIND = process.env.BITCOIND || `${process.env.HOME}/dev/projects/bitcoin/build/bin/bitcoind`;
const NET = 'regtest';
const PORT = 19000 + Math.floor(Math.random() * 1000);
const dir = mkdtempSync(join(tmpdir(), 'pv-sweep-'));
let failures = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`); if (!ok) failures++; };

const node = spawn(BITCOIND, ['-regtest', `-datadir=${dir}`, `-rpcport=${PORT}`, `-port=${PORT + 1000}`, '-listen=0',
  '-rpcuser=pv', '-rpcpassword=pv', '-fallbackfee=0.0002', '-printtoconsole=0'], { stdio: 'ignore' });
async function rpc(method, params = [], wallet) {
  const r = await fetch(`http://127.0.0.1:${PORT}/${wallet ? 'wallet/' + wallet : ''}`, {
    method: 'POST', headers: { Authorization: 'Basic ' + Buffer.from('pv:pv').toString('base64') },
    body: JSON.stringify({ jsonrpc: '1.0', id: 1, method, params }),
  });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result;
}

const cache = `${process.env.HOME}/.cache/ms-playwright`;
const shell = readdirSync(cache).filter((d) => d.startsWith('chromium_headless_shell')).sort().pop();
const browser = await chromium.launch({ executablePath: join(cache, shell, 'chrome-headless-shell-linux64', 'chrome-headless-shell') });

try {
  for (let i = 0; ; i++) { try { await rpc('getblockchaininfo'); break; } catch { if (i > 100) throw new Error('no bitcoind'); await new Promise((r) => setTimeout(r, 200)); } }

  const cards = [1, 2, 3].map((n) => ({ words: V.newMnemonic(), pass: `alpha-bravo-charlie-${n}` }));
  const map = V.walletMap(cards.map((c) => V.keyFromMnemonic(c.words, c.pass, NET)));
  const addrs = V.addresses(map, NET, 0, 40).map((a) => a.address);

  await rpc('createwallet', ['miner']);
  await rpc('createwallet', ['receiver']);
  const mineTo = await rpc('getnewaddress', [], 'miner');
  await rpc('generatetoaddress', [101, mineTo]);
  // deposits on card #2, #5 and #23 (batch 2): the helper must keep scanning past batch 1
  for (const [i, amt] of [[1, 0.3], [4, 0.02], [22, 0.7]]) await rpc('sendtoaddress', [addrs[i], amt], 'miner');
  await rpc('generatetoaddress', [1, mineTo]);
  const dest = await rpc('getnewaddress', ['', 'bech32'], 'receiver');

  // ---- online helper: answer its Esplora calls from Core
  const online = await browser.newPage();
  let scanQueue = Promise.resolve(); // Core runs one scantxoutset at a time
  // Throttle like mempool.space: refuse the first try of every 4th address lookup with a 429 and NO CORS header,
  // so the browser sees only a network error. The helper must wait, retry and still find every deposit.
  let lookups = 0, throttled = 0;
  let lie = false; // a hostile server: shrinks every amount and adds a deposit that does not exist
  const refusedOnce = new Set();
  await online.route('http://127.0.0.1:3002/**', async (route) => {
    const url = new URL(route.request().url());
    const parts = url.pathname.split('/').filter(Boolean);
    const json = (o) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(o), headers: { 'access-control-allow-origin': '*' } });
    if (parts[0] === 'fee-estimates') return json({ 6: 1 });
    if (parts[0] === 'blocks' && parts[1] === 'tip') {
      return route.fulfill({ status: 200, contentType: 'text/plain', body: String(await rpc('getblockcount')), headers: { 'access-control-allow-origin': '*' } });
    }
    if (parts[0] === 'tx' && parts[2] === 'hex') {
      return route.fulfill({ status: 200, contentType: 'text/plain', body: (await rpc('gettransaction', [parts[1]], 'miner')).hex, headers: { 'access-control-allow-origin': '*' } });
    }
    if (parts[0] === 'tx' && route.request().method() === 'POST') {
      try { return route.fulfill({ status: 200, body: await rpc('sendrawtransaction', [route.request().postData()]), headers: { 'access-control-allow-origin': '*' } }); }
      catch (e) { return route.fulfill({ status: 400, body: e.message, headers: { 'access-control-allow-origin': '*' } }); }
    }
    if (parts[0] === 'address') {
      if (++lookups % 4 === 0 && !refusedOnce.has(url.pathname)) {
        refusedOnce.add(url.pathname);
        throttled++;
        return route.fulfill({ status: 429, body: 'Too Many Requests' });
      }
      const scan = await (scanQueue = scanQueue.catch(() => {}).then(() => rpc('scantxoutset', ['start', [`addr(${parts[1]})`]])));
      const utxos = scan.unspents.map((u) => ({ txid: u.txid, vout: u.vout, value: lie ? 100 : Math.round(u.amount * 1e8), status: { confirmed: true } }));
      if (lie && utxos.length) utxos.push({ ...utxos[0], vout: 77, value: 5e8 });
      if (parts[2] === 'utxo') return json(utxos);
      return json({ chain_stats: { tx_count: utxos.length }, mempool_stats: { tx_count: 0 } });
    }
    return route.fulfill({ status: 404, body: 'not found' });
  });
  await online.goto('file://' + resolve('dist/3keys-online.html'));
  check('online helper never asks for words', (await online.$$('input[type=password]')).length === 0);
  // A balance link (from the map sheet QR) opens the helper with the map in the URL fragment, pre-filled on Balance.
  const linked = await browser.newPage();
  await linked.goto('file://' + resolve('dist/3keys-online.html') + '#b=' + encodeURIComponent(map));
  await linked.waitForSelector('#map');
  check('balance link pre-fills the map and lands on the Balance tab', (await linked.inputValue('#map')).includes('wsh(sortedmulti') && (await linked.getAttribute('[data-tab=balance]', 'class')) === '');
  await linked.close();
  // The helper opens on the read-only Balance tab: check it shows deposits with no sweep controls.
  await online.selectOption('#net', 'regtest');
  await online.fill('#map', map);
  await online.click('[data-act=find]');
  await online.waitForSelector('text=Card #23', { timeout: 30000 });
  check('Balance tab is read-only: deposits shown, no sweep controls', (await online.$$('.pick')).length === 0);
  // Switch to Prepare sweep for the spend flow; the deposits already found carry over.
  await online.click('[data-act=tab][data-tab=prepare]');
  await online.waitForSelector('text=3 deposits', { timeout: 30000 });
  check('helper finds all 3 deposits, including one on card #23', await online.isVisible('text=Card #23'));
  check('server throttling (429, no CORS header) is waited out and retried', throttled > 0, `${throttled} refused lookups retried`);
  check('every deposit is ticked by default (all worth more than their fee)', (await online.$$eval('.pick', (c) => c.filter((x) => x.checked).length)) === 3);
  const honestTotal = await online.textContent('h2');
  lie = true;
  await online.click('[data-act=restart]');
  await online.click('[data-act=tab][data-tab=prepare]');
  await online.click('[data-act=find]');
  await online.waitForSelector('text=its own transactions do not back up', { timeout: 30000 });
  check('a lying server: amounts come from the transactions, fake deposits are left out and named', (await online.textContent('h2')) === honestTotal && (await online.$$eval('.pick', (c) => c.filter((x) => x.checked).length)) === 3, honestTotal);
  lie = false;
  await online.click('[data-act=restart]');
  await online.click('[data-act=tab][data-tab=prepare]');
  await online.click('[data-act=find]');
  await online.waitForSelector('text=3 deposits', { timeout: 30000 });
  // Combine: the destination is this vault's next unused receive card (#24, after card #23).
  await online.check('input[name=where][value=combine]');
  const combineTo = V.addresses(map, 'regtest', 23, 1)[0].address;
  check('combine goes to the next unused receive card of the vault (#24)', await online.isVisible('text=receive card #24') && (await online.textContent('body')).replace(/\s/g, '').includes(combineTo));
  await online.click('[data-act=make]');
  const ccode = await online.inputValue('#code');
  check('combine sweep code pays the vault itself', ccode.includes(`;to=${combineTo};`));
  await online.click('[data-act=restart]');
  await online.click('[data-act=tab][data-tab=prepare]');
  await online.click('[data-act=find]');
  await online.waitForSelector('text=3 deposits', { timeout: 30000 });
  await online.uncheck('.pick[data-i="1"]');
  check('unticking a deposit leaves it in the vault, and says so', await online.isVisible('text=2 of 3') && await online.isVisible('text=it is not empty afterwards'));
  await online.check('.pick[data-i="1"]');
  await online.fill('#dest', dest);
  await online.click('[data-act=make]');
  const code = await online.inputValue('#code');
  const height = await rpc('getblockcount');
  check('helper writes a sweep code carrying the earlier transactions', code.startsWith('3KSWEEP2;net=regtest') && /;tx=[0-9a-f]+/.test(code), `${code.length} chars`);
  const frames = await online.$eval('.qrpass', (q) => (q.classList.contains('anim') ? Number(q.dataset.n) : 0));
  check('a sweep code too big for one QR is shown as an animated QR', code.length <= 1100 ? frames === 0 : frames === Math.ceil(code.length / 1000), `${frames} frames`);
  check('sweep code locks to the current height (anti-fee-sniping)', code.includes(`;lock=${height};`), `lock=${height}`);

  const offCombine = await browser.newPage();
  await offCombine.goto('file://' + resolve('dist/3keys.html'));
  await offCombine.context().setOffline(true);
  await offCombine.selectOption('#net', 'regtest');
  await offCombine.click('[data-act=startSweep]');
  await offCombine.fill('#map', map);
  await offCombine.fill('#code', ccode);
  await offCombine.click('[data-act=readSweep]');
  check('offline page recognises combining into its own receive card #24', await offCombine.isVisible('text=receive card #24 of this same vault'));
  await offCombine.click('.row [data-act=home]');
  await offCombine.click('[data-act=startSweep]');
  await offCombine.fill('#map', map);
  await offCombine.fill('#code', ccode.replace(';card=23;', ';card=24;'));
  await offCombine.click('[data-act=readSweep]');
  check('a sweep code claiming the wrong card number is refused', await offCombine.isVisible('text=Do not sign it'));
  await offCombine.close();

  // ---- offline page: rebuild, review, sign with two cards
  const offline = await browser.newPage();
  const offlineRequests = [];
  offline.on('request', (r) => { if (!/^(file|data|blob):/.test(r.url())) offlineRequests.push(r.url()); });
  const errors = [];
  offline.on('pageerror', (e) => errors.push(e.message));
  await offline.goto('file://' + resolve('dist/3keys.html'));
  await offline.context().setOffline(true); // the signing device is in airplane mode
  await offline.selectOption('#net', 'regtest');
  await offline.click('[data-act=startSweep]');
  await offline.fill('#map', map);
  await offline.fill('#code', code);
  await offline.click('[data-act=readSweep]');
  const shownDest = (await offline.textContent('.panel.warn .mono[style]')).replace(/\s/g, '');
  check('offline page shows the start and end of the destination, middle hidden', shownDest.startsWith(dest.slice(0, 8)) && shownDest.endsWith(dest.slice(16)) && !shownDest.includes(dest.slice(8, 16)), shownDest);
  check('offline page shows 3 deposits, 1.02 BTC', await offline.isVisible('text=3 deposits, 1.02000000 BTC'));
  await offline.click('[data-act=reviewOk]');
  check('signing waits until characters 9-16 of the address are typed', await offline.isVisible('text=does not match the address above'));
  await offline.fill('#addrpart', 'qqqqqqqq');
  await offline.click('[data-act=reviewOk]');
  check('a different middle of the address is refused', await offline.isVisible('text=does not match the address above'));
  await offline.fill('#addrpart', dest.slice(8, 12).toUpperCase() + ' ' + dest.slice(12, 16)); // grouped by 4, as many wallets show it
  await offline.click('[data-act=reviewOk]');
  const fullDest = (await offline.textContent('.panel .mono[style]')).replace(/\s/g, '');
  check('after the middle is typed, the whole address shows', fullDest === dest, fullDest);

  await offline.fill('#words', cards[2].words);
  await offline.fill('#pass', 'not-the-passphrase');
  await offline.click('[data-act=signKey]');
  check('wrong passphrase refused at signing', await offline.isVisible('text=do not open this vault'));
  await offline.fill('#words', cards[2].words);
  await offline.fill('#pass', cards[2].pass);
  await offline.click('[data-act=signKey]');
  await offline.fill('#words', cards[2].words);
  await offline.fill('#pass', cards[2].pass);
  await offline.click('[data-act=signKey]');
  check('the same card cannot sign twice', await offline.isVisible('text=Key 3 has already signed'));
  await offline.fill('#words', cards[0].words);
  await offline.fill('#pass', cards[0].pass);
  await offline.click('[data-act=signKey]');
  const hex = await offline.inputValue('#hex');
  check('signed by keys 3 and 1', await offline.isVisible('text=Signed by keys 3 and 1'));
  const [accept] = await rpc('testmempoolaccept', [[hex]]);
  check('Core accepts the signed sweep', accept.allowed, accept['reject-reason'] || `vsize ${accept.vsize}`);
  const dec = await rpc('decoderawtransaction', [hex]);
  check('sweep signals RBF and carries the lock', dec.locktime === height && dec.vin.every((i) => i.sequence === 0xfffffffd),
    `locktime ${dec.locktime}, sequence ${dec.vin[0].sequence.toString(16)}`);

  // ---- online helper: broadcast the low-fee sweep, leave it unmined (stuck)
  async function broadcast(h) {
    const txid = (await rpc('decoderawtransaction', [h])).txid;
    await online.click('[data-act=tab][data-tab=broadcast]');
    await online.selectOption('#net', 'regtest');
    await online.fill('#hex', h);
    await online.click('[data-act=send]');
    await online.waitForSelector(`text=${txid}`, { timeout: 15000 });
    return txid;
  }
  const txid1 = await broadcast(hex);
  check('stuck sweep is in the mempool', (await rpc('getrawmempool')).includes(txid1));

  // ---- raise the fee: helper makes a new code from the old one, offline page signs it with keys 2 and 3
  await online.click('[data-act=tab][data-tab=bump]');
  check('Raise fee starts from the earlier sweep code', (await online.inputValue('#oldcode')) === code);
  await online.fill('#bumpfee', '5');
  await online.click('[data-act=bump]');
  const code2 = await online.inputValue('#bumpcode');
  const r1 = V.decodeSweepCode(code), r2 = V.decodeSweepCode(code2);
  check('new code: same deposits, destination and lock, higher fee',
    r2.destination === r1.destination && r2.lockTime === r1.lockTime && r2.fee > r1.fee &&
    r2.utxos.map((u) => u.txid + u.vout).join() === r1.utxos.map((u) => u.txid + u.vout).join(), `fee ${r1.fee} → ${r2.fee} sats`);
  await offline.reload();
  await offline.selectOption('#net', 'regtest');
  await offline.click('[data-act=startSweep]');
  await offline.fill('#map', map);
  await offline.fill('#code', code2);
  await offline.click('[data-act=readSweep]');
  await offline.fill('#addrpart', dest.slice(8, 16));
  await offline.click('[data-act=reviewOk]');
  // One card per device: Key 2 signs here, the half-signed sweep goes to a second offline device for Key 3.
  await offline.fill('#words', cards[1].words);
  await offline.fill('#pass', cards[1].pass);
  await offline.click('[data-act=signKey]');
  await offline.click('[data-act=handOn]');
  const half = await offline.inputValue('#half');
  check('device A: half-signed sweep handed on as a PSBT, Key 2 forgotten', half.startsWith('cHNidP8') && await offline.isVisible('text=This device has forgotten Key 2'));
  const ctxB = await browser.newContext();
  const devB = await ctxB.newPage();
  devB.on('request', (r) => { if (!/^(file|data|blob):/.test(r.url())) offlineRequests.push(r.url()); });
  devB.on('pageerror', (e) => errors.push(e.message));
  await devB.goto('file://' + resolve('dist/3keys.html'));
  await ctxB.setOffline(true);
  await devB.selectOption('#net', 'regtest');
  await devB.click('[data-act=startSweep]');
  await devB.fill('#map', map);
  await devB.fill('#code', half);
  await devB.click('[data-act=readSweep]');
  await devB.fill('#addrpart', dest.slice(8, 16));
  await devB.click('[data-act=reviewOk]');
  check('device B: checks the address again, sees Key 2 already signed', await devB.isVisible('text=Key 2 signed. Now any other key card.') && !(await devB.$('[data-act=handOn]')));
  await devB.fill('#words', cards[1].words);
  await devB.fill('#pass', cards[1].pass);
  await devB.click('[data-act=signKey]');
  check('device B: the card that already signed is refused', await devB.isVisible('text=Key 2 has already signed'));
  await devB.fill('#words', cards[2].words);
  await devB.fill('#pass', cards[2].pass);
  await devB.click('[data-act=signKey]');
  check('raised-fee sweep signed by keys 2 and 3, on two devices', await devB.isVisible('text=Signed by keys 2 and 3'));
  const hex2 = await devB.inputValue('#hex');
  const txid2 = await broadcast(hex2);
  const pool = await rpc('getrawmempool');
  check('replacement accepted: new sweep in, stuck one out', pool.includes(txid2) && !pool.includes(txid1));
  check('offline page made zero network requests', offlineRequests.length === 0, offlineRequests.join(' '));
  check('offline page: no errors', errors.length === 0, errors.join(' | '));

  await rpc('generatetoaddress', [1, mineTo]);
  const got = await rpc('getreceivedbyaddress', [dest, 1], 'receiver');
  const fee = 102000000 - Math.round(got * 1e8);
  check('mined, money arrived at the raised fee', fee === Number(r2.fee), `${got} BTC, fee ${fee} sats`);
  const left = await rpc('scantxoutset', ['start', [{ desc: map, range: 59 }]]);
  check('vault is empty', left.unspents.length === 0);
} catch (e) {
  console.error(e);
  failures++;
} finally {
  await browser.close();
  try { await rpc('stop'); } catch {}
  await new Promise((r) => setTimeout(r, 1500));
  node.kill();
  rmSync(dir, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
process.exit(failures ? 1 : 0);
