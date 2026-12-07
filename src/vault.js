// 3keys core: 2-of-3 P2WSH sortedmulti from three BIP39 keys.
// Standard formats only (BIP39, BIP32, BIP48 script type 2, output descriptors),
// so any descriptor wallet can recover a vault without this code.

import { entropyToMnemonic, mnemonicToSeedSync, validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { HDKey } from '@scure/bip32';
import * as btc from '@scure/btc-signer';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes, utf8ToBytes, concatBytes, randomBytes } from '@noble/hashes/utils.js';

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
export function mixedEntropy(diceRolls = '', machine = randomBytes(16)) {
  if (!/^[1-6]*$/.test(diceRolls)) throw new Error('dice rolls must be digits 1-6');
  return sha256(concatBytes(machine, utf8ToBytes('3keys/dice/v1:' + diceRolls))).slice(0, 16);
}

export function newMnemonic(diceRolls = '', machine) {
  return entropyToMnemonic(mixedEntropy(diceRolls, machine), wordlist);
}

// Dice only: the words come from the rolls alone, so another tool can check them.
// Same method as COLDCARD and SeedSigner: SHA-256 of the rolls as an ASCII string, first 16 bytes = 12 words.
export const MIN_DICE_ONLY_ROLLS = 50; // 50 x log2(6) = 129 bits
export function diceOnlyMnemonic(diceRolls) {
  if (!/^[1-6]+$/.test(diceRolls)) throw new Error('dice rolls must be digits 1-6');
  if (diceRolls.length < MIN_DICE_ONLY_ROLLS) throw new Error(`dice only needs at least ${MIN_DICE_ONLY_ROLLS} rolls`);
  return entropyToMnemonic(sha256(utf8ToBytes(diceRolls)).slice(0, 16), wordlist);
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
  return descsumCreate(`wsh(sortedmulti(2,${parts}))`);
}

// Printed on every item so the kit visibly belongs together.
export function walletFingerprint(map) {
  return bytesToHex(sha256(utf8ToBytes(map))).slice(0, 8).toUpperCase();
}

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
    return { fingerprint: parseInt(k[1], 16), account: HDKey.fromExtendedKey(k[3], net.versions) };
  });
  if (cosigners.length !== 3) throw new Error('wallet map must hold 3 keys');
  return { cosigners, network };
}

// ---------- addresses ----------

