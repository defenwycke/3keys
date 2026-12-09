// 3keys ONLINE helper. It never asks for key words or passphrases.
// It shows the vault's balance and deposits (read-only), writes a sweep code, and broadcasts a signed sweep.
import * as V from '../src/vault.js';
import { wordmark } from './logo.js';
import { qrBlock } from './qrpass.js';
import { scanButton } from './scan.js';

const SERVERS = {
  mainnet: 'https://mempool.space/api',
  testnet: 'https://mempool.space/signet/api',
  regtest: 'http://127.0.0.1:3002',
};
const NET_LABEL = { mainnet: 'Bitcoin', testnet: 'Testnet / Signet (practice)', regtest: 'Regtest (developers)' };
const GAP = 20;

const S = { tab: 'balance', net: 'testnet', server: SERVERS.testnet, map: '', batch: 1, dest: '', found: null, feeRate: null, code: '', err: '', busy: '', txid: '' };
const app = document.getElementById('app');
// Never run inside another site's frame: it could lay its own buttons over this page.
if (window.top !== window.self) {
  app.textContent = '3keys does not run inside another page. Open it on its own, from its own address or saved file.';
  throw new Error('framed');
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const val = (id) => (document.getElementById(id) || {}).value || '';
const group4 = (a) => a.match(/.{1,4}/g).join(' ');
const btcAmt = (sats) => (Number(sats) / 1e8).toFixed(8);

function render() {
  app.innerHTML = `
  ${__CHANNEL__ === 'next' ? '<div class="devbuild"><b>Development build, not a signed release.</b> For testing only, never for real bitcoin. The signed release is at defenwycke.github.io/3keys/</div>' : ''}
  <div class="bar"><a href="#" class="brand" data-act="restart" aria-label="Online helper start">${wordmark()} · ONLINE HELPER <span class="ver">v${__VERSION__}</span></a><span class="status on">NEVER TYPE KEY WORDS HERE</span></div>
  <div class="strip"><span>${S.net === 'mainnet' ? '<b>REAL BITCOIN.</b> Release candidate: review the code yourself before trusting it with savings.' : '<b>Practice coins.</b> Release candidate — independent review welcome before 1.0.0.'}</span></div>
  <p class="muted">This page only reads the public blockchain. Scan the QR on your <b>map sheet</b> (or a wallet map card). Never hold a key card up to this device's camera: its words would be in view. Key cards are only used in the offline page.</p>
  <div class="row"><button class="${S.tab === 'balance' ? '' : 'ghost'}" data-act="tab" data-tab="balance">Check balance</button>
  <button class="${S.tab === 'prepare' ? '' : 'ghost'}" data-act="tab" data-tab="prepare">1 · Prepare sweep</button>
  <span class="tab2" title="Signing happens on the offline page, with 2 key cards">2 · Sign offline</span>
  <button class="${S.tab === 'broadcast' ? '' : 'ghost'}" data-act="tab" data-tab="broadcast">3 · Broadcast</button>
  <button class="${S.tab === 'bump' ? '' : 'ghost'}" data-act="tab" data-tab="bump">Raise fee</button></div>
  ${S.err ? `<div class="panel warn"><span class="bad">${esc(S.err)}</span></div>` : ''}
  ${S.busy ? `<div class="panel"><b id="busy">${esc(S.busy)}</b></div>` : ''}
  ${S.tab === 'balance' ? balance() : S.tab === 'prepare' ? prepare() : S.tab === 'bump' ? bump() : broadcast()}`;
  S.err = '';
}

function serverFields() {
  return `<label for="net">Network</label>
    <select id="net">${Object.keys(NET_LABEL).map((n) => `<option value="${n}" ${n === S.net ? 'selected' : ''}>${esc(NET_LABEL[n])}</option>`).join('')}</select>
    <details class="adv"><summary>Advanced: blockchain server</summary>
    <label for="server">Blockchain server (Esplora API)</label>
    <input id="server" class="mono" value="${esc(S.server)}">
    <p class="muted">Your own node's Esplora server is the most private choice. A public server learns which addresses are yours.</p></details>`;
}

// Read-only: show the vault's balance and its deposits. Reuses findDeposits (same action as Prepare sweep),
// so the amounts come from the deposits' own transactions, not the server's word. Never writes a sweep.
function balance() {
  const f = S.found;
  return `<div class="panel">
    ${serverFields()}
    <label for="map">Wallet map</label>
    <textarea id="map" class="mono" placeholder="Scan the map sheet QR to fill this in">${esc(S.map)}</textarea>
        ${scanButton('map')}
    <label for="batch">Sets of 20 receive cards you have printed</label>
    <input id="batch" type="number" min="1" max="50" value="${S.batch}">
    <div class="row"><button data-act="find">Check balance</button></div>
    <p class="muted">Reads the public blockchain only. It finds the vault from the map and cannot spend. No key cards, no words.</p>
  </div>
  ${f ? `<div class="panel">
    <h2>${btcAmt(f.total)} BTC<span class="muted"> in ${f.utxos.length} deposit${f.utxos.length === 1 ? '' : 's'}</span></h2>
    <p class="muted">Wallet <b class="mono">${f.wallet}</b> · checked receive cards #1–${f.scanned}</p>
    ${f.cutoff ? `<p class="bad">Stopped at card #${f.scanned}: cards were still in use there. Deposits beyond it are not shown — print and check more receive cards.</p>` : ''}
    ${f.ignored ? `<p class="bad">The server listed ${f.ignored} deposit${f.ignored === 1 ? '' : 's'} its own transactions do not back up: left out. Check with another server.</p>` : ''}
    ${f.utxos.length ? `<table>${f.utxos.map((u) => `<tr><td>Card #${u.index + 1}</td><td class="mono">${btcAmt(u.amount)} BTC</td><td class="muted">${u.confirmed ? 'confirmed' : 'not confirmed yet'}</td></tr>`).join('')}</table>
    <div class="row"><button data-act="tab" data-tab="prepare">Sweep or move these deposits</button></div>`
    : '<p>No deposits yet. When someone pays one of your receive cards, it will show here.</p>'}
    <p class="muted">A server can hide deposits but cannot invent spendable ones. Before you trust a zero balance or retire the vault, check again with another server (Advanced) or in Sparrow.</p>
  </div>` : ''}`;
}

function prepare() {
  if (S.code) {
    return `<div class="panel">
      <h2>Sweep code ready</h2>
      <p>Take it to the offline page: <b>Sweep</b>. It holds no secrets.</p>
      ${qrBlock(S.code)}
      <textarea id="code" class="mono" readonly style="min-height:120px">${esc(S.code)}</textarea>
      <div class="row"><button data-act="copy" data-src="code">Copy</button><button class="ghost" data-act="download" data-src="code" data-name="sweep-code.txt">Save as file</button>
      <button class="ghost" data-act="restart">Start again</button></div>
    </div>`;
  }
  const f = S.found;
  return `<div class="panel">
    ${serverFields()}
    <label for="map">Wallet map</label>
    <textarea id="map" class="mono" placeholder="Scan the map sheet QR to fill this in">${esc(S.map)}</textarea>
        ${scanButton('map')}
    <label for="batch">Sets of 20 receive cards you have printed</label>
    <input id="batch" type="number" min="1" max="50" value="${S.batch}">
    <div class="row"><button data-act="find">Find deposits</button></div>
  </div>
  ${f ? `<div class="panel">
    <h2>${f.utxos.length} deposit${f.utxos.length === 1 ? '' : 's'} · ${btcAmt(f.total)} BTC</h2>
    <p class="muted">Wallet <b class="mono">${f.wallet}</b> · checked receive cards #1–${f.scanned}</p>
    ${f.cutoff ? `<p class="bad">Stopped at card #${f.scanned}: cards were still in use there. Deposits beyond it are not shown.</p>` : ''}
    ${f.ignored ? `<p class="bad">The server listed ${f.ignored} deposit${f.ignored === 1 ? '' : 's'} its own transactions do not back up: left out. Check with another server.</p>` : ''}
    <p class="muted">A server can hide deposits, but cannot invent spendable ones. Before you call the vault empty or retire it, run Find deposits with a second server (Advanced), or look in Sparrow.</p>
    ${f.utxos.length ? `
    <p class="muted">Each deposit adds about ${V.INPUT_VBYTES} vB to the sweep: at ${S.feeRate} sat/vB that is ${btcAmt(Math.ceil(V.INPUT_VBYTES * S.feeRate))} BTC each. Untick a deposit to leave it in the vault for later; deposits worth less than that are left out already.</p>
    <p class="muted">KB: how much each deposit adds to the sweep code (it carries the deposit's whole earlier transaction). Exchange payouts can be big; a sweep code over about 20 KB is easier to move as a file than by QR.</p>
    <table>${f.utxos.map((u, i) => `<tr><td><input type="checkbox" class="pick" data-i="${i}" ${u.use ? 'checked' : ''} style="width:auto" aria-label="Sweep card #${u.index + 1}"></td><td>Card #${u.index + 1}</td><td class="mono">${btcAmt(u.amount)} BTC</td><td class="muted">${(f.txs[u.txid].length / 2048).toFixed(1)} KB</td><td class="muted">${u.confirmed ? 'confirmed' : 'unconfirmed: left out until it confirms'}${Number(u.amount) <= V.INPUT_VBYTES * S.feeRate ? ' · costs more than it is worth' : ''}</td></tr>`).join('')}</table>
    <p id="picked"><b>${picked().length} of ${f.utxos.length}</b> deposits, ${btcAmt(picked().reduce((t, u) => t + u.amount, 0n))} BTC. ${picked().length < f.utxos.length ? 'The rest stay in the vault: it is <b>not</b> empty afterwards, so keep all key cards.' : ''}</p>
    <fieldset class="panel"><legend>Where to</legend>
      <label style="font-weight:400"><input type="radio" name="where" value="out" ${S.where !== 'combine' ? 'checked' : ''} style="width:auto"> Sweep out to my own wallet</label>
      <label style="font-weight:400"><input type="radio" name="where" value="combine" ${S.where === 'combine' ? 'checked' : ''} style="width:auto"> <b>Move within this vault</b> to receive card #${f.nextFree + 1}: a test spend with a small first deposit, or combine many small deposits into one. The vault stays open; one deposit is cheap to sweep later.</label>
      ${S.feeRate <= 3 ? `<p class="ok">Fees are low right now (${S.feeRate} sat/vB): a good time to combine many small deposits.</p>` : ''}
    </fieldset>
    ${S.where === 'combine' ? `<p>Destination: <b>receive card #${f.nextFree + 1}</b> of this vault, <span class="mono addr">${esc(group4(f.nextFreeAddress))}</span>. Tick that card off: it is used now.</p>
    ${f.nextFree >= S.batch * GAP ? `<p class="bad">Card #${f.nextFree + 1} is in batch ${Math.floor(f.nextFree / GAP) + 1}, which you have not printed. Print it first on the offline page (More receive cards, no keys needed): the offline page asks you to compare against that card.</p>` : ''}` : `
    <label for="dest">Your own wallet's address</label>
    <input id="dest" class="mono" value="${esc(S.dest)}" autocomplete="off" spellcheck="false">
    ${scanButton('dest')}`}
    <label for="fee">Fee rate (sat/vB)</label>
    <input id="fee" type="number" min="1" step="0.1" value="${S.feeRate ?? ''}">
    <p class="muted">Estimated size ${V.sweepVsize(picked().length)} vB.</p>
    <div class="row"><button data-act="make">Make sweep code</button></div>` : '<p>Nothing found. If you expected something, check with a second server before you believe it: a server can hide deposits.</p>'}
  </div>` : ''}`;
}

const picked = () => (S.found ? S.found.utxos.filter((u) => u.use) : []);
// By default sweep every confirmed deposit worth more than what it adds to the fee, at most the largest MAX_SWEEP_INPUTS.
// Unconfirmed ones are left out: anyone can pay a receive card from a transaction they can still replace, which
// would hold the sweep up.
function defaultPicks(f, rate) {
  const worth = f.utxos.filter((u) => u.confirmed && Number(u.amount) > V.INPUT_VBYTES * rate).sort((a, b) => (b.amount > a.amount ? 1 : -1));
  const keep = new Set(worth.slice(0, V.MAX_SWEEP_INPUTS));
  for (const u of f.utxos) u.use = keep.has(u);
}

function broadcast() {
  return `<div class="panel">
    ${serverFields()}
    <label for="hex">Signed sweep (from the offline page)</label>
    <textarea id="hex" class="mono" style="min-height:120px"></textarea>
        ${scanButton('hex')}
    <label for="hexfile" style="font-weight:400">or open the signed sweep file</label>
    <input id="hexfile" type="file" accept=".txt,text/plain">
    <div class="row"><button data-act="send">Broadcast</button></div>
    ${S.txid ? `<p class="ok">Sent. Transaction id:</p><p class="mono addr">${esc(S.txid)}</p><p><b>Check it in your own wallet:</b> the amount must arrive there. This server could be lying, so its word is not enough. Once it has arrived, tap <b>Check balance</b> again (with another server if you can): it must show nothing left. Then write "Swept on" on your map sheet. Keep the key cards until nothing more has arrived for a year. If it stays unconfirmed because fees rose, use <b>Raise fee</b>.</p>` : ''}
  </div>`;
}

function bump() {
  const b = S.bumped;
  return `<div class="panel">
    <h2>Raise the fee of a stuck sweep</h2>
    <p class="muted">Paste the sweep code the stuck sweep was signed from, <b>or the signed transaction itself</b> (what you broadcast). The new code spends the same deposits to the same address with a higher fee; once signed and broadcast, it replaces the stuck one.</p>
    <label for="oldcode">Earlier sweep code, or the signed transaction</label>
    <textarea id="oldcode" class="mono" style="min-height:100px">${esc(S.oldCode || S.code || S.sentHex || '')}</textarea>
        ${scanButton('oldcode')}
    <label for="bumpmap">Wallet map <span class="muted">(needed only for a signed transaction)</span></label>
    <textarea id="bumpmap" class="mono" placeholder="Scan the map sheet QR to fill this in">${esc(S.map || '')}</textarea>
        ${scanButton('bumpmap')}
    <label for="bumpfee">New fee rate (sat/vB)</label>
    <input id="bumpfee" type="number" min="1" step="0.1" value="${S.bumpRate ?? ''}">
    <div class="row"><button data-act="bump">Make new sweep code</button></div>
  </div>
  ${b ? `<div class="panel">
    <h2>New sweep code</h2>
    <p>Fee ${btcAmt(b.oldFee)} → <b>${btcAmt(b.fee)} BTC</b> (${(Number(b.fee) / b.vsize).toFixed(1)} sat/vB). Sign it on the offline page with any 2 cards, then broadcast it.</p>
    ${qrBlock(b.code)}
    <textarea id="bumpcode" class="mono" readonly style="min-height:120px">${esc(b.code)}</textarea>
    <div class="row"><button data-act="copy" data-src="bumpcode">Copy</button><button class="ghost" data-act="download" data-src="bumpcode" data-name="sweep-code-raised-fee.txt">Save as file</button></div>
  </div>` : ''}`;
}

// Keep what was typed when the page is drawn again.
function keepFields() {
  if (document.getElementById('dest')) S.dest = val('dest').trim();
  if (Number(val('fee')) >= 1) S.feeRate = Number(val('fee'));
}

function readServer() {
  S.net = val('net') || S.net;
  S.server = (val('server') || S.server).trim().replace(/\/+$/, '');
}

// Public servers throttle bursts (mempool.space answers 429 to ~20 requests at once). Ask at most 3 at a time,
// and retry with a growing wait when the server says slow down. In a browser a throttled reply often has no
// CORS headers and shows up only as a network error (TypeError), so that is retried too.
const MAX_INFLIGHT = 3;
let inflight = 0;
const queue = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function slot(fn) {
  while (inflight >= MAX_INFLIGHT) await new Promise((r) => queue.push(r));
  inflight++;
  try { return await fn(); } finally { inflight--; queue.shift()?.(); }
}
// The server is not trusted: no redirects to other hosts, and no waiting forever.
const TIMEOUT_MS = 20000;
function fetchServer(path, opts = {}) {
  return fetch(S.server + path, { ...opts, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) })
    .catch((e) => { throw e.name === 'TimeoutError' ? Object.assign(new Error(`the server did not answer within ${TIMEOUT_MS / 1000} s`), { retry: true }) : e; });
}
const getJSON = (path) => getFrom(path, (r) => r.json());
const getText = (path) => getFrom(path, (r) => r.text());
async function getFrom(path, read) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await slot(async () => {
        const r = await fetchServer(path);
        if (r.status === 429 || r.status >= 500) throw Object.assign(new Error(`server answered ${r.status} for ${path}`), { retry: true });
        if (!r.ok) throw new Error(`server answered ${r.status} for ${path}`);
        return read(r);
      });
    } catch (e) {
      if (!(e.retry || e instanceof TypeError) || attempt >= 6) throw e;
      await sleep(Math.min(10000, 750 * 2 ** attempt));
    }
  }
}

