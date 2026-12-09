// Dice-only words, checked against an independent BIP39 implementation in Python (hashlib only),
// the official BIP39 english word list hash, and official BIP39 test vectors.
import { execFileSync } from 'node:child_process';
import { entropyToMnemonic } from '@scure/bip39';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import * as V from '../src/vault.js';

let failures = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`); if (!ok) failures++; };

// The english list from github.com/bitcoin/bips/blob/master/bip-0039/english.txt
const listHash = bytesToHex(sha256(utf8ToBytes(V.wordlist.join('\n') + '\n')));
check('word list is the official BIP39 english list', listHash === '2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda', listHash.slice(0, 16));

// Official BIP39 vectors (entropy -> words).
const VECTORS = [
  ['00000000000000000000000000000000', 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'],
  ['7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f', 'legal winner thank year wave sausage worth useful legal winner thank yellow'],
  ['80808080808080808080808080808080', 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above'],
  ['ffffffffffffffffffffffffffffffff', 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong'],
];
check('official BIP39 vectors', VECTORS.every(([e, w]) => entropyToMnemonic(Buffer.from(e, 'hex'), V.wordlist) === w));

// Independent: Python's hashlib + a from-scratch BIP39 (11-bit groups + 4-bit checksum).
const PY = `
import hashlib, sys
words = open(sys.argv[1]).read().split()
for rolls in sys.argv[2:]:
    e = hashlib.sha256(rolls.encode()).digest()[:16]
    bits = bin(int.from_bytes(e, 'big'))[2:].zfill(128) + bin(hashlib.sha256(e).digest()[0] >> 4)[2:].zfill(4)
    print(' '.join(words[int(bits[i:i+11], 2)] for i in range(0, 132, 11)))
