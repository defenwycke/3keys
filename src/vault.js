// 3keys core: 2-of-3 P2WSH sortedmulti from three BIP39 keys.
// Standard formats only (BIP39, BIP32, BIP48 script type 2, output descriptors),
// so any descriptor wallet can recover a vault without this code.

import { entropyToMnemonic, mnemonicToSeedSync, validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { HDKey } from '@scure/bip32';
import * as btc from '@scure/btc-signer';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes, utf8ToBytes, concatBytes, randomBytes } from '@noble/hashes/utils.js';
import { base64 } from '@scure/base';
import { secp256k1 } from '@noble/curves/secp256k1.js';

const H = 0x80000000;

export const NETWORKS = {
  mainnet: { btc: btc.NETWORK, coin: 0, versions: { private: 0x0488ade4, public: 0x0488b21e } },
  testnet: { btc: btc.TEST_NETWORK, coin: 1, versions: { private: 0x04358394, public: 0x043587cf } },
  regtest: {
    btc: { bech32: 'bcrt', pubKeyHash: 0x6f, scriptHash: 0xc4, wif: 0xef },
    coin: 1,
    versions: { private: 0x04358394, public: 0x043587cf },
  },
};

// ---------- key creation ----------

// Mix the machine's CSPRNG with the user's dice rolls (a string of 1-6).
// Either source alone is enough for 128 bits; mixing means a broken one is rescued by the other.
// extra: bonus bytes (tap timing, motion sensors), never counted on. tag: keeps keys made from the same rolls apart.
// With neither, the result is exactly as in v0.1.0.
export function mixedEntropy(diceRolls = '', machine = randomBytes(16), extra = new Uint8Array(0), tag = '') {
  if (!/^[1-6]*$/.test(diceRolls)) throw new Error('dice rolls must be digits 1-6');
  const tail = extra.length || tag ? concatBytes(utf8ToBytes('|' + tag + '|'), extra) : new Uint8Array(0);
  return sha256(concatBytes(machine, utf8ToBytes('3keys/dice/v1:' + diceRolls), tail)).slice(0, 16);
}

export function newMnemonic(diceRolls = '', machine, extra, tag) {
  return entropyToMnemonic(mixedEntropy(diceRolls, machine, extra, tag), wordlist);
}

// Dice only: the words come from the rolls alone, so another tool can check them.
// Same method as COLDCARD and SeedSigner: SHA-256 of the rolls as an ASCII string, first 16 bytes = 12 words.
export const MIN_DICE_ONLY_ROLLS = 50; // 50 x log2(6) = 129 bits
export function diceOnlyMnemonic(diceRolls) {
  if (!/^[1-6]+$/.test(diceRolls)) throw new Error('dice rolls must be digits 1-6');
  if (diceRolls.length < MIN_DICE_ONLY_ROLLS) throw new Error(`dice only needs at least ${MIN_DICE_ONLY_ROLLS} rolls`);
  return entropyToMnemonic(sha256(utf8ToBytes(diceRolls)).slice(0, 16), wordlist);
}

// ---------- randomness self-test ----------
// A sound generator never returns a block of identical bytes, and two independent draws are never
// equal (a 32-byte collision is ~2^-256). This catches a stuck or absent device RNG. It is the gross
// failure a self-test can see; a subtly biased generator it cannot, which is why dice are mixed in and,
// as of this version, required for the keys. Returns a result and never throws, so the UI can show status.
const allSame = (x) => x.every((v) => v === x[0]);
const equalBytes = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
export function rngHealth() {
  try {
    const a = randomBytes(32), b = randomBytes(32);
    if (allSame(a) || allSame(b)) return { ok: false, why: 'the device returned a block of identical bytes' };
    if (equalBytes(a, b)) return { ok: false, why: 'two separate draws from the device were identical' };
    return { ok: true };
  } catch {
    return { ok: false, why: 'this device has no secure randomness' };
  }
}

// randomBytes, health-checked on every call: throws (fails closed) rather than hand back stuck output.
// For material with no dice entropy behind it to rescue a bad draw — above all a generated passphrase.
export function secureRandom(n) {
  const a = randomBytes(n), b = randomBytes(n);
  if (allSame(a) || equalBytes(a, b)) throw new Error("this device's randomness failed a health check");
  return a;
}

// ---------- keys -> wallet map ----------

function accountPath(net) {
  return [48 + H, net.coin + H, 0 + H, 2 + H];
}

function cmpBytes(a, b) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}

function fpHex(n) {
  return n.toString(16).padStart(8, '0');
}

// One key = mnemonic + its own passphrase.
export function keyFromMnemonic(mnemonic, passphrase, network = 'mainnet') {
  if (!validateMnemonic(mnemonic, wordlist)) throw new Error('not a valid 12-word key');
  const net = NETWORKS[network];
  const master = HDKey.fromMasterSeed(mnemonicToSeedSync(mnemonic, passphrase), net.versions);
  const account = master.derive(`m/48'/${net.coin}'/0'/2'`);
  return {
    master,
    fingerprint: master.fingerprint,
    origin: `${fpHex(master.fingerprint)}/48h/${net.coin}h/0h/2h`,
    xpub: account.publicExtendedKey,
    account: HDKey.fromExtendedKey(account.publicExtendedKey, net.versions),
  };
}