function progress(text) {
  const el = document.getElementById('busy');
  if (el) el.textContent = text;
}

// Scan receive cards batch by batch: at least the printed batches, then until a whole batch is unused.
async function findDeposits() {
  const map = S.map;
  const utxos = [];
  let from = 0;
  let emptyRun = 0;
  let lastUsed = -1;
  let cutoff = false;
  for (;;) {
    const addrs = V.addresses(map, S.net, from, GAP);
    let done = 0;
    const stats = await Promise.all(addrs.map(async (a) => {
      const info = await getJSON(`/address/${a.address}`);
      progress(`Looking up receive cards #${from + 1}–${from + GAP}: ${++done} of ${GAP}…`);
      const used = info.chain_stats.tx_count + info.mempool_stats.tx_count > 0;
      const list = used ? await getJSON(`/address/${a.address}/utxo`) : [];
      if (!Array.isArray(list) || list.length > 500) throw new Error('the server sent an impossible deposit list');
      return { a, used, list };
    }));
    for (const s of stats) if (s.used) lastUsed = Math.max(lastUsed, s.a.index);
    for (const s of stats) for (const u of s.list) {
      // The server is not trusted: only well-formed ids and numbers get any further.
      if (!/^[0-9a-f]{64}$/.test(u.txid) || !Number.isInteger(u.vout) || u.vout < 0 || !Number.isSafeInteger(u.value) || u.value < 0) throw new Error('the server sent a malformed deposit');
      utxos.push({ txid: u.txid, vout: u.vout, amount: BigInt(u.value), index: s.a.index, confirmed: !!(u.status && u.status.confirmed) });
    }
    from += GAP;
    // Past the printed batches, stop only after 2 unused batches in a row: a skipped batch must not hide later deposits.
    emptyRun = stats.some((s) => s.used) ? 0 : emptyRun + 1;
    if (from >= S.batch * GAP && emptyRun >= 2) break;
    if (from >= V.SCAN_LIMIT) { cutoff = emptyRun < 2; break; }
  }
  utxos.sort((x, y) => x.index - y.index);
  // The offline signer needs each deposit's whole earlier transaction, to read the true amounts itself.
  const txs = {};
  const ids = [...new Set(utxos.map((u) => u.txid))];
  let got = 0;
  await Promise.all(ids.map(async (id) => {
    const hex = (await getText(`/tx/${id}/hex`)).trim().toLowerCase();
    progress(`Fetching the deposits' transactions: ${++got} of ${ids.length}…`);
    if (!/^(?:[0-9a-f]{2})+$/.test(hex) || V.rawTxid(hex) !== id) throw new Error('the server sent a transaction that does not match its id');
    txs[id] = hex;
  }));
  // Amounts and owners come from the transactions themselves, never from the server's list: a deposit the server
  // shrank would otherwise be unticked as "worth less than its fee" and quietly left behind.
  const seen = new Set();
  let ignored = 0;
  for (let i = utxos.length - 1; i >= 0; i--) {
    const u = utxos[i];
    const o = V.outputOf(txs[u.txid], u.vout, S.net);
    const key = u.txid + ':' + u.vout;
    if (!o || o.address !== V.addresses(map, S.net, u.index, 1)[0].address || seen.has(key)) { utxos.splice(i, 1); ignored++; continue; }
    seen.add(key);
    u.amount = o.amount;
  }
  let feeRate = null;
  try {
    const est = await getJSON('/fee-estimates');
    const e = Number(est['6'] ?? est['3'] ?? est['1'] ?? 2);
    feeRate = Number.isFinite(e) && e > 0 && e < 2000 ? Math.max(1, Math.ceil(e * 10) / 10) : 2; // the server is not trusted
  } catch { feeRate = 2; }
  // Anti-fee-sniping: lock the sweep to the current height, as Bitcoin Core does.
  let lockTime = 0;
  try {
    const r = await fetchServer('/blocks/tip/height');
    const h = Number((await r.text()).trim());
    if (r.ok && Number.isInteger(h) && h > 0 && h <= V.MAX_LOCK_HEIGHT) lockTime = h;
  } catch { /* no lock: still valid, just without the anti-sniping hint */ }
  const nextFree = lastUsed + 1; // combining goes to the first card after the last one ever used
  const nextFreeAddress = V.addresses(map, S.net, nextFree, 1)[0].address;
  return { utxos, txs, total: utxos.reduce((t, u) => t + u.amount, 0n), wallet: V.walletFingerprint(map), scanned: from, feeRate, lockTime, nextFree, nextFreeAddress, cutoff, ignored };
}