`;
const listFile = `${process.env.TMPDIR || '/tmp'}/pv-english-${process.pid}.txt`;
(await import('node:fs')).writeFileSync(listFile, V.wordlist.join('\n') + '\n');
const rolls = Array.from({ length: 40 }, (_, i) => Array.from({ length: 50 + (i % 60) }, () => 1 + Math.floor(Math.random() * 6)).join(''));
rolls.push('1'.repeat(50), '6'.repeat(99));
const py = execFileSync('python3', ['-c', PY, listFile, ...rolls], { encoding: 'utf8' }).trim().split('\n');
(await import('node:fs')).rmSync(listFile);
const same = rolls.filter((r, i) => V.diceOnlyMnemonic(r) === py[i]).length;
check('dice-only words match an independent Python BIP39', same === rolls.length, `${same}/${rolls.length} roll strings`);

let refused = 0;
for (const bad of ['1'.repeat(49), '1234567'.repeat(10), '']) { try { V.diceOnlyMnemonic(bad); } catch { refused++; } }
check('too few rolls or non-dice digits are refused', refused === 3);

// Dice check: fair rolls (from the OS random generator) rarely trip it; clearly bad rolls always do.
const { randomInt } = await import('node:crypto');
const fair = (n) => Array.from({ length: n }, () => 1 + randomInt(6)).join('');
let alarms = 0;
for (let i = 0; i < 2000; i++) if (V.diceCheck(fair(50 + (i % 51))).ok === false) alarms++;
check('dice check: false alarms on fair dice under 2%', alarms < 40, `${alarms}/2000`);
const bad = {
  'one face only': '1'.repeat(50),
  'counting 123456': '123456'.repeat(9),
  'counting up and down': '1234565432'.repeat(5),
  'a face missing': fair(200).replace(/6/g, '5').slice(0, 60),
  'lopsided (half sixes)': Array.from({ length: 60 }, (_, i) => (i % 2 ? '6' : String(1 + (i % 5)))).join(''),
  'a run of 8': fair(42).replace(/(.)/, '44444444'),
};
for (const [name, r] of Object.entries(bad)) {
  const c = V.diceCheck(r);
  check(`dice check flags ${name}`, c.ok === false, c.problems.join('; '));
}
check('dice check waits for 30 rolls before judging', V.diceCheck('111111').ok === null);

// ---- key checks from the adversarial review (08.12)
{
  const { HDKey } = await import('@scure/bip32');
  const ks = [1, 2, 3].map(() => V.keyFromMnemonic(V.newMnemonic(), '', 'regtest'));
  const a = ks[1].account;
  const clone = new HDKey({ versions: V.NETWORKS.regtest.versions, depth: a.depth, index: a.index, parentFingerprint: (a.parentFingerprint ^ 1) >>> 0, chainCode: a.chainCode, publicKey: a.publicKey });
  const twin = { ...ks[1], xpub: clone.publicExtendedKey, account: clone, origin: ks[0].origin };
  let e1 = '';
  try { V.walletMap([twin, ks[1], ks[2]]); } catch (e) { e1 = e.message; }
  check('the same key twice in another encoding is refused', /twice/.test(e1), e1);
  const good = V.walletMap(ks);
  const priv = ks[0].master.derive("m/48'/1'/0'/2'").privateExtendedKey;
  const withPriv = V.descsumCreate(good.slice(0, good.indexOf('#')).replace(ks[0].xpub, priv));
  let e2 = '';
  try { V.parseWalletMap(withPriv, 'regtest'); } catch (e) { e2 = e.message; }
  check('a wallet map holding a private key is refused', /PRIVATE/.test(e2), e2);
  const pp = V.newPassphrase();
  check('generated passphrases are 6 words', pp.split('-').length === 6 && pp.split('-').every((w) => V.wordlist.includes(w)), pp);
}

// RNG self-test: a real CSPRNG passes; stuck or repeating output fails closed (no weak passphrase slips out).
{
  check('rngHealth passes on a real CSPRNG', V.rngHealth().ok === true);
  check('secureRandom returns the requested length', V.secureRandom(12).length === 12);
  const real = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  const stub = (fill) => Object.defineProperty(globalThis, 'crypto', { value: { getRandomValues: (a) => { fill(a); return a; } }, configurable: true });
  try {
    stub((a) => a.fill(0)); // a stuck generator: every byte the same
    check('rngHealth catches a stuck (constant) generator', V.rngHealth().ok === false);
    let t1 = false; try { V.secureRandom(12); } catch { t1 = true; }
    check('secureRandom refuses a stuck generator', t1);
    let t2 = false; try { V.newPassphrase(); } catch { t2 = true; }
    check('a generated passphrase is refused on a stuck generator (fails closed)', t2);
    stub((a) => { for (let i = 0; i < a.length; i++) a[i] = (i + 1) & 255; }); // varied but identical each draw
    check('rngHealth catches a generator that repeats its output', V.rngHealth().ok === false);
    let t3 = false; try { V.secureRandom(12); } catch { t3 = true; }
    check('secureRandom refuses a repeating generator', t3);
  } finally {
    if (real) Object.defineProperty(globalThis, 'crypto', real); else delete globalThis.crypto;
  }
  check('the real CSPRNG is restored after the stub', V.rngHealth().ok === true);
}

// Own passphrases are used exactly as typed; generated ones open however they are typed.
{
  const w = [V.newMnemonic(''), V.newMnemonic(''), V.newMnemonic('')];
  const own = 'Ocean Apple Tiger River Moon Sun';
  const gen = V.newPassphrase();
  const keys = [V.keyFromMnemonic(w[0], own, 'testnet'), V.keyFromMnemonic(w[1], gen, 'testnet'), V.keyFromMnemonic(w[2], '', 'testnet')];
  const map = V.walletMap(keys.map((k) => ({ fingerprint: k.fingerprint, origin: k.origin, xpub: k.xpub })));
  check('own passphrase with capitals opens its card exactly as typed', V.findCardKey(map, w[0], own, 'testnet')?.pos === 1);
  check('a generated passphrase opens typed with spaces and capitals', V.findCardKey(map, w[1], gen.toUpperCase().replace(/-/g, ' '), 'testnet')?.pos === 2);
  check('a wrong passphrase opens nothing', V.findCardKey(map, w[1], 'nope', 'testnet') === null);
}
// Sweep size follows the destination's real output script.
check('sweep size: P2PKH destination counted at 34 bytes (25-byte script)', V.sweepVsize(1, 25) === 151 && V.sweepVsize(1, true) === 160 && V.sweepVsize(1, false) === 148);
// Animated QR parts carry the code's id: parts of two codes never mix, and the whole is checked.
{
  const { qrParts, partCollector } = await import('../web/qrpass.js');
  const a = qrParts('A'.repeat(2500)), b = qrParts('B'.repeat(2500));
  const col = partCollector();
  col(a[0]); col(b[1]); col(a[1]);
  const r = col(a[2]);
  check('animated QR: a part of another code restarts collection instead of mixing', !r?.done);
  const col2 = partCollector();
  let out;
  for (const p of a) out = col2(p);
  check('animated QR: all parts of one code join back to it', out?.done === 'A'.repeat(2500));
  const col3 = partCollector();
  col3(a[0]); col3(a[1]);
  const bad = a[2].replace(/A$/, 'X');
  check('animated QR: a misread part fails the checksum', !col3(bad)?.done);
}

// Round-4 review: the combine card is bounded, and Raise fee works from the signed transaction.
{
  const btc = await import('@scure/btc-signer');
  const { hexToBytes } = await import('@noble/hashes/utils.js');
  const net = 'testnet';
  const ws = [0, 1, 2].map(() => V.newMnemonic(''));
  const keys = ws.map((w) => V.keyFromMnemonic(w, '', net));
  const map = V.walletMap(keys);
  const addr = V.addresses(map, net, 0, 30);
  // A made-up earlier transaction paying receive cards #3 and #5.
  const prev = new btc.Transaction({ allowUnknownInputs: true });
  prev.addOutputAddress(addr[2].address, 50000n, btc.TEST_NETWORK);
  prev.addOutputAddress(addr[4].address, 70000n, btc.TEST_NETWORK);
  prev.addInput({ txid: hexToBytes('11'.repeat(32)), index: 0, finalScriptSig: new Uint8Array([0x51]) });
  const prevHex = prev.hex;
  const txid = V.rawTxid(prevHex);
  const utxos = [{ txid, vout: 0, index: 2, amount: 50000n }, { txid, vout: 1, index: 4, amount: 70000n }];
  const code = (card, dest = addr[card]?.address) => V.encodeSweepCode({ network: net, wallet: V.walletFingerprint(map), destination: dest, fee: 1000n, lockTime: 100, utxos, txs: { [txid]: prevHex }, toCard: card });
  let ok = true; try { V.decodeSweepCode(code(5)); } catch { ok = false; }
  check('combine into the next card after the deposits is accepted', ok);
  const far = V.addresses(map, net, 5000, 1)[0].address;
  let refused = false; try { V.decodeSweepCode(code(5000, far)); } catch (e) { refused = /too far/.test(e.message); }
  check('combine into a card far beyond the deposits is refused (round 4)', refused);
  // Sign a combine sweep with 2 cards, then rebuild the sweep code from the signed transaction alone.
  const req = V.decodeSweepCode(code(5));
  const built = V.buildSweep(map, net, req.utxos, req.destination, { fee: req.fee, lockTime: req.lockTime });
  let psbt = built.psbt;
  for (const k of [keys[0], keys[2]]) psbt = V.signSweep(psbt, k, map, net);
  const hex = V.finalizeSweep(psbt);
  const again = V.decodeSweepCode(V.sweepCodeFromSigned(hex, map, net, { [txid]: prevHex }));
  check('Raise fee from the signed transaction: same deposits, destination, fee, lock and combine card',
    again.destination === req.destination && again.fee === req.fee && again.lockTime === req.lockTime && again.toCard === 5
    && again.utxos.map((u) => `${u.vout}:${u.index}`).join() === '0:2,1:4', JSON.stringify({ toCard: again.toCard, fee: String(again.fee) }));
  const bumped = V.decodeSweepCode(V.bumpSweepCode(V.sweepCodeFromSigned(hex, map, net, { [txid]: prevHex }), 5).code);
  check('…and its fee can then be raised', bumped.fee > req.fee && bumped.toCard === 5);
  let foreign = false; try { V.sweepCodeFromSigned(hex, V.walletMap([0, 1, 2].map(() => V.keyFromMnemonic(V.newMnemonic(''), '', net))), net, { [txid]: prevHex }); } catch (e) { foreign = /not in this vault/.test(e.message); }
  check('a signed transaction from another vault is refused', foreign);
}

// PSBT in and out: one card per device, and Sparrow-style PSBTs.
{
  const btc = await import('@scure/btc-signer');
  const { hexToBytes, bytesToHex } = await import('@noble/hashes/utils.js');
  const net = 'testnet';
  const keys = [0, 1, 2].map(() => V.keyFromMnemonic(V.newMnemonic(''), '', net));
  const map = V.walletMap(keys);
  const addr = V.addresses(map, net, 0, 10);
  const prev = new btc.Transaction({ allowUnknownInputs: true });
  prev.addOutputAddress(addr[0].address, 80000n, btc.TEST_NETWORK);
  prev.addOutputAddress(addr[3].address, 40000n, btc.TEST_NETWORK);
  prev.addInput({ txid: hexToBytes('22'.repeat(32)), index: 0, finalScriptSig: new Uint8Array([0x51]) });
  const prevHex = prev.hex;
  const txid = V.rawTxid(prevHex);
  const dest = 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx';
  const code = V.encodeSweepCode({ network: net, wallet: V.walletFingerprint(map), destination: dest, fee: 900n, lockTime: 200, utxos: [{ txid, vout: 0, index: 0 }, { txid, vout: 1, index: 3 }], txs: { [txid]: prevHex } });
  const req = V.decodeSweepCode(code);
  const built = V.buildSweep(map, net, req.utxos, req.destination, { fee: req.fee, lockTime: req.lockTime });
  // Device A: card 2 signs, hands on the half-signed PSBT as text.
  const half = V.psbtToBase64(V.signSweep(built.psbt, keys[1], map, net));
  check('half-signed sweep is PSBT text', V.isPsbtText(half));
  // Device B: reads it from its own wallet map, sees Key 2 signed, signs with card 3, finalizes.
  const imp = V.importPsbt(half, map, net);
  check('importing a half-signed sweep: sees Key 2 signed, same destination', JSON.stringify(imp.signedBy) === '[2]' && imp.destination === dest && imp.toCard === undefined, JSON.stringify(imp.signedBy));
  const info = V.describeSweep(imp.psbt, net);
  check('importing: amounts come from the earlier transaction', info.total === 120000n && info.fee === 900n);
  const hex = V.finalizeSweep(V.signSweep(imp.psbt, keys[2], map, net));
  const out = btc.Transaction.fromRaw(hexToBytes(hex));
  check('one card per device: the second device completes the sweep', out.inputsLength === 2 && out.getOutput(0).amount === 119100n);
  // A PSBT without the full earlier transactions is refused (amounts unproven).
  const bare = new btc.Transaction({ lockTime: 200 });
  const p0 = V.decodeSweepCode(code).utxos[0];
  bare.addInput({ txid, index: 0, sequence: V.SWEEP_SEQUENCE, witnessUtxo: { script: p0.script, amount: 80000n } });
  bare.addOutputAddress(dest, 79000n, btc.TEST_NETWORK);
  let refusedBare = false; try { V.importPsbt(bare.toPSBT(), map, net); } catch (e) { refusedBare = /full earlier transactions/.test(e.message); }
  check('a PSBT without the earlier transactions is refused', refusedBare);
  // A PSBT with change (2 outputs) is refused; one spending another vault is refused.
  const two = btc.Transaction.fromPSBT(built.psbt);
  two.addOutputAddress(addr[5].address, 1000n, btc.TEST_NETWORK);
  let refusedTwo = false; try { V.importPsbt(two.toPSBT(), map, net); } catch (e) { refusedTwo = /exactly one/.test(e.message); }
  check('a PSBT with 2 outputs (change) is refused', refusedTwo);
  const other = V.walletMap([0, 1, 2].map(() => V.keyFromMnemonic(V.newMnemonic(''), '', net)));
  let refusedOther = false; try { V.importPsbt(half, other, net); } catch (e) { refusedOther = /not in this vault/.test(e.message); }
  check('a PSBT for another vault is refused', refusedOther);
  // Lied script fields in the PSBT do not matter: they are rebuilt from the wallet map.
  const fake = btc.Transaction.fromPSBT(built.psbt);
  fake.updateInput(0, { bip32Derivation: [[keys[0].master.publicKey, { fingerprint: 1, path: [0] }]] }, true);
  const imp2 = V.importPsbt(fake.toPSBT(), map, net);
  check('wrong key paths in a PSBT are replaced from the wallet map', !!V.signSweep(imp2.psbt, keys[0], map, net));
  // Round-5 review: signatures in a PSBT must be real and SIGHASH_ALL; no date or relative locks; no unsafe destination.
  const refused = (f, re) => { try { f(); return false; } catch (e) { return re.test(e.message); } };
  const halfTx = btc.Transaction.fromPSBT(V.psbtFromBytesOrText(half));
  const forged = btc.Transaction.fromPSBT(V.psbtFromBytesOrText(half));
  const [[pub, sig]] = halfTx.getInput(0).partialSig;
  const bad = Uint8Array.from(sig); bad[10] ^= 1;
  forged.updateInput(0, { partialSig: undefined }, true); forged.updateInput(0, { partialSig: [[pub, bad]] }, true);
  check('a PSBT with a forged signature is refused', refused(() => V.importPsbt(forged.toPSBT(), map, net), /does not check out/));
  const none = btc.Transaction.fromPSBT(V.psbtFromBytesOrText(half));
  const nsig = Uint8Array.from(sig); nsig[nsig.length - 1] = 2;
  none.updateInput(0, { partialSig: undefined }, true); none.updateInput(0, { partialSig: [[pub, nsig]] }, true);
  check('a PSBT signature that is not SIGHASH_ALL is refused', refused(() => V.importPsbt(none.toPSBT(), map, net), /whole transaction/));
  const rel = btc.Transaction.fromPSBT(built.psbt);
  rel.updateInput(0, { sequence: 0xffff }, true);
  check('a PSBT with a relative timelock is refused', refused(() => V.importPsbt(rel.toPSBT(), map, net), /waiting period/));
  check('locks: a date lock is refused', refused(() => V.checkLocks(2, 4102444800, [V.SWEEP_SEQUENCE]), /locked to a date/) && refused(() => V.checkLocks(2, 200, [0xffff]), /waiting period/) && (V.checkLocks(2, 200, [V.SWEEP_SEQUENCE]), true));
  const p2a = V.encodeSweepCode({ network: net, wallet: V.walletFingerprint(map), destination: 'tb1pfees9rn5nz', fee: 900n, lockTime: 200, utxos: [{ txid, vout: 0, index: 0 }], txs: { [txid]: prevHex } });
  check('a sweep to a pay-to-anchor address (anyone can take it) is refused', refused(() => V.decodeSweepCode(p2a), /never pay/));
}

// Audit 08.12: the same public key under another chain code (one card would sign twice), re-serialised xpubs, periodic dice.
{
  const { HDKey } = await import('@scure/bip32');
  const net = 'testnet';
  const ks = [0, 1, 2].map(() => V.keyFromMnemonic(V.newMnemonic(''), '', net));
  const a = ks[0].account;
  const twin = new HDKey({ versions: V.NETWORKS[net].versions, publicKey: a.publicKey, chainCode: new Uint8Array(32).fill(7), depth: 4, index: a.index, parentFingerprint: a.parentFingerprint });
  let refusedTwin = false;
  try { V.walletMap([ks[0], { ...ks[1], xpub: twin.publicExtendedKey }, ks[2]]); } catch (e) { refusedTwin = /twice/.test(e.message); }
  check('a wallet map holding one public key twice (other chain code) is refused', refusedTwin);
  // Same key, other parent fingerprint in the encoding: the card still opens the vault.
  const reser = new HDKey({ versions: V.NETWORKS[net].versions, publicKey: a.publicKey, chainCode: a.chainCode, depth: 4, index: a.index, parentFingerprint: 0x12345678 });
  const map2 = V.walletMap([{ ...ks[0], xpub: reser.publicExtendedKey }, ks[1], ks[2]]);
  check('a re-serialised xpub (other metadata) still matches its card', V.keyPosition(map2, ks[0], net) > 0);
  check('dice check: repeating blocks are flagged', V.diceCheck('142635'.repeat(9)).ok === false && V.diceCheck('615243'.repeat(9) + '1').ok === false);
}

// Quick: one set of rolls, 3 different keys; a broken device RNG (constant output) still gives 3 different keys,
// and the rolls alone then decide them; v0.1.0 mixing is unchanged without extra or tag.
{
  const rolls = '31642526153426612351645234162534162534615243615243';
  const zero = new Uint8Array(16);
  const ks = [0, 1, 2].map((k) => V.newMnemonic(rolls, zero, new Uint8Array(32), `quick/${k}`));
  check('quick: a dead device RNG still gives 3 different keys from one set of rolls', new Set(ks).size === 3);
  const other = V.newMnemonic('31642526153426612351645234162534162534615243615244', zero, new Uint8Array(32), 'quick/0');
  check('quick: with a dead device RNG, one roll changed gives another key', other !== ks[0]);
  check('mixing without extra or tag is unchanged from v0.1.0', V.newMnemonic(rolls, zero) === V.newMnemonic(rolls, zero, new Uint8Array(0), ''));
}

console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
process.exit(failures ? 1 : 0);
