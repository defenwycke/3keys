// End-to-end proof against a real Bitcoin Core regtest node:
//  1. our wallet map checksum == Core's getdescriptorinfo
//  2. our 20 receive addresses == Core's deriveaddresses
//  3. a wrong passphrase / foreign key is refused
//  4. sweeps signed by keys 1+2 and 2+3 pass Core's testmempoolaccept;
//     keys 1+3 broadcast, get mined, and the destination receives the money.
// Usage: BITCOIND=/path/to/bitcoind node test/e2e.mjs

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as btc from '@scure/btc-signer';
import * as V from '../src/vault.js';

const BITCOIND = process.env.BITCOIND || `${process.env.HOME}/dev/projects/bitcoin/build/bin/bitcoind`;
const NET = 'regtest';
const PORT = 18000 + Math.floor(Math.random() * 1000);
const dir = mkdtempSync(join(tmpdir(), 'pv-regtest-'));

let failures = 0;
function check(name, ok, extra = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failures++;
}

const node = spawn(BITCOIND, [
  '-regtest', `-datadir=${dir}`, `-rpcport=${PORT}`, `-port=${PORT + 1000}`, '-listen=0',
  '-rpcuser=pv', '-rpcpassword=pv', '-fallbackfee=0.0002', '-txindex=0', '-printtoconsole=0',
], { stdio: 'ignore' });

async function rpc(method, params = [], wallet) {
  const url = `http://127.0.0.1:${PORT}/${wallet ? 'wallet/' + wallet : ''}`;
  const r = await fetch(url, {
    method: 'POST',
    headers: { Authorization: 'Basic ' + Buffer.from('pv:pv').toString('base64') },
    body: JSON.stringify({ jsonrpc: '1.0', id: 1, method, params }),
  });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result;
}