const ACT = {
  tab: (el) => { S.tab = el.dataset.tab; render(); },
  restart: () => { S.code = ''; S.found = null; S.tab = 'balance'; S.txid = ''; S.where = ''; render(); },
  find: async () => {
    readServer();
    S.map = val('map').trim();
    S.batch = Math.max(1, Number(val('batch')) || 1);
    // The wallet map says which network it is for (coin 0 = real bitcoin, 1 = practice).
    const coin = /\/48h\/(\d)h\//.exec(S.map)?.[1];
    const want = coin === '0' ? 'mainnet' : coin === '1' && S.net === 'mainnet' ? 'testnet' : S.net;
    if (want !== S.net) {
      if (S.server !== SERVERS[S.net]) { S.err = `This wallet map is for ${NET_LABEL[want]}, but your own server is set for ${NET_LABEL[S.net]}. Choose ${NET_LABEL[want]} and that network's server.`; return render(); }
      S.server = SERVERS[want];
      S.net = want;
    }
    try { V.parseWalletMap(S.map, S.net); } catch (e) { S.err = e.message; return render(); }
    S.busy = 'Looking up your receive cards…';
    S.found = null;
    render();
    try {
      S.found = await findDeposits();
      S.feeRate = S.found.feeRate;
      defaultPicks(S.found, S.feeRate);
    } catch (e) { S.err = 'Could not reach the server: ' + e.message; }
    S.busy = '';
    render();
  },
  make: () => {
    const f = S.found;
    if (S.where !== 'combine') S.dest = val('dest').trim();
    const dest = S.where === 'combine' ? f.nextFreeAddress : S.dest;
    const rate = Number(val('fee'));
    if (!(rate >= 1)) { S.err = 'Fee rate must be at least 1 sat/vB.'; return render(); }
    S.feeRate = rate;
    const use = picked();
    if (!use.length) { S.err = 'Tick at least one deposit.'; return render(); }
    const top = Math.max(...use.map((u) => u.index));
    if (S.where === 'combine' && f.nextFree > top + V.COMBINE_AHEAD) { S.err = `Combining goes to receive card #${f.nextFree + 1}, too far beyond the ticked deposits (the last is on card #${top + 1}). Tick the deposits on the higher cards too.`; return render(); }
    try {
      const built = V.buildSweep(S.map, S.net, use, dest, { feeRate: rate, lockTime: f.lockTime });
      const txs = Object.fromEntries(use.map((u) => [u.txid, f.txs[u.txid]]));
      S.code = V.encodeSweepCode({ network: S.net, wallet: f.wallet, destination: dest, fee: built.fee, lockTime: f.lockTime, utxos: use, txs, toCard: S.where === 'combine' ? f.nextFree : undefined });
    } catch (e) { S.err = /address|Address|bech32|checksum|prefix/i.test(e.message) ? 'That address is not valid for ' + NET_LABEL[S.net] + '.' : e.message; }
    render();
  },
  bump: async () => {
    S.oldCode = val('oldcode').trim();
    const rate = Number(val('bumpfee'));
    S.bumped = null;
    if (!(rate >= 1)) { S.err = 'Fee rate must be at least 1 sat/vB.'; return render(); }
    S.bumpRate = rate;
    try {
      let code = S.oldCode;
      if (!/^3KSWEEP/i.test(code)) {
        // A signed transaction: fetch its deposits' earlier transactions and rebuild the sweep code from it.
        const hex = code.replace(/\s+/g, '').toLowerCase();
        if (!/^(?:[0-9a-f]{2})+$/.test(hex)) throw new Error('Paste a 3keys sweep code or a signed transaction.');
        const map = val('bumpmap').trim();
        if (!map) throw new Error('A signed transaction also needs the wallet map: scan the QR on your map sheet.');
        const coin = /\/48h\/(\d)h\//.exec(map)?.[1];
        if ((coin === '0') !== (S.net === 'mainnet')) throw new Error(`This wallet map is for ${(coin === '0') ? NET_LABEL.mainnet : NET_LABEL.testnet}: choose that network at the top of this page.`);
        readServer();
        S.busy = 'Fetching the deposits\' earlier transactions…';
        render();
        const ids = [...new Set(V.inputTxids(hex))];
        const prev = {};
        for (const id of ids) {
          const t = (await getText(`/tx/${id}/hex`)).trim().toLowerCase();
          if (!/^(?:[0-9a-f]{2})+$/.test(t) || V.rawTxid(t) !== id) throw new Error('the server sent a transaction that does not match its id');
          prev[id] = t;
        }
        code = V.sweepCodeFromSigned(hex, map, S.net, prev);
      }
      let height;
      try { const r = await fetchServer('/blocks/tip/height'); const h = Number((await r.text()).trim()); if (r.ok && Number.isInteger(h)) height = h; } catch {}
      S.bumped = V.bumpSweepCode(code, rate, height);
    } catch (e) { S.err = e.message; }
    S.busy = '';
    render();
  },
  copy: async (el) => {
    try { await navigator.clipboard.writeText(val(el.dataset.src)); el.textContent = 'Copied'; } catch { document.getElementById(el.dataset.src).select(); }
  },
  download: (el) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([val(el.dataset.src)], { type: 'text/plain' }));
    a.download = el.dataset.name;
    a.click();
  },
  send: async () => {
    readServer();
    const file = document.getElementById('hexfile')?.files[0];
    const hex = (file ? await file.text() : val('hex')).trim().toLowerCase();
    if (!/^[0-9a-f]+$/.test(hex)) { S.err = 'That is not a signed transaction.'; return render(); }
    S.busy = 'Broadcasting…';
    render();
    try {
      const r = await fetchServer('/tx', { method: 'POST', body: hex });
      const text = await r.text();
      if (!r.ok) throw new Error(text);
      if (text.trim() !== V.rawTxid(hex)) throw new Error('the server answered with an id that is not this transaction\'s. Check your own wallet before trusting it.');
      S.txid = text.trim();
      S.sentHex = hex; // Raise fee can start from it
    } catch (e) { S.err = 'Broadcast failed: ' + e.message; }
    S.busy = '';
    render();
  },
};