// The wallet map: a standard descriptor with checksum (receive branch).
export function walletMap(keys) {
  if (keys.length !== 3) throw new Error('need exactly 3 keys');
  const parts = keys.map((k) => `[${k.origin}]${k.xpub}/0/*`).join(',');
  const map = descsumCreate(`wsh(sortedmulti(2,${parts}))`);
  try {
    parseWalletMap(map, /\/48h\/0h\//.test(keys[0].origin) ? 'mainnet' : 'testnet'); // refuses the same key twice, private keys, mixed networks
  } catch (e) { throw new Error(/twice/.test(e.message) ? 'the same key appears twice' : e.message); }
  return map;
}

// Printed on every item so the kit visibly belongs together.
export function walletFingerprint(map) {
  return bytesToHex(sha256(utf8ToBytes(map))).slice(0, 8).toUpperCase();
}

// Two encodings of one key (e.g. a different parent fingerprint) are still the same key: compare the key itself.
// The public key alone: the same key under another chain code would let one card sign twice (one card spends).
export const keyIdentity = (hd) => bytesToHex(hd.publicKey);
// A card's key matches a wallet map entry: same public key and chain code, whatever the serialisation metadata.
const sameAccount = (a, b) => bytesToHex(a.publicKey) === bytesToHex(b.publicKey) && bytesToHex(a.chainCode) === bytesToHex(b.chainCode);

const MAP_RE = /^wsh\(sortedmulti\(2,(.+)\)\)#([a-z0-9]{8})$/;
const KEY_RE = /^\[([0-9a-f]{8})\/48h\/(\d)h\/0h\/2h\]([1-9A-HJ-NP-Za-km-z]+)\/0\/\*$/;

export function parseWalletMap(map, network = 'mainnet') {
  const m = MAP_RE.exec(map);
  if (!m) throw new Error('not a 3keys wallet map');
  if (descsumCreate(map.slice(0, map.indexOf('#'))) !== map) throw new Error('wallet map checksum is wrong');
  const net = NETWORKS[network];
  const cosigners = m[1].split(',').map((s) => {
    const k = KEY_RE.exec(s);
    if (!k) throw new Error('unexpected key in wallet map');
    if (Number(k[2]) !== net.coin) throw new Error('wallet map is for another network');
    const account = HDKey.fromExtendedKey(k[3], net.versions);
    if (account.privateKey) throw new Error('the wallet map holds a PRIVATE key: never share it');
    if (account.depth !== 4) throw new Error('unexpected key depth in wallet map');
    return { fingerprint: parseInt(k[1], 16), account };
  });
  if (cosigners.length !== 3) throw new Error('wallet map must hold 3 keys');
  if (new Set(cosigners.map((c) => keyIdentity(c.account))).size !== 3) throw new Error('wallet map holds the same key twice');
  return { cosigners, network };
}

// ---------- addresses ----------

function payment(parsed, index) {
  const net = NETWORKS[parsed.network];
  const legs = parsed.cosigners.map((c, i) => ({
    pos: i + 1, // Key 1, 2 or 3 of the wallet map
    pubkey: c.account.deriveChild(0).deriveChild(index).publicKey,
    fingerprint: c.fingerprint,
    path: [...accountPath(net), 0, index],
  }));
  const sorted = [...legs].sort((a, b) => cmpBytes(a.pubkey, b.pubkey));
  const p = btc.p2wsh(btc.p2ms(2, sorted.map((l) => l.pubkey)), net.btc);
  return { ...p, legs: sorted };
}

export function addresses(map, network, from, count) {
  const parsed = parseWalletMap(map, network);
  const out = [];
  for (let i = from; i < from + count; i++) out.push({ index: i, address: payment(parsed, i).address });
  return out;
}

// ---------- sweep ----------

// vbytes for a 2-of-3 P2WSH input (~104.5, rounded up for 73-byte signatures) and a single output; conservative.
// dest: the destination's output script length (34 P2WSH/P2TR, 25 P2PKH, 23 P2SH, 22 P2WPKH); true/false = 34/22.
export function sweepVsize(nInputs, dest = 34) {
  const len = dest === true ? 34 : dest === false ? 22 : dest;
  return Math.ceil(10.5 + 106 * nInputs + 9 + len);
}
// What one more deposit adds to a sweep (vbytes).
export const INPUT_VBYTES = 106;

// Every input signals replace-by-fee (BIP125), so a stuck sweep can be re-signed with a higher fee.
// Only holders of 2 key cards can make a replacement, so RBF gives no one else a way in.
export const SWEEP_SEQUENCE = 0xfffffffd;
// nLockTime is a block height (anti-fee-sniping, as Bitcoin Core does): the sweep is valid from block lockTime + 1.
export const MAX_LOCK_HEIGHT = 499999999;

// Step 1 (online, no keys): every funded vault coin -> ONE output to the user's own wallet.
// utxos: [{ txid, vout, amount (sats, bigint|number), index (address index) }]
export function buildSweep(map, network, utxos, destination, { feeRate, fee: fixedFee, lockTime = 0 } = {}) {
  if (!utxos.length) throw new Error('nothing to sweep');
  if (utxos.length > MAX_SWEEP_INPUTS) throw new Error(`too many deposits for one sweep (at most ${MAX_SWEEP_INPUTS})`);
  if (!Number.isInteger(lockTime) || lockTime < 0 || lockTime > MAX_LOCK_HEIGHT) throw new Error('lock must be a block height');
  const parsed = parseWalletMap(map, network);
  const net = NETWORKS[network];
  const tx = new btc.Transaction({ lockTime });
  let total = 0n;
  for (const u of utxos) {
    if (!Number.isInteger(u.index) || u.index < 0 || u.index >= 2 ** 31) throw new Error('bad receive card number');
    const p = payment(parsed, u.index);
    // A deposit read from its own transaction (sweep code v2) must really pay this vault's card #index.
    if (u.script && bytesToHex(u.script) !== bytesToHex(p.script)) throw new Error(`a deposit does not belong to receive card #${u.index + 1} of this vault`);
    const amount = BigInt(u.amount);
    total += amount;
    tx.addInput({
      txid: u.txid,
      index: u.vout,
      sequence: SWEEP_SEQUENCE,
      ...(u.raw ? { nonWitnessUtxo: hexToBytes(u.raw) } : {}),
      witnessUtxo: { script: p.script, amount },
      witnessScript: p.witnessScript,
      bip32Derivation: p.legs.map((l) => [l.pubkey, { fingerprint: l.fingerprint, path: l.path }]),
    });
  }
  const destScript = btc.OutScript.encode(btc.Address(net.btc).decode(destination));
  checkDestination(destScript);
  const fee = fixedFee !== undefined
    ? BigInt(fixedFee)
    : BigInt(Math.ceil(sweepVsize(utxos.length, destScript.length) * feeRate));
  if (fee < BigInt(sweepVsize(utxos.length, destScript.length))) throw new Error('fee below 1 sat/vB: nodes would not relay this sweep');
  if (total - fee < 546n) throw new Error('balance too small to sweep at this fee rate');
  tx.addOutputAddress(destination, total - fee, net.btc);
  return { psbt: tx.toPSBT(), total, fee, amount: total - fee, lockTime };
}

// ---------- sweep code: what the online helper hands to the offline signer ----------
// 3KSWEEP2;net=<network>;wallet=<fp>;to=<address>;fee=<sats>;lock=<height>;in=<t>:<vout>:<index>,...;tx=<rawhex>,...
// Each input names the earlier transaction it comes from (t = position in tx=), carried IN FULL.
// The signer hashes each one to get its txid and reads the amount and script from it, so the helper cannot
// lie about amounts. (Segwit v0 signs only each input's own amount: a helper that lied about amounts in two
// signing sessions could splice the signatures into one sweep that pays the difference as fee.)
// The signer then rebuilds the whole transaction from ITS OWN wallet map: no scripts or keys come from the helper.
// A lie about the lock height can only delay the sweep; 2 cards can sign a new one at any time.

export const MAX_SWEEP_INPUTS = 500; // ~53,000 vB: well inside the 100,000 vB standard limit
// Receive cards the online helper looks through at most. Shared with the signer's combine check.
export const SCAN_LIMIT = 2000;
// A combine may only go to a card close to the deposits it collects: a card far beyond them is one that neither
// 3keys nor a recovery wallet's gap limit (20) would ever look at, and the money would be lost from view.
export const COMBINE_AHEAD = 20;
const HEX_RE = /^(?:[0-9a-f]{2})+$/;

// utxos: [{ txid, vout, index }]; txs: { [txid]: rawHex } for every txid used.
// toCard (optional): when combining, the vault's own receive card (index) the destination is. The signer re-derives
// it from its own wallet map, so a helper cannot pass a foreign address off as the vault's own card.
export function encodeSweepCode({ network, wallet, destination, fee, lockTime = 0, utxos, txs, toCard }) {
  const ids = [...new Set(utxos.map((u) => u.txid))];
  for (const id of ids) if (!txs[id] || !HEX_RE.test(txs[id])) throw new Error('missing earlier transaction ' + id);
  const ins = utxos.map((u) => `${ids.indexOf(u.txid)}:${u.vout}:${u.index}`).join(',');
  const card = Number.isInteger(toCard) && toCard >= 0 ? `;card=${toCard}` : '';
  return `3KSWEEP2;net=${network};wallet=${wallet};to=${destination}${card};fee=${BigInt(fee)};lock=${lockTime};in=${ins};tx=${ids.map((id) => txs[id]).join(',')}`;
}

// txid of a raw transaction (hex): what the deposit's txid must be.
export function inputTxids(hex) {
  const tx = btc.Transaction.fromRaw(hexToBytes(hex), { allowUnknownOutputs: true, disableScriptCheck: true });
  return Array.from({ length: tx.inputsLength }, (_, i) => bytesToHex(tx.getInput(i).txid));
}

export function rawTxid(hex) {
  return btc.Transaction.fromRaw(hexToBytes(hex), { allowUnknownOutputs: true, allowUnknownInputs: true, disableScriptCheck: true, allowLegacyWitnessUtxo: true }).id;
}

// Raise the fee of a sweep that is stuck: same coins, same destination, same lock, higher fee.
// The new fee pays the old fee plus at least 1 sat/vB more (BIP125 replacement rules).
// lockTime: the current height, if known. A lock that was set too far ahead (a lying server) is not carried over.
export function bumpSweepCode(text, feeRate, lockTime) {
  const r = decodeSweepCode(text);
  const net = NETWORKS[r.network];
  const destLen = btc.OutScript.encode(btc.Address(net.btc).decode(r.destination)).length;
  const vsize = sweepVsize(r.utxos.length, destLen);
  let fee = BigInt(Math.ceil(vsize * feeRate));
  const floor = r.fee + BigInt(vsize);
  if (fee < floor) fee = floor;
  const total = r.utxos.reduce((t, u) => t + u.amount, 0n);
  if (total - fee < 546n) throw new Error('balance too small for this fee');
  const lock = Number.isInteger(lockTime) && lockTime > 0 && lockTime <= MAX_LOCK_HEIGHT ? lockTime : r.lockTime;
  return { code: encodeSweepCode({ ...r, fee, lockTime: lock }), oldFee: r.fee, fee, vsize };
}

// Raise fee without the earlier sweep code: rebuild it from the signed sweep, the wallet map and the deposits'
// earlier transactions (fetched online by the helper). Same deposits, destination, lock and combine card. The
// offline signer checks everything again, so nothing here needs to be trusted.
export function sweepCodeFromSigned(signedHex, map, network, prevTxs) {
  const parsed = parseWalletMap(map, network);
  const net = NETWORKS[network];
  const tx = btc.Transaction.fromRaw(hexToBytes(signedHex), { allowUnknownOutputs: true, disableScriptCheck: true });
  if (tx.outputsLength !== 1) throw new Error('that is not a 3keys sweep: it must have exactly one output');
  const want = new Map(); // output script hex → its inputs
  const inputs = [];
  for (let i = 0; i < tx.inputsLength; i++) {
    const inp = tx.getInput(i);
    const txid = bytesToHex(inp.txid);
    const hex = prevTxs[txid];
    if (!hex) throw new Error('missing an earlier transaction');
    const prev = btc.Transaction.fromRaw(hexToBytes(hex), { allowUnknownOutputs: true, allowUnknownInputs: true, disableScriptCheck: true, allowLegacyWitnessUtxo: true });
    if (prev.id !== txid) throw new Error('an earlier transaction does not match its id');
    if (inp.index >= prev.outputsLength) throw new Error("an input points at nothing");
    const out = prev.getOutput(inp.index);
    const u = { txid, vout: inp.index, amount: out.amount, index: -1 };
    inputs.push(u);
    const k = bytesToHex(out.script);
    want.set(k, [...(want.get(k) || []), u]);
  }
  const dest = bytesToHex(tx.getOutput(0).script);
  let toCard;
  let left = inputs.length;
  for (let i = 0; i < SCAN_LIMIT && (left || toCard === undefined); i++) {
    const s = bytesToHex(payment(parsed, i).script);
    for (const u of want.get(s) || []) { u.index = i; left--; }
    if (s === dest) toCard = i;
    if (!left && toCard === undefined && i > Math.max(...inputs.map((u) => u.index)) + COMBINE_AHEAD) break;
  }
  if (left) throw new Error('this sweep spends something that is not in this vault (or beyond its first receive cards)');
  const total = inputs.reduce((t, u) => t + u.amount, 0n);
  const out = tx.getOutput(0);
  const destination = btc.Address(net.btc).encode(btc.OutScript.decode(out.script));
  const txs = Object.fromEntries(inputs.map((u) => [u.txid, prevTxs[u.txid]]));
  return encodeSweepCode({ network, wallet: walletFingerprint(map), destination, fee: total - out.amount, lockTime: tx.lockTime, utxos: inputs, txs, toCard });
}

export function decodeSweepCode(text) {
  const t = text.trim().replace(/\s+/g, '');
  const parts = t.split(';');
  if (parts[0] === '3KSWEEP1') throw new Error('this sweep code is from an older online helper: make a new one with the current helper');
  if (parts[0] !== '3KSWEEP2') throw new Error('not a 3keys sweep code');
  const f = {};
  for (const p of parts.slice(1)) {
    const eq = p.indexOf('=');
    if (eq < 0) throw new Error('sweep code: malformed field');
    const k = p.slice(0, eq);
    if (k in f) throw new Error('sweep code: repeated field ' + k);
    f[k] = p.slice(eq + 1);
  }
  if (!NETWORKS[f.net]) throw new Error('sweep code: unknown network');
  if (!/^[0-9A-F]{8}$/.test(f.wallet || '')) throw new Error('sweep code: bad wallet fingerprint');
  if (!/^\d{1,16}$/.test(f.fee || '')) throw new Error('sweep code: bad fee');
  const lockTime = f.lock === undefined ? 0 : /^\d{1,9}$/.test(f.lock) ? Number(f.lock) : -1;
  if (lockTime < 0 || lockTime > MAX_LOCK_HEIGHT) throw new Error('sweep code: bad lock height');
  const raws = (f.tx || '').split(',').filter(Boolean);
  const txs = {};
  const parsed = raws.map((hex) => {
    if (!HEX_RE.test(hex)) throw new Error('sweep code: bad earlier transaction');
    let tx;
    try { tx = btc.Transaction.fromRaw(hexToBytes(hex), { allowUnknownOutputs: true, allowUnknownInputs: true, disableScriptCheck: true, allowLegacyWitnessUtxo: true }); } catch { throw new Error('sweep code: damaged earlier transaction'); }
    txs[tx.id] = hex;
    return tx;
  });
  const utxos = (f.in || '').split(',').filter(Boolean).map((s) => {
    const m = /^(\d{1,4}):(\d{1,6}):(\d{1,10})$/.exec(s);
    if (!m) throw new Error('sweep code: bad input');
    const tx = parsed[Number(m[1])];
    const vout = Number(m[2]);
    if (!tx || vout >= tx.outputsLength) throw new Error('sweep code: input points at nothing');
    const out = tx.getOutput(vout);
    return { txid: tx.id, vout, index: Number(m[3]), amount: out.amount, script: out.script, raw: txs[tx.id] };
  });
  if (!utxos.length) throw new Error('sweep code: nothing to sweep');
  if (utxos.length > MAX_SWEEP_INPUTS) throw new Error(`sweep code: more than ${MAX_SWEEP_INPUTS} deposits`);
  if (new Set(utxos.map((u) => u.txid + ':' + u.vout)).size !== utxos.length) throw new Error('sweep code: repeated input');
  checkDestination(btc.OutScript.encode(btc.Address(NETWORKS[f.net].btc).decode(f.to))); // throws on a bad, wrong-network or unsafe address
  if (f.card !== undefined && !/^\d{1,10}$/.test(f.card)) throw new Error('sweep code: bad card number');
  const toCard = f.card === undefined ? undefined : Number(f.card);
  if (toCard !== undefined && (toCard > Math.max(...utxos.map((u) => u.index)) + COMBINE_AHEAD || toCard >= SCAN_LIMIT)) {
    throw new Error(`sweep code: combines into receive card #${toCard + 1}, too far beyond the deposits it collects. Do not sign it.`);
  }
  return { network: f.net, wallet: f.wallet, destination: f.to, fee: BigInt(f.fee), lockTime, utxos, txs, toCard };
}

// What the offline signer shows before signing: one destination, amount, fee.
export function describeSweep(psbt, network) {
  const tx = btc.Transaction.fromPSBT(psbt);
  if (tx.outputsLength !== 1) throw new Error('a sweep must have exactly one output');
  const net = NETWORKS[network];
  let total = 0n;
  let rbf = true;
  for (let i = 0; i < tx.inputsLength; i++) {
    const inp = tx.getInput(i);
    total += inp.witnessUtxo.amount;
    if (!(inp.sequence < 0xfffffffe)) rbf = false;
  }
  const out = tx.getOutput(0);
  return {
    inputs: tx.inputsLength,
    lockTime: tx.lockTime,
    rbf,
    total,
    destination: btc.Address(net.btc).encode(btc.OutScript.decode(out.script)),
    amount: out.amount,
    fee: total - out.amount,
  };
}

// Step 2 (offline): one key card signs every input it belongs to.
export function signSweep(psbt, key, map, network) {
  const parsed = parseWalletMap(map, network);
  if (!parsed.cosigners.some((c) => c.fingerprint === key.fingerprint && sameAccount(c.account, key.account))) {
    throw new Error('this key (or its passphrase) does not belong to this vault');
  }
  describeSweep(psbt, network); // refuses anything that is not a single-output sweep
  const tx = btc.Transaction.fromPSBT(psbt);
  let signed = 0;
  for (let i = 0; i < tx.inputsLength; i++) {
    // Match on the derived public key, not only the 4-byte fingerprint: two keys may share a fingerprint.
    const legs = (tx.getInput(i).bip32Derivation || []).filter(([, d]) => d.fingerprint === key.fingerprint);
    if (!legs.length) continue;
    let child = null;
    for (const [pub, d] of legs) {
      const c = key.master.derive(d.path.map((n) => (n >= H ? `${n - H}'` : `${n}`)).reduce((a, s) => `${a}/${s}`, 'm'));
      if (bytesToHex(c.publicKey) === bytesToHex(pub)) { child = c; break; }
    }
    if (!child) throw new Error('key mismatch on input ' + i);
    if (tx.signIdx(child.privateKey, i)) signed++;
  }
  if (!signed) throw new Error('this key signed nothing');
  return tx.toPSBT();
}

// ---------- PSBT in and out (BIP174): Sparrow, Nunchuk, hardware wallets, or a second 3keys device ----------
// A PSBT from anywhere is never signed as it came. Every input must carry its full earlier transaction (so the
// amounts are proven, as with a sweep code), must pay one of THIS vault's receive cards, and the transaction is
// rebuilt from this page's own wallet map: scripts and key paths come from the map, not from the PSBT. Only the
// skeleton (inputs, their order and sequence, the one output, version, lock) and any signatures already on it
// are kept. The rebuilt unsigned transaction must have the same id as the one that came in, so a signature made
// elsewhere still fits. A bad signature can only make the transaction fail to broadcast; it cannot move money.
export const isPsbtText = (t) => /^cHNidP8/.test(t.trim());
export const PSBT_MAGIC = [0x70, 0x73, 0x62, 0x74, 0xff];
export function psbtFromBytesOrText(data) {
  if (typeof data !== 'string') return data;
  const t = data.trim().replace(/\s+/g, '');
  try { return base64.decode(t); } catch { throw new Error('that PSBT text is damaged'); }
}
export const psbtToBase64 = (psbt) => base64.encode(psbt);

// A sweep may only pay a normal address type someone's own wallet shows. Refused: pay-to-anchor
// (anyone can take it) and anything unknown.
const DEST_TYPES = ['pkh', 'sh', 'wpkh', 'wsh', 'tr'];
export function checkDestination(script) {
  let o;
  try { o = btc.OutScript.decode(script); } catch { throw new Error('the destination is not a normal bitcoin address'); }
  if (!DEST_TYPES.includes(o.type)) throw new Error(`the destination is a kind of address (${o.type}) a sweep must never pay: anyone could take it, or no wallet could spend it`);
}
// Locks: only a block height, and no relative locks (BIP68), so a signed sweep can always be mined.
export function checkLocks(version, lockTime, sequences) {
  if (lockTime >= 500000000) throw new Error('this transaction is locked to a date. A 3keys sweep is only ever locked to a block height. Do not sign it.');
  if (version >= 2 && sequences.some((q) => q < 0x80000000 && (q & 0xffff) > 0)) {
    throw new Error('this transaction carries a waiting period (a relative timelock) that would stop it being mined for a long time. Do not sign it.');
  }
}

export function importPsbt(data, map, network) {
  const parsed = parseWalletMap(map, network);
  const net = NETWORKS[network];
  let tx;
  try { tx = btc.Transaction.fromPSBT(psbtFromBytesOrText(data), { allowUnknownOutputs: true }); } catch { throw new Error('this is not a PSBT 3keys can read'); }
  if (tx.outputsLength !== 1) throw new Error(`this transaction has ${tx.outputsLength} outputs. A 3keys sweep has exactly one: in Sparrow, send the whole amount (Max) to a single address, with no change.`);
  if (!tx.inputsLength) throw new Error('this transaction spends nothing');
  if (tx.inputsLength > MAX_SWEEP_INPUTS) throw new Error(`more than ${MAX_SWEEP_INPUTS} deposits`);
  const ins = [];
  const want = new Map();
  for (let i = 0; i < tx.inputsLength; i++) {
    const inp = tx.getInput(i);
    if (!inp.nonWitnessUtxo) throw new Error('this PSBT does not carry the full earlier transactions, so its amounts cannot be checked offline. In Sparrow they are included unless turned off; a 3keys half-signed sweep always has them.');
    const raw = bytesToHex(btc.RawTx.encode(inp.nonWitnessUtxo));
    const prev = btc.Transaction.fromRaw(hexToBytes(raw), { allowUnknownOutputs: true, allowUnknownInputs: true, disableScriptCheck: true, allowLegacyWitnessUtxo: true });
    const txid = bytesToHex(inp.txid);
    if (prev.id !== txid) throw new Error('an earlier transaction does not match its id');
    if (inp.index >= prev.outputsLength) throw new Error('an input points at nothing');
    const out = prev.getOutput(inp.index);
    const u = { txid, vout: inp.index, amount: out.amount, script: out.script, raw, sequence: inp.sequence, index: -1, sigs: inp.partialSig || [] };
    ins.push(u);
    const k = bytesToHex(out.script);
    want.set(k, [...(want.get(k) || []), u]);
  }
  if (new Set(ins.map((u) => u.txid + ':' + u.vout)).size !== ins.length) throw new Error('repeated input');
  const destScript = tx.getOutput(0).script;
  checkDestination(destScript);
  checkLocks(tx.version, tx.lockTime, ins.map((u) => u.sequence));
  if (tx.getOutput(0).amount < 546n) throw new Error('the amount it pays is too small to be sent (dust)');
  const dest = bytesToHex(destScript);
  let toCard;
  let left = ins.length;
  for (let i = 0; i < SCAN_LIMIT && (left || toCard === undefined); i++) {
    const s = bytesToHex(payment(parsed, i).script);
    for (const u of want.get(s) || []) { u.index = i; left--; }
    if (s === dest) toCard = i;
    if (!left && toCard === undefined && i > Math.max(...ins.map((u) => u.index)) + COMBINE_AHEAD) break;
  }
  if (left) throw new Error('this transaction spends something that is not in this vault (or beyond its first receive cards)');
  const fresh = new btc.Transaction({ version: tx.version, lockTime: tx.lockTime });
  for (const u of ins) {
    const p = payment(parsed, u.index);
    fresh.addInput({
      txid: u.txid, index: u.vout, sequence: u.sequence,
      nonWitnessUtxo: hexToBytes(u.raw),
      witnessUtxo: { script: p.script, amount: u.amount },
      witnessScript: p.witnessScript,
      bip32Derivation: p.legs.map((l) => [l.pubkey, { fingerprint: l.fingerprint, path: l.path }]),
    });
  }
  fresh.addOutput({ script: destScript, amount: tx.getOutput(0).amount });
  if (fresh.id !== tx.id) throw new Error('this transaction could not be rebuilt exactly from the wallet map');
  // Keep only signatures by this vault's own keys for that input; note which keys signed every input.
  let signedBy = null;
  ins.forEach((u, i) => {
    const p = payment(parsed, u.index);
    const legs = p.legs;
    const mine = u.sigs.filter(([pub]) => legs.some((l) => bytesToHex(l.pubkey) === bytesToHex(pub)));
    // Every signature must be real and cover the whole transaction (SIGHASH_ALL), or a forged one could make
    // the page say a key signed, refuse an honest card, or end in a transaction that cannot be sent.
    const hash = fresh.preimageWitnessV0(i, p.witnessScript, btc.SigHash.ALL, u.amount);
    for (const [pub, sig] of mine) {
      if (sig[sig.length - 1] !== btc.SigHash.ALL) throw new Error('this PSBT carries a signature that does not cover the whole transaction. Do not sign it.');
      let ok = false;
      try { ok = secp256k1.verify(sig.subarray(0, -1), hash, pub, { prehash: false, format: 'der', lowS: true }); } catch {} // lowS: a high-S signature would not relay
      if (!ok) throw new Error('this PSBT carries a signature that does not check out. Start again from a fresh sweep code or PSBT.');
    }
    if (mine.length) fresh.updateInput(i, { partialSig: mine }, true);
    const pos = mine.map(([pub]) => legs.find((l) => bytesToHex(l.pubkey) === bytesToHex(pub)).pos);
    signedBy = signedBy === null ? pos : signedBy.filter((p) => pos.includes(p));
  });
  const total = ins.reduce((t, u) => t + u.amount, 0n);
  if (total < tx.getOutput(0).amount) throw new Error('this transaction pays out more than it spends');
  const destination = btc.Address(net.btc).encode(btc.OutScript.decode(destScript));
  return { psbt: fresh.toPSBT(), signedBy: (signedBy || []).sort(), toCard, destination };
}

// The output an earlier transaction pays at vout, as the offline signer will read it (the helper checks the
// server's word against it).
// The size of the script an address pays to, for fee-rate figures.
export function destScriptLength(address, network) {
  try { return btc.OutScript.encode(btc.Address(NETWORKS[network].btc).decode(address)).length; } catch { return 34; }
}

export function outputOf(hex, vout, network) {
  const tx = btc.Transaction.fromRaw(hexToBytes(hex), { allowUnknownOutputs: true, allowUnknownInputs: true, disableScriptCheck: true, allowLegacyWitnessUtxo: true });
  if (!(vout < tx.outputsLength)) return null;
  const o = tx.getOutput(vout);
  let address = null;
  try { address = btc.Address(NETWORKS[network].btc).encode(btc.OutScript.decode(o.script)); } catch {}
  return { amount: o.amount, address };
}

// Step 2b: once two keys have signed, produce the raw transaction to broadcast.
export function finalizeSweep(psbt) {
  const tx = btc.Transaction.fromPSBT(psbt);
  tx.finalize();
  return tx.hex;
}

// ---------- descriptor checksum (BIP 380) ----------

const INPUT_CHARSET =
  "0123456789()[],'/*abcdefgh@:$%{}IJKLMNOPQRSTUVWXYZ&+-.;<=>?!^_|~ijklmnopqrstuvwxyzABCDEFGH`#\"\\ ";
const CHECKSUM_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const GEN = [0xf5dee51989n, 0xa9fdca3312n, 0x1bab10e32dn, 0x3706b1677an, 0x644d626ffdn];

function polymod(symbols) {
  let chk = 1n;
  for (const v of symbols) {
    const top = chk >> 35n;
    chk = ((chk & 0x7ffffffffn) << 5n) ^ BigInt(v);
    for (let i = 0; i < 5; i++) if ((top >> BigInt(i)) & 1n) chk ^= GEN[i];
  }
  return chk;
}

export function descsumCreate(s) {
  const symbols = [];
  let groups = [];
  for (const c of s) {
    const v = INPUT_CHARSET.indexOf(c);
    if (v < 0) throw new Error('invalid descriptor character');
    symbols.push(v & 31);
    groups.push(v >> 5);
    if (groups.length === 3) {
      symbols.push(groups[0] * 9 + groups[1] * 3 + groups[2]);
      groups = [];
    }
  }
  if (groups.length === 1) symbols.push(groups[0]);
  if (groups.length === 2) symbols.push(groups[0] * 3 + groups[1]);
  const chk = polymod([...symbols, 0, 0, 0, 0, 0, 0, 0, 0]) ^ 1n;
  let out = '';
  for (let i = 0; i < 8; i++) out += CHECKSUM_CHARSET[Number((chk >> BigInt(5 * (7 - i))) & 31n)];
  return `${s}#${out}`;
}

// Dice sanity check. One set of rolls can never be PROVEN random; this only catches rolls that are clearly not
// fair dice: a face that never appears, a lopsided spread, a long run of one face, or a typed pattern.
// Thresholds keep false alarms on real dice rare (about 1 in 100 or less for 50+ rolls).
export function diceCheck(rolls) {
  const r = String(rolls).replace(/[^1-6]/g, '');
  const n = r.length;
  const counts = [0, 0, 0, 0, 0, 0];
  for (const ch of r) counts[ch - 1]++;
  const problems = [];
  if (n < 30) return { n, counts, ok: null, problems };
  const missing = counts.map((c, i) => (c === 0 ? i + 1 : null)).filter(Boolean);
  if (missing.length) problems.push(`${missing.join(', ')} never came up`);
  const e = n / 6;
  const chi = counts.reduce((t, c) => t + (c - e) ** 2 / e, 0);
  if (!missing.length && chi > 20.5) problems.push('some numbers came up far more often than others'); // p < 0.001, 5 dof
  let run = 1, longest = 1;
  for (let i = 1; i < n; i++) { run = r[i] === r[i - 1] ? run + 1 : 1; longest = Math.max(longest, run); }
  if (longest >= 7) problems.push(`the same number ${longest} times in a row`);
  let steps = 0;
  for (let i = 1; i < n; i++) if (Math.abs(r[i] - r[i - 1]) === 1) steps++;
  if (steps / (n - 1) > 0.5) problems.push('too many counting patterns like 1234 or 6543'); // fair dice: 10/36
  // Repeating blocks (e.g. 142635 142635 …): for fair dice a roll matches the one p places back 1 time in 6.
  for (let p = 2; p <= 12; p++) {
    let same = 0;
    for (let i = p; i < n; i++) if (r[i] === r[i - p]) same++;
    if (same / (n - p) > 0.5) { problems.push(`the rolls repeat every ${p}`); break; }
  }
  return { n, counts, ok: problems.length === 0, problems };
}

// A passphrase: 6 random words from the BIP39 list (66 bits), lower case, joined by '-'.
// 6 words because a thief who robs 2 hiding places holds 2 cards plus the wallet map, and can test passphrase
// guesses offline; 44 bits (4 words) would be within reach of rented GPUs, 66 bits is not.
export const PASSPHRASE_WORDS = 6;
export function newPassphrase(machine = secureRandom(2 * PASSPHRASE_WORDS)) {
  const out = [];
  for (let i = 0; i < PASSPHRASE_WORDS; i++) out.push(wordlist[((machine[2 * i] << 8) | machine[2 * i + 1]) & 2047]);
  return out.join('-');
}

// ---------- one key per device ----------
// A key's PUBLIC part, carried from the device that made it to the device that combines the three:
// 3KKEY1;key=<1|2|3>;net=<network>;[<fingerprint>/48h/<coin>h/0h/2h]<xpub>
// It holds no secret: it can make addresses, never spend.

export function keyCode(key, n, network) {
  return `3KKEY1;key=${n};net=${network};[${key.origin}]${key.xpub}`;
}

const ORIGIN_RE = /^\[([0-9a-f]{8})\/48h\/(\d)h\/0h\/2h\]([1-9A-HJ-NP-Za-km-z]{100,120})$/;

// Accepts a 3KKEY1 code or a bare [origin]xpub. Returns { n (or null), fingerprint, origin, xpub }.
export function parseKeyCode(text, network) {
  const t = text.trim().replace(/\s+/g, '');
  let n = null;
  let body = t;
  if (t.startsWith('3KKEY1;')) {
    const f = Object.fromEntries(t.split(';').slice(1, 3).map((p) => p.split('=')));
    if (!/^[123]$/.test(f.key || '')) throw new Error('key code: bad key number');
    if (f.net !== network) throw new Error(`this key was made for ${f.net}, not ${network}`);
    n = Number(f.key);
    body = t.split(';').slice(3).join(';');
  }
  const m = ORIGIN_RE.exec(body);
  if (!m) throw new Error('not a 3keys key code');
  const net = NETWORKS[network];
  if (Number(m[2]) !== net.coin) throw new Error('this key is for another network');
  let hd;
  try { hd = HDKey.fromExtendedKey(m[3], net.versions); } catch { throw new Error('the public key in this code is damaged or for another network'); }
  if (hd.privateKey) throw new Error('that is a PRIVATE key: never share it');
  if (hd.depth !== 4) throw new Error('unexpected key depth');
  return { n, fingerprint: parseInt(m[1], 16), origin: body.slice(1, body.indexOf(']')), xpub: m[3], account: hd, identity: keyIdentity(hd) };
}

// Setup code: the vault in progress, passed from one device to the next. Public parts only.
// 3KSETUP1;net=<network>;keys=[origin]xpub,[origin]xpub   (1 or 2 keys; the device that adds key 3 finishes the vault)
export function setupCode(keys, network) {
  if (keys.length < 1 || keys.length > 2) throw new Error('a setup code holds 1 or 2 keys');
  return `3KSETUP1;net=${network};keys=${keys.map((k) => `[${k.origin}]${k.xpub}`).join(',')}`;
}

export function parseSetupCode(text) {
  const t = text.trim().replace(/\s+/g, '');
  const m = /^3KSETUP1;net=([a-z]+);keys=(.+)$/.exec(t);
  if (!m) throw new Error('not a 3keys setup code');
  if (!NETWORKS[m[1]]) throw new Error('setup code: unknown network');
  const keys = m[2].split(',').map((s) => parseKeyCode(s, m[1]));
  if (keys.length < 1 || keys.length > 2) throw new Error('setup code: must hold 1 or 2 keys');
  if (keys.length === 2 && keys[0].identity === keys[1].identity) throw new Error('setup code: the same key twice');
  return { network: m[1], keys };
}

// Which cosigner of the wallet map is this key? 1-based position in the map, or 0.
export function keyPosition(map, key, network) {
  const parsed = parseWalletMap(map, network);
  const i = parsed.cosigners.findIndex((c) => c.fingerprint === key.fingerprint && sameAccount(c.account, key.account));
  return i + 1;
}

// A passphrase made of BIP39 words (as 3keys generates them) in its generated form: lower case, joined by '-'.
// Anything else is returned exactly as typed, since passphrases are case-sensitive.
export function normalizePassphrase(p) {
  const w = String(p).trim().toLowerCase().split(/[\s-]+/).filter(Boolean);
  if (w.length >= 4 && w.every((x) => wordlist.includes(x))) return w.join('-');
  return String(p);
}
// The forms to try when a card is entered: first exactly as typed (own passphrases are stored exactly), then the
// generated form, so "Apple River ..." typed for a generated "apple-river-..." still opens the vault.
export function passphraseCandidates(p) {
  return [...new Set([String(p), normalizePassphrase(p)])];
}
// The key a card opens, trying each form of its passphrase; null if none opens this wallet map.
export function findCardKey(map, words, pass, network) {
  for (const c of passphraseCandidates(pass)) {
    const key = keyFromMnemonic(words, c, network);
    const pos = keyPosition(map, key, network);
    if (pos) return { key, pos, pass: c };
  }
  return null;
}

export function normalizeWords(text) {
  return text.toLowerCase().replace(/[^a-z\s]/g, ' ').trim().split(/\s+/).join(' ');
}

export function isValidMnemonic(m) {
  return validateMnemonic(m, wordlist);
}

export { wordlist, bytesToHex, hexToBytes };
