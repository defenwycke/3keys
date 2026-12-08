// 3keys ONLINE helper. It never asks for key words or passphrases.
// It does two things: find the vault's deposits and write a sweep code; broadcast a signed sweep.
import * as V from '../src/vault.js';
import { logo } from './logo.js';
import { qrBlock } from './qrpass.js';
import { scanButton } from './scan.js';

const SERVERS = {
  mainnet: 'https://mempool.space/api',
  testnet: 'https://mempool.space/signet/api',
  regtest: 'http://127.0.0.1:3002',
};
const NET_LABEL = { mainnet: 'Bitcoin', testnet: 'Testnet / Signet (practice)', regtest: 'Regtest (developers)' };
const GAP = 20;

const S = { tab: 'prepare', net: 'testnet', server: SERVERS.testnet, map: '', batch: 1, dest: '', found: null, feeRate: null, code: '', err: '', busy: '', txid: '' };
const app = document.getElementById('app');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const val = (id) => (document.getElementById(id) || {}).value || '';
const group4 = (a) => a.match(/.{1,4}/g).join(' ');
const btcAmt = (sats) => (Number(sats) / 1e8).toFixed(8);

function render() {
  app.innerHTML = `
  <div class="bar"><a href="#" class="brand" data-act="restart" aria-label="Online helper start">${logo()}3KEYS · ONLINE HELPER <span class="ver">v${__VERSION__}</span></a><span class="status on">NEVER TYPE KEY WORDS HERE</span></div>
  <div class="strip"><span><b>Experimental, not yet reviewed:</b> practice coins only, no real bitcoin yet.</span></div>
  <p class="muted">This page only reads the public blockchain. Your key cards are used in the offline page, never here.</p>
  <div class="row"><button class="${S.tab === 'prepare' ? '' : 'ghost'}" data-act="tab" data-tab="prepare">1 · Prepare sweep</button>
  <span class="tab2" title="Signing happens on the offline page, with 2 key cards">2 · Sign offline</span>
  <button class="${S.tab === 'broadcast' ? '' : 'ghost'}" data-act="tab" data-tab="broadcast">3 · Broadcast</button>
  <button class="${S.tab === 'bump' ? '' : 'ghost'}" data-act="tab" data-tab="bump">Raise fee</button></div>
  ${S.err ? `<div class="panel warn"><span class="bad">${esc(S.err)}</span></div>` : ''}
  ${S.busy ? `<div class="panel"><b id="busy">${esc(S.busy)}</b></div>` : ''}
  ${S.tab === 'prepare' ? prepare() : S.tab === 'bump' ? bump() : broadcast()}`;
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
    <textarea id="map" class="mono" placeholder="wsh(sortedmulti(2,…))#…">${esc(S.map)}</textarea>
        ${scanButton('map')}
    <label for="batch">Receive batches printed</label>
    <input id="batch" type="number" min="1" max="50" value="${S.batch}">
    <div class="row"><button data-act="find">Find deposits</button></div>
  </div>
  ${f ? `<div class="panel">
    <h2>${f.utxos.length} deposit${f.utxos.length === 1 ? '' : 's'} · ${btcAmt(f.total)} BTC</h2>
    <p class="muted">Wallet <b class="mono">${f.wallet}</b> · checked receive cards #1–${f.scanned}</p>
    <table>${f.utxos.map((u) => `<tr><td>Card #${u.index + 1}</td><td class="mono">${btcAmt(u.amount)} BTC</td><td class="muted">${u.confirmed ? 'confirmed' : 'unconfirmed'}</td></tr>`).join('')}</table>
    ${f.utxos.length ? `
    <label for="dest">Send everything to (your own wallet's address)</label>
    <input id="dest" class="mono" value="${esc(S.dest)}" autocomplete="off" spellcheck="false">
    ${scanButton('dest')}
    <label for="fee">Fee rate (sat/vB)</label>
    <input id="fee" type="number" min="1" step="0.1" value="${S.feeRate ?? ''}">
    <p class="muted">Estimated size ${V.sweepVsize(f.utxos.length)} vB.</p>
    <div class="row"><button data-act="make">Make sweep code</button></div>` : '<p>Nothing to sweep yet.</p>'}
  </div>` : ''}`;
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
    ${S.txid ? `<p class="ok">Sent. Transaction id:</p><p class="mono addr">${esc(S.txid)}</p><p><b>Check it in your own wallet:</b> the amount must arrive there. This server could be lying, so its word is not enough. Once it has arrived, run <b>Find deposits</b> again (with another server if you can): it must show nothing left. Then write "Swept on" on your map sheet. Keep the key cards until nothing more has arrived for a year. If it stays unconfirmed because fees rose, use <b>Raise fee</b>.</p>` : ''}
  </div>`;
}

function bump() {
  const b = S.bumped;
  return `<div class="panel">
    <h2>Raise the fee of a stuck sweep</h2>
    <p class="muted">Paste the sweep code the stuck sweep was signed from. The new code spends the same deposits to the same address with a higher fee; once signed and broadcast, it replaces the stuck one.</p>
    <label for="oldcode">Earlier sweep code</label>
    <textarea id="oldcode" class="mono" style="min-height:100px">${esc(S.oldCode || S.code)}</textarea>
        ${scanButton('oldcode')}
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
const getJSON = (path) => getFrom(path, (r) => r.json());
const getText = (path) => getFrom(path, (r) => r.text());
async function getFrom(path, read) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await slot(async () => {
        const r = await fetch(S.server + path);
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
  for (;;) {
    const addrs = V.addresses(map, S.net, from, GAP);
    let done = 0;
    const stats = await Promise.all(addrs.map(async (a) => {
      const info = await getJSON(`/address/${a.address}`);
      progress(`Looking up receive cards #${from + 1}–${from + GAP}: ${++done} of ${GAP}…`);
      const used = info.chain_stats.tx_count + info.mempool_stats.tx_count > 0;
      const list = used ? await getJSON(`/address/${a.address}/utxo`) : [];
      return { a, used, list };
    }));
    for (const s of stats) for (const u of s.list) {
      // The server is not trusted: only well-formed ids and numbers get any further.
      if (!/^[0-9a-f]{64}$/.test(u.txid) || !Number.isInteger(u.vout) || u.vout < 0 || !Number.isSafeInteger(u.value) || u.value < 0) throw new Error('the server sent a malformed deposit');
      utxos.push({ txid: u.txid, vout: u.vout, amount: BigInt(u.value), index: s.a.index, confirmed: !!(u.status && u.status.confirmed) });
    }
    from += GAP;
    // Past the printed batches, stop only after 2 unused batches in a row: a skipped batch must not hide later deposits.
    emptyRun = stats.some((s) => s.used) ? 0 : emptyRun + 1;
    if (from >= S.batch * GAP && emptyRun >= 2) break;
    if (from > 2000) break;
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
  let feeRate = null;
  try {
    const est = await getJSON('/fee-estimates');
    feeRate = Math.max(1, Math.ceil((est['6'] ?? est['3'] ?? est['1'] ?? 2) * 10) / 10);
  } catch { feeRate = 2; }
  // Anti-fee-sniping: lock the sweep to the current height, as Bitcoin Core does.
  let lockTime = 0;
  try {
    const r = await fetch(S.server + '/blocks/tip/height');
    const h = Number((await r.text()).trim());
    if (r.ok && Number.isInteger(h) && h > 0 && h <= V.MAX_LOCK_HEIGHT) lockTime = h;
  } catch { /* no lock: still valid, just without the anti-sniping hint */ }
  return { utxos, txs, total: utxos.reduce((t, u) => t + u.amount, 0n), wallet: V.walletFingerprint(map), scanned: from, feeRate, lockTime };
}

const ACT = {
  tab: (el) => { S.tab = el.dataset.tab; render(); },
  restart: () => { S.code = ''; S.found = null; S.tab = 'prepare'; S.txid = ''; render(); },
  find: async () => {
    readServer();
    S.map = val('map').trim();
    S.batch = Math.max(1, Number(val('batch')) || 1);
    try { V.parseWalletMap(S.map, S.net); } catch (e) { S.err = e.message; return render(); }
    S.busy = 'Looking up your receive cards…';
    S.found = null;
    render();
    try {
      S.found = await findDeposits();
      S.feeRate = S.found.feeRate;
    } catch (e) { S.err = 'Could not reach the server: ' + e.message; }
    S.busy = '';
    render();
  },
  make: () => {
    const f = S.found;
    S.dest = val('dest').trim();
    const rate = Number(val('fee'));
    if (!(rate >= 1)) { S.err = 'Fee rate must be at least 1 sat/vB.'; return render(); }
    S.feeRate = rate;
    try {
      const built = V.buildSweep(S.map, S.net, f.utxos, S.dest, { feeRate: rate, lockTime: f.lockTime });
      S.code = V.encodeSweepCode({ network: S.net, wallet: f.wallet, destination: S.dest, fee: built.fee, lockTime: f.lockTime, utxos: f.utxos, txs: f.txs });
    } catch (e) { S.err = /address|Address|bech32|checksum|prefix/i.test(e.message) ? 'That address is not valid for ' + NET_LABEL[S.net] + '.' : e.message; }
    render();
  },
  bump: () => {
    S.oldCode = val('oldcode').trim();
    const rate = Number(val('bumpfee'));
    S.bumped = null;
    if (!(rate >= 1)) { S.err = 'Fee rate must be at least 1 sat/vB.'; return render(); }
    S.bumpRate = rate;
    try { S.bumped = V.bumpSweepCode(S.oldCode, rate); } catch (e) { S.err = e.message; }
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
      const r = await fetch(S.server + '/tx', { method: 'POST', body: hex });
      const text = await r.text();
      if (!r.ok) throw new Error(text);
      S.txid = text.trim();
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
  if (e.target.id === 'net') { S.map = val('map') || S.map; S.net = e.target.value; S.server = SERVERS[S.net]; S.found = null; render(); }
});

render();