app.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  Promise.resolve().then(() => ACT[el.dataset.act](el)).catch((err) => { S.err = err.message; S.busy = ''; render(); });
});
app.addEventListener('change', (e) => {
  if (e.target.classList.contains('pick') && S.found) { S.found.utxos[Number(e.target.dataset.i)].use = e.target.checked; keepFields(); render(); }
  if (e.target.name === 'where') { keepFields(); S.where = e.target.value; render(); }
  if (e.target.id === 'net') { S.map = val('map') || S.map; const own = S.server && !Object.values(SERVERS).includes(S.server); S.net = e.target.value; if (!own) S.server = SERVERS[S.net]; else S.err = 'Your own server is still set. Make sure it is for this network.'; S.found = null; render(); }
});

// A "check balance" QR from a map sheet opens this page with the wallet map in the URL fragment (a fragment is
// never sent to a server). Pre-fill it and land on Balance; the person taps Check balance to reach the network.
try {
  const m = /^b=([\s\S]+)$/.exec(location.hash.replace(/^#/, ''));
  if (m) {
    const map = decodeURIComponent(m[1]);
    const coin = /\/48h\/(\d)h\//.exec(map)?.[1];
    const net = coin === '0' ? 'mainnet' : 'testnet';
    V.parseWalletMap(map, net); // validate before trusting the link
    S.map = map; S.net = net; S.server = SERVERS[net]; S.tab = 'balance';
    history.replaceState(null, '', location.pathname + location.search); // keep the map out of history and the address bar
  }
} catch { /* a bad link: ignore it and show the empty form */ }

render();