async function waitReady() {
  for (let i = 0; i < 100; i++) {
    try { await rpc('getblockchaininfo'); return; } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  throw new Error('bitcoind did not start');
}

try {
  await waitReady();

  // ---- create the vault: 3 keys, each with dice + machine entropy and its own passphrase
  const cards = [1, 2, 3].map((n) => ({
    words: V.newMnemonic('3164252615342661235164523416253416253461524361524361'),
    pass: `copper-lantern-mild-orbit-${n}`,
  }));
  const keys = cards.map((c) => V.keyFromMnemonic(c.words, c.pass, NET));
  const map = V.walletMap(keys);
  console.log('wallet map:', map);
  console.log('wallet fingerprint:', V.walletFingerprint(map));

  const info = await rpc('getdescriptorinfo', [map.slice(0, map.indexOf('#'))]);
  check('descriptor checksum matches Bitcoin Core', map.endsWith('#' + info.checksum), info.checksum);

  const ours = V.addresses(map, NET, 0, 20).map((a) => a.address);
  const core = await rpc('deriveaddresses', [map, [0, 19]]);
  check('20 receive addresses match Bitcoin Core', JSON.stringify(ours) === JSON.stringify(core), ours[0]);

  // ---- refusals
  const wrongPass = V.keyFromMnemonic(cards[1].words, 'wrong-passphrase', NET);
  const stranger = V.keyFromMnemonic(V.newMnemonic(), '', NET);

  // ---- fund receive cards #1, #4, #8
  await rpc('createwallet', ['miner']);
  await rpc('createwallet', ['receiver']);
  const mineTo = await rpc('getnewaddress', [], 'miner');
  await rpc('generatetoaddress', [101, mineTo]);
  const deposits = [[0, 0.5], [3, 0.25], [7, 1.1]];
  for (const [i, amt] of deposits) await rpc('sendtoaddress', [ours[i], amt], 'miner');
  await rpc('generatetoaddress', [1, mineTo]);

  // ---- step 1, prepare (online, no keys): find coins with Core's own scan of the wallet map
  const scan = await rpc('scantxoutset', ['start', [{ desc: map, range: 39 }]]);
  const scriptToIndex = new Map(
    V.addresses(map, NET, 0, 40).map((a) => [
      V.bytesToHex(btc.OutScript.encode(btc.Address(V.NETWORKS[NET].btc).decode(a.address))), a.index]),
  );
  const utxos = scan.unspents.map((u) => ({
    txid: u.txid, vout: u.vout, amount: Math.round(u.amount * 1e8), index: scriptToIndex.get(u.scriptPubKey),
  }));
  check('Core finds all 3 deposits from the wallet map', utxos.length === 3 && utxos.every((u) => u.index !== undefined));

  const dest = await rpc('getnewaddress', [], 'receiver');
  // the full earlier transaction of each deposit goes into the sweep code
  const txs = {};
  for (const u of utxos) txs[u.txid] = (await rpc('gettransaction', [u.txid], 'miner')).hex;
  const fp = V.walletFingerprint(map);
  const code = V.encodeSweepCode({ network: NET, wallet: fp, destination: dest,
    fee: Math.ceil(V.sweepVsize(utxos.length, false) * 2), utxos, txs });
  const req = V.decodeSweepCode(code);
  check('sweep code: amounts are read from the earlier transactions, not from the helper',
    req.utxos.every((u) => utxos.some((x) => x.txid === u.txid && x.vout === u.vout && BigInt(x.amount) === u.amount)));

  // ---- the fee-burning attack (a lying helper): it can no longer state amounts at all. Changing an amount
  // inside an earlier transaction changes that transaction's id, so the signed sweep spends a coin that does not exist.
  {
    const victim = utxos[0];
    const raw = txs[victim.txid];
    const amt = BigInt(victim.amount);
    const le = (v) => { let h = ''; for (let i = 0n; i < 8n; i++) h += ((v >> (8n * i)) & 0xffn).toString(16).padStart(2, '0'); return h; };
    const at = raw.indexOf(le(amt));
    const forged = raw.slice(0, at) + le(amt / 100n) + raw.slice(at + 16);
    const lie = V.encodeSweepCode({ network: NET, wallet: fp, destination: dest, fee: 1000, utxos, txs: { ...txs, [victim.txid]: forged } })
      .replace(raw, forged);
    let hex = null, why = '';
    try {
      const r = V.decodeSweepCode(lie);
      const b = V.buildSweep(map, NET, r.utxos, r.destination, { fee: r.fee });
      hex = V.finalizeSweep(V.signSweep(V.signSweep(b.psbt, keys[0], map, NET), keys[1], map, NET));
    } catch (e) { why = e.message; }
    let rejected = true, reason = why;
    if (hex) { const [res] = await rpc('testmempoolaccept', [[hex]]); rejected = !res.allowed; reason = res['reject-reason']; }
    check('fee-burning attack: a forged amount gives a sweep the network rejects', rejected, reason);
    const wrongCard = V.encodeSweepCode({ network: NET, wallet: fp, destination: dest, fee: 1000,
      utxos: utxos.map((u, i) => (i === 0 ? { ...u, index: u.index + 1 } : u)), txs });
    let refused = '';
    try { const r = V.decodeSweepCode(wrongCard); V.buildSweep(map, NET, r.utxos, r.destination, { fee: r.fee }); } catch (e) { refused = e.message; }
    check('a deposit claimed for the wrong receive card is refused', /does not belong/.test(refused), refused);
    let old = '';
    try { V.decodeSweepCode(code.replace('3KSWEEP2', '3KSWEEP1')); } catch (e) { old = e.message; }
    check('an old-format sweep code (amounts stated by the helper) is refused', /older online helper/.test(old));
    let dup = '';
    try { V.decodeSweepCode(code.replace(';fee=', `;to=${dest};fee=`)); } catch (e) { dup = e.message; }
    check('a sweep code with a repeated field is refused', /repeated field/.test(dup));
    let low = '';
    try { const r = V.decodeSweepCode(code); V.buildSweep(map, NET, r.utxos, r.destination, { fee: 10 }); } catch (e) { low = e.message; }
    check('a fee below 1 sat/vB is refused', /below 1 sat/.test(low));
  }
  check('sweep code round-trips', req.utxos.length === 3 && req.destination === dest, `${code.length} chars`);
  const sweep = V.buildSweep(map, NET, req.utxos, req.destination, { fee: req.fee });
  const shown = V.describeSweep(sweep.psbt, NET);
  check('signer shows one destination, the right amount and fee',
    shown.destination === dest && shown.amount === sweep.amount && shown.fee === sweep.fee,
    `${shown.amount} sats to ${dest}, fee ${shown.fee}`);

  const analyzed = await rpc('analyzepsbt', [Buffer.from(sweep.psbt).toString('base64')]);
  check('Core reads our unsigned sweep PSBT', analyzed.next === 'signer', `next=${analyzed.next}`);

  let refused = 0;
  for (const k of [wrongPass, stranger]) {
    try { V.signSweep(sweep.psbt, k, map, NET); } catch { refused++; }
  }
  check('wrong passphrase and foreign key are refused', refused === 2);

  // ---- step 2, sign (offline): each pair, signing one after the other as separate devices would
  const pairs = [[0, 1], [1, 2], [0, 2]];
  for (const [a, b] of pairs) {
    const once = V.signSweep(sweep.psbt, keys[a], map, NET);
    const twice = V.signSweep(once, keys[b], map, NET);
    const hex = V.finalizeSweep(twice);
    const [res] = await rpc('testmempoolaccept', [[hex]]);
    check(`keys ${a + 1}+${b + 1}: Core accepts the sweep`, res.allowed, res['reject-reason'] || `vsize ${res.vsize}`);
    if (a === 0 && b === 2) {
      await rpc('sendrawtransaction', [hex]);
      await rpc('generatetoaddress', [1, mineTo]);
      const got = await rpc('getreceivedbyaddress', [dest, 1], 'receiver');
      check('sweep mined; destination received the funds', Math.round(got * 1e8) === Number(sweep.amount), `${got} BTC`);
      const after = await rpc('scantxoutset', ['start', [{ desc: map, range: 39 }]]);
      check('vault is empty after the sweep', after.unspents.length === 0);
      check('fee estimate covers the real size', Number(sweep.fee) >= res.vsize * 2, `estimated ${V.sweepVsize(3, false)} vB, real ${res.vsize} vB`);
    }
  }

  // ---- PSBT from another wallet (as Sparrow would make it): Core watches the wallet map, builds the PSBT,
  // 3keys signs it with 2 cards on two "devices" (half-signed PSBT handed on), Core broadcasts.
  await rpc('createwallet', ['watch', true, true, '', false, true]);
  const imp = await rpc('importdescriptors', [[{ desc: map, timestamp: 'now', range: [0, 39], active: false, internal: false }]], 'watch');
  check('Core imports the wallet map as a watch-only wallet', imp.every((r) => r.success), JSON.stringify(imp.map((r) => r.error?.message).filter(Boolean)));
  await rpc('sendtoaddress', [ours[4], 0.3], 'miner');
  await rpc('generatetoaddress', [1, mineTo]);
  const dest2 = await rpc('getnewaddress', [], 'receiver');
  const bal = (await rpc('getbalances', [], 'watch')).watchonly?.trusted ?? (await rpc('getbalances', [], 'watch')).mine.trusted;
  const funded = await rpc('walletcreatefundedpsbt', [[], [{ [dest2]: bal }], 0, { subtractFeeFromOutputs: [0], includeWatching: true, replaceable: true }], 'watch');
  const coreP = await rpc('walletprocesspsbt', [funded.psbt, false, 'ALL', true, true], 'watch');
  let read = null; let why = '';
  try { read = V.importPsbt(coreP.psbt, map, NET); } catch (e) { why = e.message; }
  check('3keys reads a PSBT made by another wallet (Core, like Sparrow)', !!read, why);
  if (read) {
    const half = V.psbtToBase64(V.signSweep(read.psbt, keys[0], map, NET)); // device A: card 1
    const again = V.importPsbt(half, map, NET); // device B
    check('device B sees Key 1 signed', JSON.stringify(again.signedBy) === '[1]');
    const hex2 = V.finalizeSweep(V.signSweep(again.psbt, keys[2], map, NET));
    const [res2] = await rpc('testmempoolaccept', [[hex2]]);
    check('Core accepts it: 2 cards on 2 devices, PSBT from another wallet', res2.allowed, res2['reject-reason'] || '');
    if (res2.allowed) {
      await rpc('sendrawtransaction', [hex2]);
      await rpc('generatetoaddress', [1, mineTo]);
      const got2 = await rpc('getreceivedbyaddress', [dest2, 1], 'receiver');
      check('…mined, and the funds arrived', got2 > 0.29, `${got2} BTC`);
    }
    // 3keys' own half-signed PSBT is accepted by Core for the other signer (Sparrow / hardware wallet route).
    const ana = await rpc('analyzepsbt', [half]);
    check('Core reads a 3keys half-signed PSBT (next: signer)', ana.next === 'signer', ana.next);
  }
} catch (e) {
  console.error(e);
  failures++;
} finally {
  try { await rpc('stop'); } catch {}
  await new Promise((r) => setTimeout(r, 1500));
  node.kill();
  rmSync(dir, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
process.exit(failures ? 1 : 0);