function payment(parsed, index) {
  const net = NETWORKS[parsed.network];
  const legs = parsed.cosigners.map((c) => ({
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
export function sweepVsize(nInputs, destIsP2wsh = true) {
  return Math.ceil(10.5 + 106 * nInputs + (destIsP2wsh ? 43 : 31));
}

// Every input signals replace-by-fee (BIP125), so a stuck sweep can be re-signed with a higher fee.
// Only holders of 2 key cards can make a replacement, so RBF gives no one else a way in.
export const SWEEP_SEQUENCE = 0xfffffffd;
// nLockTime is a block height (anti-fee-sniping, as Bitcoin Core does): the sweep is valid from block lockTime + 1.
export const MAX_LOCK_HEIGHT = 499999999;

// Step 1 (online, no keys): every funded vault coin -> ONE output to the user's own wallet.
// utxos: [{ txid, vout, amount (sats, bigint|number), index (address index) }]
export function buildSweep(map, network, utxos, destination, { feeRate, fee: fixedFee, lockTime = 0 } = {}) {
  if (!utxos.length) throw new Error('nothing to sweep');
  if (!Number.isInteger(lockTime) || lockTime < 0 || lockTime > MAX_LOCK_HEIGHT) throw new Error('lock must be a block height');
  const parsed = parseWalletMap(map, network);
  const net = NETWORKS[network];
  const tx = new btc.Transaction({ lockTime });
  let total = 0n;
  for (const u of utxos) {
    const p = payment(parsed, u.index);
    const amount = BigInt(u.amount);
    total += amount;
    tx.addInput({
      txid: u.txid,
      index: u.vout,
      sequence: SWEEP_SEQUENCE,
      witnessUtxo: { script: p.script, amount },
      witnessScript: p.witnessScript,
      bip32Derivation: p.legs.map((l) => [l.pubkey, { fingerprint: l.fingerprint, path: l.path }]),
    });
  }
  const destScript = btc.OutScript.encode(btc.Address(net.btc).decode(destination));
  const fee = fixedFee !== undefined
    ? BigInt(fixedFee)
    : BigInt(Math.ceil(sweepVsize(utxos.length, destScript.length === 34) * feeRate));
  if (total - fee < 546n) throw new Error('balance too small to sweep at this fee rate');
  tx.addOutputAddress(destination, total - fee, net.btc);
  return { psbt: tx.toPSBT(), total, fee, amount: total - fee, lockTime };
}

// ---------- sweep code: the short text the online page hands to the offline signer ----------
// 3KSWEEP1;net=<network>;wallet=<fingerprint>;to=<address>;fee=<sats>;lock=<height>;in=<txid>:<vout>:<sats>:<index>,...
// The signer rebuilds the full transaction from ITS OWN wallet map, so the code carries no scripts or keys.
// A lie about an amount or index makes the signature invalid (segwit signs both), it cannot redirect money.
// A lie about the lock height can only delay the sweep; 2 cards can sign a new one at any time.

export function encodeSweepCode({ network, wallet, destination, fee, lockTime = 0, utxos }) {
  const ins = utxos.map((u) => `${u.txid}:${u.vout}:${BigInt(u.amount)}:${u.index}`).join(',');
  return `3KSWEEP1;net=${network};wallet=${wallet};to=${destination};fee=${BigInt(fee)};lock=${lockTime};in=${ins}`;
}

// Raise the fee of a sweep that is stuck: same coins, same destination, same lock, higher fee.
// The new fee pays the old fee plus at least 1 sat/vB more (BIP125 replacement rules).
export function bumpSweepCode(text, feeRate) {
  const r = decodeSweepCode(text);
  const net = NETWORKS[r.network];
  const destLen = btc.OutScript.encode(btc.Address(net.btc).decode(r.destination)).length;
  const vsize = sweepVsize(r.utxos.length, destLen === 34);
  let fee = BigInt(Math.ceil(vsize * feeRate));
  const floor = r.fee + BigInt(vsize);
  if (fee < floor) fee = floor;
  const total = r.utxos.reduce((t, u) => t + u.amount, 0n);
  if (total - fee < 546n) throw new Error('balance too small for this fee');
  return { code: encodeSweepCode({ ...r, fee }), oldFee: r.fee, fee, vsize };
}

export function decodeSweepCode(text) {
  const t = text.trim().replace(/\s+/g, '');
  const parts = t.split(';');
  if (parts[0] !== '3KSWEEP1') throw new Error('not a 3keys sweep code');
  const f = Object.fromEntries(parts.slice(1).map((p) => [p.slice(0, p.indexOf('=')), p.slice(p.indexOf('=') + 1)]));
  if (!NETWORKS[f.net]) throw new Error('sweep code: unknown network');
  if (!/^[0-9A-F]{8}$/.test(f.wallet || '')) throw new Error('sweep code: bad wallet fingerprint');
  if (!/^\d+$/.test(f.fee || '')) throw new Error('sweep code: bad fee');
  const lockTime = f.lock === undefined ? 0 : /^\d{1,9}$/.test(f.lock) ? Number(f.lock) : -1;
  if (lockTime < 0 || lockTime > MAX_LOCK_HEIGHT) throw new Error('sweep code: bad lock height');
  const utxos = (f.in || '').split(',').filter(Boolean).map((s) => {
    const m = /^([0-9a-f]{64}):(\d+):(\d+):(\d+)$/.exec(s);
    if (!m) throw new Error('sweep code: bad input');
    return { txid: m[1], vout: Number(m[2]), amount: BigInt(m[3]), index: Number(m[4]) };
  });
  if (!utxos.length) throw new Error('sweep code: nothing to sweep');
  if (new Set(utxos.map((u) => u.txid + ':' + u.vout)).size !== utxos.length) throw new Error('sweep code: repeated input');
  btc.Address(NETWORKS[f.net].btc).decode(f.to); // throws on a bad or wrong-network address
  return { network: f.net, wallet: f.wallet, destination: f.to, fee: BigInt(f.fee), lockTime, utxos };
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
  if (!parsed.cosigners.some((c) => c.fingerprint === key.fingerprint && c.account.publicExtendedKey === key.xpub)) {
    throw new Error('this key (or its passphrase) does not belong to this vault');
  }
  describeSweep(psbt, network); // refuses anything that is not a single-output sweep
  const tx = btc.Transaction.fromPSBT(psbt);
  let signed = 0;
  for (let i = 0; i < tx.inputsLength; i++) {
    const leg = (tx.getInput(i).bip32Derivation || []).find(([, d]) => d.fingerprint === key.fingerprint);
    if (!leg) continue;
    const child = key.master.derive(leg[1].path.map((n) => (n >= H ? `${n - H}'` : `${n}`)).reduce((a, s) => `${a}/${s}`, 'm'));
    if (bytesToHex(child.publicKey) !== bytesToHex(leg[0])) throw new Error('key mismatch on input ' + i);
    if (tx.signIdx(child.privateKey, i)) signed++;
  }
  if (!signed) throw new Error('this key signed nothing');
  return tx.toPSBT();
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

// A memorable passphrase: 4 random words from the BIP39 list (44 bits).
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
  return { n, counts, ok: problems.length === 0, problems };
}

export function newPassphrase(machine = randomBytes(8)) {
  const out = [];
  for (let i = 0; i < 4; i++) out.push(wordlist[((machine[2 * i] << 8) | machine[2 * i + 1]) & 2047]);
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
  return { n, fingerprint: parseInt(m[1], 16), origin: body.slice(1, body.indexOf(']')), xpub: m[3] };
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
  if (keys.length === 2 && keys[0].xpub === keys[1].xpub) throw new Error('setup code: the same key twice');
  return { network: m[1], keys };
}

// Which cosigner of the wallet map is this key? 1-based position in the map, or 0.
export function keyPosition(map, key, network) {
  const parsed = parseWalletMap(map, network);
  const i = parsed.cosigners.findIndex((c) => c.fingerprint === key.fingerprint && c.account.publicExtendedKey === key.xpub);
  return i + 1;
}

export function normalizeWords(text) {
  return text.toLowerCase().replace(/[^a-z\s]/g, ' ').trim().split(/\s+/).join(' ');
}

export function isValidMnemonic(m) {
  return validateMnemonic(m, wordlist);
}

export { wordlist, bytesToHex, hexToBytes };
