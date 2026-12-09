// 3keys offline page. The page's Content-Security-Policy blocks fetch and loads, but not every way out (WebRTC, navigation):
// only airplane mode does, so the screens that show or take words refuse to run while the device is online.
import * as V from '../src/vault.js';
import encodeQR from 'qr';
import { scanButton } from './scan.js';
import { wordPad, refreshPads } from './wordpad.js';
import { wordmark, logo } from './logo.js';
import { qrBlock } from './qrpass.js';
import { sha256 } from '@noble/hashes/sha2.js';

const NET_LABEL = { mainnet: 'Bitcoin', testnet: 'Testnet / Signet (practice)', regtest: 'Regtest (developers)' };
const MIN_ROLLS = 50; // 50 rolls of a d6 ~ 129 bits

const S = {
  net: 'testnet', // practice coins by default until the review round is done
  name: '',
  screen: 'home',
  map: null, // wallet map of the vault made or loaded in this session
  c: null, // create flow state
  keysWithMap: null, // true: the key cards carry the wallet map QR (made on one device); false: separate wallet map cards; null: not known
  chk: null, // check flow state
  err: '',
};

const app = document.getElementById('app');
// Never run inside another site's frame: it could lay its own buttons over this page.
if (window.top !== window.self) {
  app.textContent = '3keys does not run inside another page. Open it on its own, from its own address or saved file.';
  throw new Error('framed');
}
// Nor when another page opened it: an opener on the same site could read what is typed here, and any opener can
// later send this tab to a look-alike page.
if (window.opener) {
  try { window.opener = null; } catch {}
  app.textContent = '3keys was opened by another page. Close this tab and open 3keys on its own: type its address, or open your saved file.';
  throw new Error('opened by another page');
}
const printEl = document.getElementById('print');

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const val = (id) => (document.getElementById(id) || {}).value || '';
const qr = (text, ecc = 'medium') => encodeQR(text, 'svg', { ecc });
// The hosted balance checker, for the "scan to check balance" QR on the map sheet. The dev build points at /next/.
const SITE = __CHANNEL__ === 'next' ? 'https://defenwycke.github.io/3keys/next' : 'https://defenwycke.github.io/3keys';
// The wallet map rides in the URL fragment (after #), which browsers never send to a server: the xpubs stay on-device.
const balanceLink = (map) => `${SITE}/3keys-online.html#b=${encodeURIComponent(map)}`;
const group4 = (a) => a.match(/.{1,4}/g).join(' ');
// The vault name is only a label on the printed paper: not part of the keys or the wallet map.
const named = (fp) => (S.name ? `${esc(S.name)} · ${fp}` : fp);
const nameField = () => `
  <label for="vname">Vault name <span class="muted">(optional)</span></label>
  <input id="vname" maxlength="24" autocomplete="off" spellcheck="false" value="${esc(S.name)}" placeholder="for example Vault A">
  <p class="muted">Printed next to the wallet fingerprint, to tell your vaults apart. Pick a plain name: anyone who sees a receive card sees it. You can change it and print the papers again any time, under Check my cards.</p>`;
// Vault birthday: the date it was made, and (real bitcoin only) the block height estimated from this
// device's clock, since an offline device cannot ask the network. Tells a recovery wallet where to start looking.
const dmy = (d) => `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`;
function vaultBorn() {
  const now = new Date();
  if (now.getFullYear() < 2025) return { date: null, height: null }; // the clock is clearly wrong
  const height = S.net === 'mainnet' ? Math.floor(840000 + (now.getTime() / 1000 - 1713571767) / 600) : null;
  return { date: dmy(now), height };
}
const btc = (sats) => (Number(sats) / 1e8).toFixed(8);
// ---------------- shell ----------------

// The network can be changed only where nothing is being made; elsewhere it is shown.
const NET_SCREENS = ['home', 'check', 'refill', 'sweep', 'multi', 'combine', 'about'];

function shell(body) {
  const online = navigator.onLine;
  return `
  ${__CHANNEL__ === 'next' ? '<div class="devbuild"><b>Development build, not a signed release.</b> For testing only, never for real bitcoin. The signed release is at defenwycke.github.io/3keys/</div>' : ''}
  <div class="bar">
    <a href="#" class="brand" data-act="home" aria-label="3keys home">${wordmark()} <span class="ver">v${__VERSION__}</span></a>
    ${online ? '<a href="#" data-act="goAbout" class="status on">ONLINE: turn on airplane mode</a>' : '<span class="status off">OFFLINE</span>'}
  </div>
  <div class="strip"><span>${S.net === 'mainnet' ? '<b>REAL BITCOIN.</b> Release candidate: review the code yourself before trusting it with savings.' : '<b>Practice coins.</b> Release candidate — independent review welcome before 1.0.0.'}</span>
  ${NET_SCREENS.includes(S.screen) && !loaded() ? `<span class="netpick"><label for="net">Network</label><select id="net">${Object.keys(NET_LABEL).map((n) => `<option value="${n}" ${n === S.net ? 'selected' : ''}>${esc(NET_LABEL[n])}</option>`).join('')}</select></span>` : `<span>${esc(NET_LABEL[S.net])}</span>`}</div>
  ${S.err ? `<div class="panel warn"><span class="bad">${esc(S.err)}</span></div>` : ''}
  ${body}
  <p class="muted vfoot">3keys v${__VERSION__}. Check this file against SHA256SUMS at github.com/defenwycke/3keys before you trust it.</p>`;
}

// Once a wallet map or sweep is loaded, its network decides, and the picker goes away.
const loaded = () => (S.screen === 'check' && !!(S.chk?.parsed || S.chk?.keys?.length || (S.chk?.rebuild && S.chk.fp))) || (S.screen === 'sweep' && !!S.sw && S.sw.step !== 'load');
function followLoaded() {
  if (S.screen === 'check' && S.chk?.map) netFromMap(S.chk.map);
  if (S.screen === 'sweep' && S.sw?.map) netFromMap(S.sw.map);
}

// Screens that show or take key words. A page cannot stop every way out (a call connection, a jump to another
// page), only airplane mode can, so these refuse to run online. Practice coins may override, to try it out.
function keyScreen() {
  if (S.screen === 'create') return !!S.c && ['dice', 'words', 'pass', 'quick'].includes(S.c.step);
  if (S.screen === 'check') return (!!S.chk?.parsed && S.chk.verified.length < 3) || (!!S.chk?.rebuild && !!S.chk.fp && S.chk.keys.length < 3);
  if (S.screen === 'sweep') return S.sw?.step === 'key';
  return false;
}
// The override holds for one network only, and is cleared on Home.
const blocked = () => keyScreen() && navigator.onLine && S.allowOnline !== S.net;
const BLOCK = () => `
  <h1>Turn on airplane mode</h1>
  <div class="panel warn">
    <p>The next step shows or uses key words, and this device is online. A web page cannot shut every way out, only airplane mode can. Turn on airplane mode, and turn off Wi-Fi and Bluetooth: this page carries on by itself.</p>
    ${S.net !== 'mainnet' ? '<p class="muted">Only trying it out with practice coins? <a href="#" data-act="allowOnline">I understand the risk: continue online</a></p>'
      : `<details class="muted"><summary>My device is in airplane mode, but this still says online</summary>
        <p>Some computers report "online" while a VPN or a virtual network adapter is switched on, even with Wi-Fi off. Unplug the network cable and switch off Wi-Fi and Bluetooth first. If it still shows this screen, type <b>my device is offline</b> to continue.</p>
        <input id="offlineok" autocomplete="off" autocapitalize="off" spellcheck="false"><div class="row"><button class="ghost" data-act="allowOnline">Continue</button></div>
      </details>`}
    <div class="row"><button class="ghost" data-act="${S.screen === 'create' && S.c?.step === 'words' && S.c.sec?.length === 3 ? 'backToPrint' : 'home'}">Back</button></div>
  </div>`;

function render() {
  followLoaded();
  const isBlocked = blocked();
  S.blockNet = isBlocked ? S.net : null; // the override covers the network this block screen was drawn for, nothing else
  const view = isBlocked ? BLOCK : VIEWS[S.screen] || VIEWS.home;
  app.innerHTML = shell(view());
  S.err = '';
  const f = app.querySelector('[autofocus]');
  if (f) f.focus();
  if (S.keep) {
    // A failed check or signature keeps what was entered, so 12 words need not be tapped in again.
    const k = S.keep;
    S.keep = null;
    const w = document.getElementById('words'), p = document.getElementById('pass'), pad = app.querySelector('.wordpad');
    if (w) w.value = k.words;
    if (p) p.value = k.pass;
    if (pad && k.passWrong) pad.dataset.target = 'pass';
  }
  refreshPads(app);
  if (document.getElementById('rolls')?.value) updateRolls();
}

function go(screen) {
  if (screen !== S.screen) closePrint(); // a preview never stays behind on another screen
  S.screen = screen;
  window.scrollTo(0, 0);
  render();
}

// ---------------- views ----------------

const VIEWS = {
  about: () => `
    <h1>How 3keys works</h1>
    <p class="muted">The short version is right here — about a minute. Open any section below when you want more.</p>
    <p>3keys keeps your bitcoin in a vault made of paper. You fill it by paying bitcoin to it. It opens with any <b>2 of its 3 key cards</b>, and when it opens, all the bitcoin leaves at once — that one move out is called a <b>sweep</b>.</p>
    <p>This is real self-custody: no company holds your coins, and no one can get them back for you if you lose the cards. Looking after the cards is the whole job — that is the trade for depending on no one.</p>
    ${vaultDiagram()}
    <div class="panel">
      <h2>What you'll do</h2>
      <ol>
        <li><b>Cut</b> out the 3 key cards.</li>
        <li><b>Write</b> 12 words on each card by hand — one card at a time, in its colour. The words are the keys.</li>
        <li><b>Check</b> each card: the page proves all 3 open this vault. Then the receive cards print.</li>
        <li><b>Hide</b> the 3 cards in 3 different places, never two together.</li>
        <li><b>Receive:</b> give a receive card to whoever is paying you, then tick it off.</li>
        <li><b>Keep the map sheet</b> somewhere safe, away from the key cards — it records where they are, so it must not sit next to one.</li>
      </ol>
      <p>You do not need to move money to test it. <b>Check</b> (step 3) already proves all 3 cards open this vault. To watch a payment arrive, send a little to receive card #1 and <b>check the balance</b> — that stays private, while sweeping would publish that address's keys on-chain. To rehearse a sweep itself, use the free practice kit. One day you <b>sweep it all</b> to your own wallet, and it is done.</p>
    </div>
    <div class="panel">
      <h2>Three rules that keep it safe</h2>
      <ul>
        <li><b>Never</b> photograph your words or type them into a website. Only ever enter them on a device in airplane mode.</li>
        <li><b>Never</b> keep 2 key cards in the same place.</li>
        <li><b>Nobody genuine</b> will ever ask for your words. Anyone who does is a thief — 3keys has no support desk.</li>
      </ul>
    </div>
    <details class="panel more"><summary><b>Getting your bitcoin out — to spend or move it</b></summary>
      <p>A vault opens once, and fully. You don't pay a shop straight from it. To spend or move your bitcoin, you <b>sweep the whole vault into your everyday wallet</b> — a hardware wallet or a wallet app — and spend from there.</p>
      <ol>
        <li>In your everyday wallet, copy a <b>receive address</b>.</li>
        <li>Open the <b>online helper</b>, go to <b>Prepare sweep</b>, scan the wallet map, <b>Find deposits</b>, and paste that address. It makes a <b>sweep code</b> — it holds no keys and cannot spend.</li>
        <li>On this page, in airplane mode, open <b>Sweep</b>, check the address, and sign with <b>any 2 key cards</b>.</li>
        <li>Back online, broadcast it. The bitcoin arrives in your everyday wallet, and the vault is empty and retired.</li>
      </ol>
      <p>Only combining small deposits, or testing with a little first? Use the helper's <b>Move within this vault</b>: it moves the coins to one of your own receive cards, so the vault stays a vault.</p>
    </details>
    <details class="panel more"><summary><b>What's in the kit</b></summary>
      <ul>
        <li><b>3 key cards.</b> Each has 12 words written by hand. Any 2 cards open the vault; 1 card alone opens nothing.</li>
        <li>Each key card also carries the <b>wallet map</b> QR — a code that lets a wallet find your vault, but can never spend. On an online device, scan it from the map sheet, never from a key card (the words would be in view of the camera). (Make each key on its own device instead, and the map comes on 3 separate wallet map cards, one with each key card.)</li>
        <li><b>20 receive cards.</b> Each holds one address. Give one to whoever is paying you, then tick it off. Print more any time.</li>
        <li><b>A map sheet</b> (where everything is kept), a <b>check-your-balance sheet</b> (scan it with your phone to see what is in the vault), and a <b>recovery guide</b> (how to open the vault, with or without 3keys).</li>
        <li><b>Extra safe vaults</b> also get a <b>passphrase</b> for each key card, written in a sealed passphrase letter.</li>
      </ul>
    </details>
    <details class="panel more"><summary><b>What you need</b></summary>
      <ul>
        <li>A device that stays offline while you make the keys: an old phone, a guest profile you remove afterwards, or a computer started from a Tails USB stick.</li>
        <li>A printer. The wallet map is a long code that is printed, not copied by hand.</li>
        <li>3 safe places, far enough apart that one fire or burglary reaches only one: for example home, a family member, a bank box.</li>
        <li>About 20 minutes.</li>
      </ul>
    </details>
    <details class="panel more"><summary><b>Try it first, with free practice coins</b></summary>
      <ol>
        <li>Leave the network on <b>Testnet / Signet (practice)</b>. Create a vault and choose <b>Printed practice kit</b>: everything is made and printed at once.</li>
        <li>Get free practice coins from a signet faucet (search "signet faucet") and send them to receive card #1.</li>
        <li>About 10 minutes later, scan the <b>check-your-balance sheet</b> with your phone and tap <b>Check balance</b>.</li>
        <li>Sweep to a second practice kit's receive card #1: make the sweep code in the online helper, sign it on this page with 2 of the printed key cards, then broadcast it.</li>
      </ol>
      <p class="muted">Practice coins are worth nothing, so mistakes cost nothing. Once it all makes sense, make a real vault with handwritten cards.</p>
    </details>
    <details class="panel more"><summary><b>Keeping it safe over the years</b></summary>
      <ul>
        <li><b>Losing 1 card is fine:</b> sweep with the other 2 into a new vault, soon.</li>
        <li>Fewer, larger deposits are cheaper to sweep: every deposit adds to the fee of opening the vault.</li>
        <li><b>Make the paper last.</b> Print on card with a laser printer (inkjet runs when wet, receipt printers fade). Write the words with a black pigment or archival pen, never pencil. Keep each card in a waterproof sleeve. For fire, you can also stamp a card's 12 words into a steel plate and keep it <b>with that card</b>, never with another one.</li>
        <li><b>Once a year,</b> look at each card where the map sheet says it is: still there, still readable. Scan the check-your-balance sheet to see the balance (no words needed). Every few years, or if a card looks worn, run <b>Check my cards</b> on a device in airplane mode, as when you made the vault (with a Quick vault, check one card at a time on different days if you can). Copy a worn card onto a fresh printed one, check the new one, then destroy the old one: shred or burn it, never just bin it.</li>
      </ul>
    </details>
    <details class="panel more"><summary><b>What it protects against, and what it doesn't</b></summary>
      <p>It protects you if one card is lost, burnt or stolen, if an exchange fails, and if 3keys itself disappears. It does <b>not</b> protect against a device with malware on it while you make or use the keys: that is why it must happen on a device that never goes online again.</p>
      <p>If you already own a hardware wallet, use it: it keeps keys off ordinary phones and computers. 3keys is for saving without one.</p>
      <p class="muted">iPhone: there is no guest profile, and a saved page will not run. Open this page in Safari, turn on airplane mode before you create keys, and never screenshot the words: screenshots go to iCloud.</p>
    </details>
    <details class="panel more"><summary><b>If 3keys disappears</b></summary>
      <p>A 3keys vault is a standard Bitcoin 2-of-3 multisig wallet. Sparrow, Electrum or Bitcoin Core can open it with 2 key cards and the wallet map. The recovery guide in your kit has the steps. You never depend on this website.</p>
    </details>
    <div class="row"><button data-act="startCreate">Create a vault</button><button class="ghost" data-act="home">Back</button></div>`,

  home: () => `
    <h1>A paper vault for your bitcoin</h1>
    <p>Three key cards. Any two open the vault. Twenty receive cards to fill it. One way out by design: sweep everything to your own wallet.</p>
    <p><a href="#" data-act="goAbout"><b>New here? How 3keys works</b></a> <span class="muted">(a quick read)</span></p>
    <details class="panel before">
      <summary><b>Before you start:</b> use a device that never goes online again</summary>
      <p class="muted">Create and check your cards on a device that will <b>never go online again</b>, or that you will wipe afterwards: an old phone you factory-reset when done, or a computer started from a Tails USB stick. On most Android phones the easiest way is a <b>guest profile</b>: switch to Guest, do everything there, then remove the guest, which erases everything it held. Save this page to it, turn on airplane mode, and open it in a private window with no extensions. It never connects to the internet, and will warn you while you are online.</p>
    </details>
    <div class="menu">
      <button data-act="startCreate">Create a new vault<small>Make 3 key cards and print your kit, in one go</small></button>
      <button class="ghost" data-act="startCheck">Check my cards<small>Prove every card opens this vault, before you fund it</small></button>
      <button class="ghost" data-act="startRefill">More receive cards<small>Print the next 20 from the wallet map. No keys needed</small></button>
      <button class="ghost" data-act="startSweep">Sweep<small>Empty the vault into your own wallet with any 2 key cards</small></button>
    </div>
    <p class="muted" style="margin-top:18px">Extra careful? <a href="#" data-act="goMulti">Make each key on its own device</a>, or continue from a setup code.</p>`,

  create: () => {
    const c = S.c;
    // Drawn only now: this screen never shows online. If the device's randomness fails its check, do not
    // invent a weak passphrase — fall back to one the user types (which needs no device randomness).
    if (c.step === 'pass' && c.pass == null) {
      try { c.pass = V.newPassphrase(); } catch { c.passFail = true; c.own = true; }
    }
    const n = c.k + 1;
    if (c.step === 'mode') return CREATE.mode();
    if (c.step === 'print') return CREATE.print();
    if (c.step === 'quick') return `<div class="panel">${CREATE.quick()}</div>`;
    if (!c.single) {
      // One device: make all 3 keys, print the finished key cards, then write each key's words onto its card.
      if (c.step === 'words') return `${journey(2)}<h1>Write Key ${n} on the <span class="kchip k${n}">${KEYCOL[n - 1]}</span>${KEYGLOSS[n - 1] ? ` <span class="muted">(${KEYGLOSS[n - 1]})</span>` : ''} card</h1><div class="panel">${CREATE.words()}</div>`;
      const names = { dice: 'Roll the dice', pass: 'Choose its passphrase' };
      return `<h1>Make Key ${n} of 3</h1><p class="stepline">Step ${c.step === 'dice' ? 1 : 2} of 2: <b>${names[c.step]}</b></p><div class="panel">${CREATE[c.step]()}</div>`;
    }
    const steps = ['dice', 'words', 'pass'];
    const names = steps.map((st) => ({ dice: 'Roll the dice', words: 'Write the words', pass: 'Passphrase' })[st]);
    const at = steps.indexOf(c.step);
    const bar = `<p class="stepline">Step ${at + 1} of ${steps.length}: <b>${names[at]}</b></p>`;
    return `<h1>Key ${n} of 3</h1>${bar}<div class="panel">${CREATE[c.step]()}</div>`;
  },

  multi: () => `
    <h1>Each key on its own device</h1>
    <p>Any 2 keys can spend, so a device that only ever sees 1 key cannot steal, even if it is compromised. Each device makes one key, then hands a <b>setup code</b> to the next device. The setup code holds no secrets. The device that makes Key 3 finishes the vault.</p>
    <p class="muted">It only protects you if all 3 keys are made on different devices.</p>
    <div class="panel">
      <h2>First device</h2>
      <p class="muted">Print 3 blank key cards first (any device, any time): the words go on them as you make each key.</p>
      <div class="row"><button data-act="startChain">Make Key 1</button><button class="ghost" data-act="printDoc" data-doc="blank">Print blank key cards</button></div>
    </div>
    <div class="panel">
      <h2>Next device: continue from a setup code</h2>
      <textarea id="setup" class="mono" style="min-height:80px" placeholder="3KSETUP1;…"></textarea>
        ${scanButton('setup')}
      <input id="setupfile" type="file" accept=".txt,text/plain" aria-label="Setup code file">
      <div class="row"><button data-act="continueChain">Make the next key</button></div>
    </div>
    <p class="muted">Already have 3 separate key codes? <a href="#" data-act="startCombine">Combine them</a>.</p>
    <div class="row"><button class="ghost" data-act="home">Back</button></div>`,

  handoff: () => {
    const o = S.one;
    return `<h1>Key ${o.n} of 3 is done</h1>
    <div class="panel">
      <p>This device has forgotten Key ${o.n}'s words and passphrase.</p>
      <p>Key ID <b class="mono">${esc(o.id)}</b>: write it on Key card ${o.n} next to "Key ID".</p>
    </div>
    <div class="panel">
      <h2>Setup code for the next device</h2>
      <p>On a <b>different</b> device, open 3keys → "Make each key on its own device" → continue from this code. It holds no secrets.</p>
      <div style="max-width:320px">${qr(o.code, 'medium')}</div>
      <textarea id="keycode" class="mono" readonly style="min-height:100px">${esc(o.code)}</textarea>
      <div class="row"><button data-act="copyKey">Copy</button><button class="ghost" data-act="saveKey">Save as file</button></div>
    </div>
    <div class="panel">
      <p><b>Keep this device.</b> Once the vault is finished and its wallet map cards are printed, check Key card ${o.n} <b>here</b>, with Check my cards: each card is checked on the device that made it, so no device ever sees two keys.</p>
    </div>
    <div class="row"><button class="ghost" data-act="home">Done</button></div>`;
  },

  combine: () => `
    <h1>Combine 3 keys</h1>
    <p class="muted">Paste or open each device's public key code. Never words or passphrases.</p>
    <div class="panel">
      ${[1, 2, 3].map((n) => `
        <label for="kc${n}">Key ${n}</label>
        <textarea id="kc${n}" class="mono" style="min-height:70px" placeholder="3KKEY1;key=${n};…">${esc((S.cmb && S.cmb[n]) || '')}</textarea>
        ${scanButton('kc' + n)}
        <input id="kf${n}" type="file" accept=".txt,text/plain" aria-label="Key ${n} file">`).join('')}
      <div class="row"><button data-act="combine">Combine</button><button class="ghost" data-act="goMulti">Back</button></div>
    </div>`,

  created: () => {
    const fp = V.walletFingerprint(S.map);
    return `${S.printed ? '' : journey(3)}
    <h1>Your vault is ready</h1>
    <div class="panel">
      <p>Wallet fingerprint <span class="muted">(a short ID, so you can tell this vault's papers apart)</span>, printed on every paper.${S.keysWithMap ? '' : ' Write it on each key card too:'}</p>
      <p class="fp mono">${fp}</p>
      ${S.printed
        ? '<p class="bad">Practice kit: the words are printed on the key cards. Anyone holding 2 of them can spend. Practice coins only.</p>'
        : `<p class="muted">The three keys exist only on your cards${S.mode === 'quick' ? '' : ' and in your passphrases'} now. This page has forgotten them.</p>`}
    </div>
    ${S.printed ? `<div class="panel">
      <h2>Next</h2>
      <p>1. Print the kit. 2. Practise: send practice coins to receive card #1, then sweep with 2 of the cards.</p>
      <div class="row"><button data-act="goPrint">Print the kit</button><button class="ghost" data-act="startCheck">Check my cards</button></div>
    </div>` : S.keysWithMap ? `<div class="panel">
      <h2>Next: step 3, check your cards</h2>
      <p>Scan the QR on a <b>printed</b> key card, then enter each card's words. This proves every card opens the vault the paper describes.</p>
      <p>Once all 3 pass, the rest of the kit prints in one go: the 20 receive cards, the map sheet and the recovery guide${letterInKit() ? ', and the passphrase letter' : ''}.</p>
      <div class="row"><button data-act="startCheck">Check my cards</button></div>
      <p class="muted">No time to check now? <a href="#" data-act="goPrint">Print the map sheet and recovery guide</a> first, and check later. The receive cards wait for the check.</p>
    </div>` : `<div class="panel">
      <h2>Next</h2>
      <ol>
        <li><b>Print the 3 wallet map cards</b> (one goes with each key card) and write the wallet fingerprint on each key card.</li>
        <li><b>Check your cards:</b> scan a <b>printed</b> wallet map card, then enter each key card${S.multi ? ' (on its own device if you can)' : ''}. Once all 3 pass, the receive cards print.</li>
      </ol>
      <div class="row"><button data-act="goPrint">Print the kit</button><button class="ghost" data-act="startCheck">Check my cards</button></div>
    </div>`}`;
  },

  print: () => {
    const fp = V.walletFingerprint(S.map);
    return `
    <h1>Print your kit</h1>
    <p class="muted">Wallet <b class="mono">${fp}</b>. ${S.printed ? '<b class="bad">The key cards carry the words: treat them as secret.</b>' : 'Nothing printed here is secret: the words are always handwritten.'}</p>
    <div class="panel">
      ${nameField()}
      <button class="big" data-act="printDoc" data-doc="all">Print everything<small>${kitList()}</small></button>
      ${hasPassphrases() && S.letterEarly ? '<p class="muted">The passphrase letter is not in here: you filled in the copies printed with the key cards. Seal <b>those</b>.</p>' : ''}
      <p><a href="#" data-act="preview">Preview on screen first</a></p>
      ${receiveAllowed() ? '' : `<p class="muted"><b>Receive cards come after the check.</b> Print this kit, then <a href="#" data-act="startCheck">check your cards</a>: scan ${S.keysWithMap ? 'the QR on a printed key card' : 'a printed wallet map card'} and enter each key card. Once all 3 pass, the receive cards print.</p>`}
      <p class="muted" style="margin-top:18px">Or print one item:</p>
      <div class="items">
        ${S.printed ? '<button class="ghost" data-act="printDoc" data-doc="filled">Key cards with words (3)</button>' : S.keysWithMap ? '' : '<button class="ghost" data-act="printDoc" data-doc="mapcards">Wallet map cards (3)</button>'}
        <button class="ghost" data-act="printDoc" data-doc="receive" ${receiveAllowed() ? '' : 'disabled'}>Receive cards #1–20${receiveAllowed() ? '' : ': after the check'}</button>
        <button class="ghost" data-act="printDoc" data-doc="map">Map sheet</button>
        <button class="ghost" data-act="printDoc" data-doc="balance">Check-balance sheet</button>
        <button class="ghost" data-act="printDoc" data-doc="out">Getting-your-bitcoin-out sheet</button>
        <button class="ghost" data-act="printDoc" data-doc="guide">Recovery guide</button>
        ${hasPassphrases() ? `<button class="ghost" data-act="printDoc" data-doc="letter">${S.letterEarly ? 'Passphrase letter: only if you did not fill in the copies printed earlier' : 'Passphrase letter'}</button>` : ''}
        ${S.printed ? '' : S.keysWithMap ? '<button class="ghost" data-act="printDoc" data-doc="keycards">Key cards (3): spares, with the QR and empty lines</button>' : '<button class="ghost" data-act="printDoc" data-doc="blank">Blank key cards (3): spares</button>'}
      </div>
    </div>
    <div class="row"><button class="ghost" data-act="startCheck">Check my cards</button><button class="ghost" data-act="home">Done</button></div>`;
  },

  check: () => {
    const k = S.chk;
    if (k.rebuild) return REBUILD();
    if (!k.parsed) {
      return `${S.made && !S.printed ? journey(3) : ''}<h1>Check my cards</h1>
      <div class="panel">
        <h2>1. Scan the QR on a printed key card</h2>
        ${scanButton('map')}
        <p class="muted">Or a wallet map card. Reading it from paper proves the map you will rely on is printed and correct: with 2 key cards but no wallet map, a vault cannot be opened.</p>
        <label for="map">The wallet map <span class="muted">(fills in when you scan)</span></label>
        <textarea id="map" class="mono" placeholder="Scan the map sheet QR to fill this in"></textarea>
        <label for="mapfp">No camera? Paste or type the wallet map from the recovery guide, then type the wallet fingerprint printed on the card</label>
        <input id="mapfp" class="mono" autocomplete="off" autocorrect="off" autocapitalize="characters" spellcheck="false" placeholder="8 characters" style="max-width:14em">
        <div class="row"><button data-act="loadMap">Load</button><button class="ghost" data-act="home">Back</button></div>
        <p class="muted">No wallet map QR left? <a href="#" data-act="startRebuild">Rebuild the wallet map from all 3 key cards</a>.</p>
      </div>`;
    }
    const addrs = V.addresses(k.map, S.net, 0, 20);
    const done = k.verified.length;
    return `${S.made === k.map && !S.printed ? journey(done === 3 ? 4 : 3) : ''}<h1>Check my cards</h1>
    <div class="panel">
      <p>Wallet fingerprint <b class="mono fp">${V.walletFingerprint(k.map)}</b></p>
      <p class="muted">It must match the fingerprint on every card.</p>
      <p>${[1, 2, 3].map((i) => (k.verified.includes(i) ? `<span class="ok">Key ${i} ✓</span>` : `<span class="muted">Key ${i} not checked</span>`)).join(' &nbsp; ')}</p>
      ${done === 3 ? `<p class="ok">All three cards open this vault. Any two of them can sweep it.</p>
      ${S.made === k.map && !S.restPrinted && !S.printed ? `<h2>Print the rest of the kit</h2>
      <button class="big" data-act="printDoc" data-doc="all">Print the rest of the kit<small>${kitList()}</small></button>
      <div class="row"><button class="ghost" data-act="printDoc" data-doc="receive">Receive cards #1–20 only</button></div>`
      : `<div class="row"><button data-act="printDoc" data-doc="receive">Print receive cards #1–20</button></div>`}
      <h2>Then</h2>
      <ul>
        <li><b>Hide the cards.</b> Put each key card in a different location, write the locations on the map sheet, and never keep two together.</li>
        <li><b>Test it with a small amount</b> before you save: send a little to receive card #1. On the online helper's <b>Prepare sweep</b> tab, Find deposits and choose <b>Move within this vault</b>: it goes to the next receive card, signed here with 2 cards. Once it shows on that card, your vault works on the real network.</li>
      </ul>` : done === 2 ? `<p class="ok">Two cards proven: enough to sweep. Check the third too: the receive cards print once all 3 pass.</p>` : ''}
      ${done && done < 3 && S.multi && S.made === k.map ? `<div class="panel">
        <p><b>Each card on its own device?</b> Then check only this device's card here, and the others on their own devices, each against a printed wallet map card. Once every card has passed:</p>
        <label style="font-weight:400"><input type="checkbox" id="othersok" style="width:auto"> The other key cards passed Check on their own devices, against this same wallet fingerprint</label>
        <div class="row"><button class="ghost" data-act="othersChecked">Print receive cards #1–20</button></div>
      </div>` : ''}
    </div>
    ${done < 3 ? `<div class="panel">
      <h2>Check a key card</h2>
      <label for="words">The 12 words on the card</label>
      <textarea id="words" inputmode="none" autocomplete="off" autocapitalize="off" spellcheck="false"></textarea>
      <label for="pass">Its passphrase <span class="muted">(leave empty for a Quick vault)</span></label>
      <input id="pass" type="text" class="secret" inputmode="none" autocomplete="off" autocapitalize="off" spellcheck="false">
      ${wordPad('words', 'pass')}
      ${k.msg ? `<p class="${k.msgOk ? 'ok' : 'bad'}">${esc(k.msg)}</p>` : ''}
      <div class="row"><button data-act="checkKey">Check this card</button></div>
    </div>` : ''}
    <div class="panel">
      <h2>Receive cards #1–20</h2>
      ${S.checked === k.map ? `<p class="muted">Each must match the printed receive card with the same number.</p>
      <table>${addrs.map((a) => `<tr><td>#${a.index + 1}</td><td class="mono addr">${esc(group4(a.address))}</td></tr>`).join('')}</table>`
      : '<p class="muted">The receive addresses show once all 3 key cards have passed. Never send money to this vault before that.</p>'}
    </div>
    <div class="panel">
      <h2>Print the papers again</h2>
      <p class="muted">Lost the map sheet, the recovery guide or a wallet map card, or want a fresh key card to copy a worn one onto? This wallet map is enough to print them again: no words needed.</p>
      ${S.made === k.map ? '' : `<label style="font-weight:400"><input type="checkbox" id="haspass" style="width:auto" ${S.mode === 'quick' ? '' : 'checked'}> This vault has passphrases (Extra safe)</label>`}
      ${nameField()}
      <div class="items">
        <button class="ghost" data-act="reprint" data-doc="keycards">Key cards (3): with the QR, empty lines</button>
        <button class="ghost" data-act="reprint" data-doc="mapcards">Wallet map cards (3)</button>
        <button class="ghost" data-act="reprint" data-doc="map">Map sheet</button>
        <button class="ghost" data-act="reprint" data-doc="balance">Check-balance sheet</button>
        <button class="ghost" data-act="reprint" data-doc="out">Getting-your-bitcoin-out sheet</button>
        <button class="ghost" data-act="reprint" data-doc="guide">Recovery guide</button>
      </div>
    </div>
    <div class="row"><button class="ghost" data-act="home">Done</button></div>`;
  },

  refill: () => `
    <h1>More receive cards</h1>
    <div class="panel">
      <label for="map">Wallet map</label>
      <textarea id="map" class="mono" placeholder="Scan the map sheet QR to fill this in" autofocus>${esc(S.map || '')}</textarea>
        ${scanButton('map')}
      <label for="batch">Batch</label>
      <select id="batch"><option value="">Choose the next batch…</option>${[2, 3, 4, 5, 6, 7, 8, 9, 10].map((b) => `<option value="${b}">Batch ${b}: cards #${(b - 1) * 20 + 1}–${b * 20}</option>`).join('')}</select>
      <p class="muted">Your map sheet lists the batches already printed: print the next one, never one you already have. Use cards in number order and finish one batch before starting the next. Fewer, larger deposits cost less to sweep later.</p>
      ${nameField()}
      <div class="row"><button data-act="printRefill">Print</button><button class="ghost" data-act="home">Back</button></div>
      ${S.refillFirst ? `<p>Same wallet? Address #1 of this map is <span class="mono addr">${esc(group4(S.refillFirst))}</span>: it must match your receive card #1.</p>` : ''}
    </div>`,

  sweep: () => {
    const w = S.sw;
    if (w.step === 'load') {
      return `<h1>Sweep</h1>
      <p><b>Sweeping empties the vault into your own wallet</b> — this is how you spend or move your bitcoin. Any 2 key cards sign it; the vault opens once, and fully.</p>
      <p>Step 2 of 3. Step 1 happened on the online helper, which gave you a sweep code (or in Sparrow or another wallet, which gave you a PSBT). Step 3 is broadcasting what this page signs.</p>
      <div class="panel">
        <label for="map">Wallet map</label>
        <textarea id="map" class="mono" placeholder="Scan the map sheet QR to fill this in">${esc(S.map || '')}</textarea>
        ${scanButton('map')}
        <label for="code">Sweep code, or a PSBT (also a half-signed sweep from another device)</label>
        <textarea id="code" class="mono" placeholder="3KSWEEP2;…  or  cHNidP8…"></textarea>
        ${scanButton('code')}
        <label for="codefile" style="font-weight:400">or open the file</label>
        <input id="codefile" type="file" accept=".txt,.psbt,text/plain,application/octet-stream">
        <div class="row"><button data-act="readSweep">Read</button><button class="ghost" data-act="home">Back</button></div>
      </div>`;
    }
    const i = w.info;
    const head = `<h1>Sweep</h1>
      <div class="panel ${w.step === 'review' ? 'warn' : ''}">
        <p>${w.fromPsbt ? `${i.inputs} deposit${i.inputs === 1 ? '' : 's'} of wallet <b class="mono">${V.walletFingerprint(w.map)}</b> go${i.inputs === 1 ? 'es' : ''} to:` : `The ${i.inputs} deposit${i.inputs === 1 ? '' : 's'} the online helper found in wallet <b class="mono">${V.walletFingerprint(w.map)}</b> go${i.inputs === 1 ? 'es' : ''} to:`}</p>
        ${w.selfCard ? `<p class="ok"><b>Combining:</b> this is receive card #${w.selfCard} of this same vault. The vault stays open, holding one deposit.</p>` : ''}
        <p class="mono" style="font-size:20px;word-break:break-all">${w.step === 'review' ? `${esc(group4(i.destination.slice(0, 8)))} <span class="muted">·· ·· ·· ··</span> ${esc(group4(i.destination.slice(16)))}` : esc(group4(i.destination))}</p>
        <table>
          <tr><td>From</td><td>${i.inputs} deposit${i.inputs === 1 ? '' : 's'}, ${btc(i.total)} BTC</td></tr>
          <tr><td>Fee</td><td>${btc(i.fee)} BTC (${(Number(i.fee) / V.sweepVsize(i.inputs, V.destScriptLength(i.destination, S.net))).toFixed(1)} sat/vB)</td></tr>
          <tr><td><b>Arrives</b></td><td><b>${btc(i.amount)} BTC</b></td></tr>
          <tr><td>Valid from</td><td>block ${(i.lockTime + 1).toLocaleString('en')}${i.rbf ? ' · fee can be raised later' : ''}</td></tr>
        </table>
        ${w.feeWarn ? `<p class="bad">${esc(w.feeWarn)}</p>` : ''}
      </div>`;
    if (w.step === 'review') {
      return head + `<div class="panel">
        <p>${w.selfCard ? `<b>Take your printed receive card #${w.selfCard}</b> (not printed yet? Print its batch first with More receive cards: no keys needed) and compare the start and the end above with it, character by character. For "your own wallet" below, read that card.` : '<b>Open your own wallet</b> (your hardware wallet or wallet app) and show the receive address you used. Compare the start and the end above with it, character by character.'}</p>
        <label for="addrpart">The middle is hidden here: type characters 9 to 16 of the address, <b>read from your own wallet's screen</b></label>
        <input id="addrpart" class="mono" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="8 characters" style="max-width:16em">
        ${scanButton('addrpart')}
        <p class="muted">Or scan your wallet's receive QR code. If your wallet hides the middle of the address, use its "copy" or "show full address" option. Malware can make an address that starts and ends like yours: the middle is where it gives itself away.</p>
        ${w.feeHigh ? `<label style="font-weight:400"><input type="checkbox" id="feeok" style="width:auto"> I have read the warning above and accept it</label>` : ''}
        <div class="row"><button data-act="reviewOk">Continue to signing</button><button class="ghost" data-act="home">Cancel</button></div>
      </div>`;
    }
    if (w.step === 'key') {
      const n = w.signedBy.length + 1;
      return head + `<div class="panel">
        <h2>${n === 1 ? 'First key card (any of the 3)' : 'Second key card'}</h2>
        ${w.signedBy.length ? `<p class="ok">Key ${w.signedBy[0]} signed. Now any other key card.</p>
        ${w.signedHere ? `<p class="muted">Safer: <a href="#" data-act="handOn">sign the second card on another offline device</a>, so no device ever sees 2 keys. This page then gives you a half-signed sweep to take there.</p>` : ''}` : '<p>Any key card. Its words and passphrase stay on this offline device and are forgotten after signing.</p>'}
        <label for="words">The 12 words on the card</label>
        <textarea id="words" inputmode="none" autocomplete="off" autocapitalize="off" spellcheck="false"></textarea>
        <label for="pass">Its passphrase <span class="muted">(leave empty for a Quick vault)</span></label>
        <input id="pass" type="text" class="secret" inputmode="none" autocomplete="off" autocapitalize="off" spellcheck="false">
      ${wordPad('words', 'pass')}
        <div class="row"><button data-act="signKey">Sign with this card</button><button class="ghost" data-act="home">Cancel</button></div>
      </div>`;
    }
    if (w.step === 'half') {
      return head + `<div class="panel">
        <h2>Half-signed by Key ${w.signedBy[0]}</h2>
        <p>Take this to <b>another offline device</b> with 3keys: Sweep, the same wallet map, and this in the sweep code box. There, check the address again and sign with <b>any other</b> key card. This device has forgotten Key ${w.signedBy[0]}.</p>
        <p class="muted">It is a standard PSBT: Sparrow, or a hardware wallet through Sparrow, can add the second signature too (give Sparrow the .psbt file: it cannot read this animated QR). It holds no secrets, and it can only pay the address above.</p>
        ${qrBlock(w.half)}
        <textarea id="half" class="mono" readonly style="min-height:120px">${esc(w.half)}</textarea>
        <div class="row"><button data-act="copyHalf">Copy</button><button class="ghost" data-act="saveHalf">Save as file (.psbt)</button><button class="ghost" data-act="halfDone">Done</button></div>
      </div>`;
    }
    return head + `<div class="panel">
      <h2>Signed by keys ${w.signedBy.join(' and ')}</h2>
      ${w.selfCard ? `<p><b>After it confirms,</b> the vault holds one deposit, on receive card #${w.selfCard}: tick that card off. The vault is not empty: keep every key card.</p>` : ''}
      <p>Take this to the online helper: <b>Broadcast</b>. It holds no secrets, and it can only send to the address above.</p>
      ${w.selfCard ? '' : `<p><b>Before you call the vault empty,</b> look in <b>your own wallet</b>: the amount above must have arrived there. Then write "Swept on" on your map sheet and destroy the unused receive cards. Keep the key cards until nothing more has arrived for a year: someone may still pay an old receive card. If the online helper or the PSBT left some deposits out, the vault is not empty at all: check the balance again.</p>`}
      <p class="muted"><b>Keep this signed transaction</b> (Save as file) until it confirms. If it does not confirm because fees rose, the helper's <b>Raise fee</b> makes a new sweep code from it, or from the sweep code. Sign that here with any 2 cards: it replaces this one.</p>
      ${qrBlock(w.hex)}
      <textarea id="hex" class="mono" readonly style="min-height:120px">${esc(w.hex)}</textarea>
      <div class="row"><button data-act="copyHex">Copy</button><button class="ghost" data-act="saveHex">Save as file</button><button class="ghost" data-act="home">Done</button></div>
    </div>`;
  },
};

// Rebuild a lost wallet map from all 3 key cards. Cards may be entered in any order; each passphrase is tried as
// typed and in its generated form. The wallet fingerprint written on the key cards says which result is right.
const REBUILD = () => {
  const r = S.chk;
  if (!r.fp) {
    return `<h1>Rebuild the wallet map</h1>
    <div class="panel">
      <p>All 3 key cards, with their passphrases, are enough to rebuild the wallet map. Choose the network at the top first.</p>
      <label for="rfp">The wallet fingerprint: 8 characters, printed on every receive card and on the map sheet, and written on your key cards</label>
      <input id="rfp" class="mono" autocomplete="off" autocorrect="off" autocapitalize="characters" spellcheck="false" placeholder="8 characters" style="max-width:14em">
      <div class="row"><button data-act="rebuildFp">Next</button><button class="ghost" data-act="home">Back</button></div>
    </div>`;
  }
  if (r.map) {
    return `<h1>Wallet map rebuilt</h1>
    <div class="panel">
      <p class="ok">The 3 cards make wallet <b class="mono">${V.walletFingerprint(r.map)}</b>, the fingerprint on your cards.</p>
      <p>Print new wallet map cards, a map sheet and a recovery guide now: keep one wallet map card with each key card.</p>
      <div class="row"><button data-act="goPrint">Print</button><button class="ghost" data-act="home">Done</button></div>
    </div>`;
  }
  return `<h1>Rebuild the wallet map</h1>
    <div class="panel">
      <h2>Key card ${r.keys.length + 1} of 3</h2>
      <label for="words">The 12 words on the card</label>
      <textarea id="words" inputmode="none" autocomplete="off" autocapitalize="off" spellcheck="false"></textarea>
      <label for="pass">Its passphrase <span class="muted">(leave empty for a Quick vault)</span></label>
      <input id="pass" type="text" class="secret" inputmode="none" autocomplete="off" autocapitalize="off" spellcheck="false">
      ${wordPad('words', 'pass')}
      <div class="row"><button data-act="rebuildKey">Add this card</button><button class="ghost" data-act="home">Cancel</button></div>
    </div>`;
};

// ---------------- create flow ----------------

const CREATE = {
  mode: () => {
    const real = S.net === 'mainnet';
    return `
    <h1>How do you want to make your vault?</h1>
    <div class="menu">
      <button class="${real ? '' : 'ghost'}" data-act="mode" data-m="quick">Quick<small>Roll a die 50 times, once for the whole vault (about a minute). No passphrases: nothing to remember. You copy 12 words onto each card. Any 2 cards can spend, so keep them in 3 different locations.</small></button>
      <button class="ghost" data-act="mode" data-m="safe">Extra safe<small>Roll dice for each key and add a passphrase to each card. A thief needs 2 cards and their passphrases.</small></button>
      <button class="${real ? 'ghost' : ''}" data-act="mode" data-m="printed" ${real ? 'disabled' : ''}>Printed practice kit<small>Everything made and printed for you, words included, to learn how it works. ${real ? 'Practice coins only: choose Testnet / Signet on the home screen.' : 'Practice coins only.'}</small></button>
    </div>
    <div class="row"><button class="ghost" data-act="home">Back</button></div>`;
  },
  print: () => {
    const hp = hasPassphrases();
    const c = S.c;
    return `${journey(1)}<h1>Your vault exists: print its 3 key cards</h1>
    <div class="panel">
      <p>Wallet fingerprint <b class="mono fp">${V.walletFingerprint(S.map)}</b></p>
      <p>Each key card carries this vault's wallet map QR, its fingerprint and its Key ID, and 12 empty lines. Nothing secret is printed: each key's words go on by hand, next${hp ? ', and the passphrases go in the passphrase letter' : ''}.</p>
      ${nameField()}
      <div class="row"><button data-act="printDoc" data-doc="keys">${hp ? 'Print 3 key cards and the passphrase letter' : 'Print 3 key cards'}</button></div>
      <p class="muted">Print on card with a laser printer if you can, and have a black pigment or archival pen ready (not pencil). Wi-Fi printer? You can print now: no words are on the screen. The words only show once this device is offline again.</p>
      ${c.printedKeys && !c.noPrinter ? '<p class="muted">Printed? Check all 3 cards came out, and that they show the fingerprint above. Not printed? Print again.</p>' : c.noPrinter
        ? `<p class="muted"><b>No printer:</b> use 3 pieces of card or paper. Write "Key 1 of 3", "Key 2 of 3", "Key 3 of 3", the wallet fingerprint and that key's Key ID (shown with its words) at the top of each, and number 12 lines.${hp ? ' For the passphrase letter, take 2 more sheets and write "Key 1 passphrase", "Key 2 passphrase", "Key 3 passphrase" on each.' : ''} Print the wallet map cards from any printer later: they hold nothing secret.</p>`
        : '<p class="muted">No printer? <a href="#" data-act="noPrinter">Use plain paper instead</a>.</p>'}
      <div class="row"><button data-act="keysReady">I have the 3 key cards</button></div>
    </div>`;
  },
  quick: () => `
    <h2>Roll a die ${MIN_ROLLS} times</h2>
    <p>Once, for the whole vault: about a minute. Your rolls are mixed with this device's randomness into all 3 keys, so a fault in this device's randomness cannot give the keys away. Nothing to remember: no passphrases. Nothing shows yet: next you print the 3 key cards, then write each key's words onto its card.</p>
    ${rngStatus()}
    <label for="rolls">Rolls <span class="muted" id="rollcount">0 / ${MIN_ROLLS}</span></label>
    <div class="dice">${[1, 2, 3, 4, 5, 6].map((v) => `<button class="ghost" data-act="roll" data-v="${v}" aria-label="Rolled ${v}">${v}</button>`).join('')}</div>
    <div class="undo"><button class="ghost" data-act="unroll">Undo last roll</button></div>
    <textarea id="rolls" class="mono nosel" inputmode="numeric" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" aria-describedby="rollnote">${esc(S.c.draft || '')}</textarea>
    <p class="muted" id="rollnote" aria-live="polite">Tap the number you rolled, or type it. Only 1 to 6 count.</p>
    <div id="dicebars" aria-live="polite"></div>
    <div class="row"><button data-act="makeQuick" id="userolls" disabled>Make the 3 keys</button></div>`,
  dice: () => `
    <h2>Roll a die at least ${MIN_ROLLS} times</h2>
    <label style="font-weight:400"><input type="checkbox" id="diceonly" style="width:auto" ${S.c.diceOnly ? 'checked' : ''}> <b>Dice only</b>: the words come from my rolls alone, so I can check them on another device</label>
    <p>${S.c.diceOnly
      ? 'This device adds nothing: the same rolls give the same 12 words on a COLDCARD, a SeedSigner or any computer (SHA-256 of the rolls). Use real dice, roll each one fairly, and type every result.'
      : "Type each result (1–6). Your rolls are mixed with this device's randomness: either one alone is strong enough, so a fault in one is covered by the other."}</p>
    ${S.c.diceOnly ? '' : rngStatus()}
    <label for="rolls">Rolls <span class="muted" id="rollcount">0 / ${MIN_ROLLS}</span></label>
    <div class="dice">${[1, 2, 3, 4, 5, 6].map((v) => `<button class="ghost" data-act="roll" data-v="${v}" aria-label="Rolled ${v}">${v}</button>`).join('')}</div>
    <div class="undo"><button class="ghost" data-act="unroll">Undo last roll</button></div>
    <textarea id="rolls" class="mono nosel" inputmode="numeric" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" aria-describedby="rollnote">${esc(S.c.draft || '')}</textarea>
    <p class="muted" id="rollnote" aria-live="polite">Tap the number you rolled, or type it. Only 1 to 6 count.</p>
    <div id="dicebars" aria-live="polite"></div>
    <div class="row"><button data-act="useRolls" id="userolls" disabled>Use my rolls</button></div>`,

  words: () => `
    ${S.c.single ? `<h2>Write these 12 words on the <span class="kchip k${S.c.k + 1}">${KEYCOL[S.c.k]}</span>${KEYGLOSS[S.c.k] ? ` <span class="muted">(${KEYGLOSS[S.c.k]})</span>` : ''} card, Key ${S.c.k + 1}</h2>` : ''}
    ${!S.c.single ? `<p class="panel">Card ${S.c.k + 1} of 3 (${KEYCOL[S.c.k]}), wallet <b class="mono">${V.walletFingerprint(S.map)}</b> and Key ID <b class="mono">${esc(S.c.keys[S.c.k].fingerprint.toString(16).padStart(8, '0'))}</b>. Check all three before you write: a card from an earlier try looks the same but belongs to another vault.</p>` : ''}
    <p>By hand, in order, laid out as on the card. Never photograph them or type them anywhere else.</p>
    <div class="words mono nosel">${S.c.words.split(' ').map((w, i) => `<div><span>${i + 1}</span>${esc(w)}</div>`).join('')}</div>
    ${S.c.rolls ? `<div class="panel" id="dicecheck">
      <b>Check these words without trusting this page</b>
      <p class="muted">On a second offline device, the same ${S.c.rolls.length} rolls must give the same 12 words:</p>
      <ul class="muted">
        <li>COLDCARD: New Seed Words → 12 Word Dice Roll. SeedSigner: Create a seed → New seed (dice) → 50 rolls.</li>
        <li>Any <b>offline</b> computer: run <span class="mono">python3 -c "import hashlib,getpass;print(hashlib.sha256(getpass.getpass('rolls: ').encode()).hexdigest()[:32])"</span>, type your rolls when it asks (they are not shown or saved), then put the result in an offline BIP39 tool as entropy.</li>
      </ul>
      <p class="muted">Your rolls:</p>
      <p class="mono addr nosel">${esc(S.c.rolls)}</p>
      <p class="muted">The rolls are as secret as the words. Do not keep them anywhere once checked.</p>
    </div>` : ''}
    ${!S.c.single && S.c.pass ? `<h2>Passphrase for Key ${S.c.k + 1}</h2>
    <p>Write it in <b>both copies</b> of the passphrase letter, next to "Key ${S.c.k + 1} passphrase", exactly as shown. <b>Never on the key card.</b></p>
    <div class="pass mono">${esc(S.c.pass)}</div>` : ''}
    <label style="font-weight:400"><input type="checkbox" id="wrote" style="width:auto"> I wrote all 12 words, in order, on Key card ${S.c.k + 1} (${KEYCOL[S.c.k]})</label>
    ${!S.c.single && S.c.pass ? `<label style="font-weight:400"><input type="checkbox" id="wrotepass" style="width:auto"> I wrote its passphrase in both copies of the letter</label>` : ''}
    <div class="row"><button data-act="wroteWords">Next</button></div>`,

  pass: () => `
    <h2>Passphrase for Key ${S.c.k + 1}</h2>
    ${S.c.single
      ? "<p>Required with this card's words. <b>Never write it on the key card.</b> Memorise it, and write it in <b>both copies</b> of the passphrase letter, which are kept away from all key cards.</p>"
      : "<p>Required with this card's words. <b>Nothing to write yet:</b> once all 3 keys are made and the key cards are printed, it is shown again with the words, to write in the passphrase letter.</p>"}
    ${S.c.passFail
      ? `<p class="rngbad"><b>This device's randomness failed its health check</b>, so 3keys will not generate a passphrase here. Type your own below, or make the vault on another device.</p>`
      : `<div class="pass mono">${esc(S.c.pass)}</div>
    <div class="row"><button data-act="newPass" class="ghost">Another one</button><button data-act="ownPass" class="ghost">Use my own</button></div>`}
    ${S.c.own ? `<label for="ownpass">Your passphrase (at least 6 words or 30 characters)</label><input id="ownpass" type="text" class="secret" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">
    <label style="font-weight:400"><input type="checkbox" id="showown" style="width:auto"> Show it while I type</label>
    <p class="muted">It is used <b>exactly</b> as you type it: capitals, spaces and punctuation all count. Write it in both copies of the letter exactly the same way.</p>` : ''}
    <div class="row"><button data-act="keepPass">${S.c.single ? 'I have it memorised and written in both copies of the letter' : 'Use this passphrase'}</button></div>`,

};

// quick: one set of 50 rolls mixed into all 3 keys, no passphrase.
// A short status line for the key-making screens: did this device's randomness pass its self-check?
// Checked once per vault and kept in S.rng. A fault is not fatal here — the 50 required dice rolls alone
// secure the keys — so it warns rather than blocks, and points to the dice-only or another-device way out.
function rngStatus() {
  const r = S.rng || (S.rng = V.rngHealth());
  return r.ok
    ? '<p class="rngok">This device\'s randomness passed its self-check.</p>'
    : `<p class="rngbad"><b>This device's randomness looks faulty</b> (${esc(r.why)}). Your ${MIN_ROLLS} dice rolls alone still fully secure the keys. To rely on dice alone, use <b>Extra safe</b> and tick <b>Dice only</b>, or make the vault on another device.</p>`;
}

function newKeyState(k, keys, diceOnly = false, single = false, quick = false, sec = []) {
  // Nothing secret is made here: this can run online. The passphrase is made at its own step, which runs offline.
  return { k, keys, diceOnly, single, quick, sec, step: quick ? 'words' : 'dice', words: null, rolls: null, pass: quick ? '' : null, own: false };
}

// One device: keep each key's secrets in memory until its words are on its printed card. Returns false on a repeat.
function addKey() {
  const c = S.c;
  const key = V.keyFromMnemonic(c.words, c.pass, S.net);
  const identity = V.keyIdentity(key.account);
  if (c.keys.some((p) => p.identity === identity)) return false;
  // The same words under another passphrase are a different key, but then one card and the letter could spend.
  if (c.sec.some((x) => x && x.words === c.words)) return false;
  c.keys.push({ fingerprint: key.fingerprint, origin: key.origin, xpub: key.xpub, identity });
  c.sec.push({ words: c.words, pass: c.pass, rolls: c.rolls });
  return true;
}
function nextKey() {
  const c = S.c;
  if (c.keys.length < 3) { S.c = newKeyState(c.k + 1, c.keys, c.diceOnly, false, c.quick, c.sec); return go('create'); }
  // All 3 keys exist: the vault exists, so the key cards can be printed with its wallet map on them.
  S.map = V.walletMap(c.keys);
  S.born = vaultBorn();
  S.checked = null;
  S.kitPrinted = false; S.restPrinted = false; S.startPrinted = false;
  S.allowOnline = null; // printing may go online: the words must find the device offline again
  c.step = 'print';
  c.words = c.pass = c.rolls = null;
  go('create');
}
function showKey(k) {
  const c = S.c;
  c.k = k;
  ({ words: c.words, pass: c.pass, rolls: c.rolls } = c.sec[k]);
  c.step = 'words';
}

// What the signer warns about before signing, for a sweep code and a PSBT alike.
function sweepWarnings(info) {
  const rate = Number(info.fee) / V.sweepVsize(info.inputs, V.destScriptLength(info.destination, S.net));
  let feeWarn = '';
  let feeHigh = Number(info.fee) * 20 > Number(info.total) || rate > 200;
  if (Number(info.fee) * 20 > Number(info.total)) feeWarn = `The fee is ${((100 * Number(info.fee)) / Number(info.total)).toFixed(1)}% of what is swept. Make sure that is what you want: the online helper can leave small deposits out.`;
  if (rate > 200) feeWarn += ` The fee rate is very high (${rate.toFixed(0)} sat/vB). Make a new sweep code with a lower fee unless you are sure.`;
  // This device's clock gives a rough MAINNET block height (block 840,000 on 20.04.2024, ~10 min a block).
  // On mainnet, more than ~a day ahead means a server lied about the height. The clock does not map to the other
  // networks' heights, so there flag only a height implausibly far ahead of any real chain (all are well under 10M).
  // Either way a far-future lock-time can never be mined, so accepting it must be a deliberate tick.
  const plausibleHeight = S.net === 'mainnet' ? 840000 + (Date.now() / 1000 - 1713571767) / 600 + 300 : 10000000;
  if (info.lockTime > plausibleHeight) {
    feeWarn += ` This sweep cannot be mined before block ${info.lockTime.toLocaleString('en')}, which looks implausibly far in the future (check this device's date). Make a new sweep code with another server unless you are sure.`;
    feeHigh = true;
  }
  return { feeWarn, feeHigh };
}

// A PSBT: from Sparrow or another wallet, or a sweep half-signed on another 3keys device.
function readPsbt(map, data) {
  const r = V.importPsbt(data, map, S.net);
  const info = V.describeSweep(r.psbt, S.net);
  S.map = map;
  let psbt = r.psbt;
  const signedBy = r.signedBy.slice(0, 2);
  S.sw = { step: 'review', map, psbt, info, ...sweepWarnings(info), signedBy, selfCard: r.toCard !== undefined ? r.toCard + 1 : 0, fromPsbt: true };
  render();
}

function finishKey() {
  const c = S.c;
  const key = V.keyFromMnemonic(c.words, c.pass, S.net);
  const identity = V.keyIdentity(key.account);
  if (c.keys.some((p) => p.identity === identity)) {
    S.err = 'This key is the same as an earlier one. Start this key again.';
    S.c = newKeyState(c.k, c.keys, c.diceOnly, c.single, c.quick);
    return go('create');
  }
  c.keys.push({ fingerprint: key.fingerprint, origin: key.origin, xpub: key.xpub, identity }); // public parts only
  c.words = null;
  c.rolls = null;
  c.pass = null;
  if (c.keys.length === 3) {
    S.map = V.walletMap(c.keys);
    S.made = S.map;
    S.checked = null;
    S.born = vaultBorn();
    S.multi = c.single;
    S.c = null;
    return go('created');
  }
  if (c.single) {
    // One key per device: hand the public parts to the next device, forget the rest.
    S.one = { n: c.keys.length, code: V.setupCode(c.keys, S.net), id: key.origin.slice(0, 8) };
    S.c = null;
    return go('handoff');
  }
  S.c = newKeyState(c.k + 1, c.keys, c.diceOnly, false, c.quick);
  go('create');
}

// ---------------- printables ----------------

// Every printed item says which coins it is for, so a practice kit is never mistaken for a real one.
const netWord = () => (S.net === 'mainnet' ? 'REAL BITCOIN' : 'PRACTICE COINS ONLY');
// Printed on the papers an heir or a stranger reads: the scam that works is "3keys support" asking for words.
const NO_SUPPORT = () => `<p class="nosupport"><b>3keys has no support desk, no app and no staff.</b> Nobody genuine will ever ask for your words or passphrases, including anyone saying they are from 3keys. The online helper never asks for them. 3keys is at github.com/defenwycke/3keys: check the file against SHA256SUMS there. This kit was made with 3keys v${__VERSION__}.</p>`;

// Key colours, the printer's own inks, the same on screen and on paper: Key 1 cyan, Key 2 magenta, Key 3 yellow.
// The colour is a fill or a thick border behind black text: yellow text would not read.
// Every coloured mark also carries the key's number, so a black-and-white print still reads.
const KEYCOL = ['cyan', 'magenta', 'yellow'];
const KEYGLOSS = ['light blue', 'pink', ''];
// On screen, the same 6 steps as the printed Start here page. now: the step this screen is.
const JOURNEY = ['Cut', 'Write', 'Check', 'Locations', 'Receive', 'Map'];
const journey = (now) => `<ol class="journey" aria-label="Step ${now} of 6">${JOURNEY.map((t, i) => `<li class="${i + 1 < now ? 'done' : i + 1 === now ? 'now' : ''}"><i>${i + 1 < now ? '✓' : i + 1}</i>${t}</li>`).join('')}</ol>`;
// A numbered step badge: the same 1–6 as the "Start here" page, so each paper says which step it belongs to.
const stepHead = (n, text) => `<div class="stephead"><span class="badge">${n}</span>${text}</div>`;

function receiveSheet(map, from) {
  const fp = V.walletFingerprint(map);
  const list = V.addresses(map, S.net, from, 20);
  return `<div class="sheet">
    ${runHead()}
    ${stepHead(5, `Receive cards #${from + 1}–${from + 20}: single-use deposit addresses. Hand one to whoever is paying you, tick it off, and never reuse it. Fewer, larger deposits cost less to sweep later.`)}
    <div class="rgrid">${list.map((a) => `
    <div class="card rcard">
      <div class="head"><span class="n">#${a.index + 1}</span><span class="pl">SCAN TO PAY IN</span><span class="used"><i class="tick"></i></span></div>
      <div class="q">${qr(a.address.toUpperCase())}</div>
      <div class="a">${esc(group4(a.address))}</div>
      <div class="u">Wallet ${named(fp)}<br><b>${netWord()}</b></div>
    </div>`).join('')}</div></div>`;
}

// The whole idea in one picture: bitcoin comes IN through receive cards, sits in a vault that only 2 of the 3 keys
// open, and leaves ONCE when you sweep it to your own wallet. Inline SVG (the site is one offline file) and
// grayscale-safe, so it reads when printed in black and white: shapes and labels carry the meaning, colour only helps.
function vaultDiagram() {
  const KC = ['#00aeef', '#ec008c', '#ffe600'];
  const kc = [120, 260, 400];
  const tokens = [0, 1, 2].map((i) => `
    <g transform="translate(${kc[i] - 52} 198)">
      <rect width="104" height="46" rx="3" fill="#fff" stroke="#1c1917" stroke-width="1.5"/>
      <rect x="12" y="16" width="14" height="14" rx="2" fill="${KC[i]}" stroke="#1c1917" stroke-width="1"/>
      <text x="34" y="21" font-size="12" font-weight="700">Key ${i + 1}</text>
      <text x="34" y="35" font-size="9" fill="#57534e">12 words</text>
    </g>`).join('');
  return `<svg class="vaultpic" viewBox="0 0 520 294" role="img" xmlns="http://www.w3.org/2000/svg" font-family="system-ui, sans-serif" fill="#1c1917"
    aria-label="Bitcoin arrives at 20 single-use receive addresses, is held in a vault that opens only with any two of its three keys, and is swept out once to your own wallet.">
    <text x="80" y="32" text-anchor="middle" font-size="13" font-weight="700">Receive</text>
    <text x="260" y="32" text-anchor="middle" font-size="13" font-weight="700">The vault</text>
    <text x="456" y="32" text-anchor="middle" font-size="13" font-weight="700">Sweep</text>
    <rect x="56" y="44" width="72" height="80" rx="3" fill="#fff" stroke="#d6d3d1" stroke-width="1.3"/>
    <rect x="50" y="49" width="72" height="80" rx="3" fill="#fff" stroke="#a8a29e" stroke-width="1.3"/>
    <rect x="44" y="54" width="72" height="80" rx="3" fill="#fff" stroke="#1c1917" stroke-width="1.6"/>
    <text x="52" y="72" font-size="11" font-weight="700">#01</text>
    <rect x="100" y="62" width="9" height="9" rx="1.5" fill="none" stroke="#1c1917" stroke-width="1.3"/>
    <text x="80" y="99" text-anchor="middle" font-size="8" fill="#57534e" font-family="ui-monospace, Menlo, monospace">bc1q…k7u0</text>
    <line x1="52" y1="110" x2="108" y2="110" stroke="#e7e5e4" stroke-width="1"/>
    <text x="80" y="124" text-anchor="middle" font-size="8" fill="#57534e">pay in here</text>
    <rect x="98" y="40" width="34" height="16" rx="8" fill="#1c1917"/>
    <text x="115" y="51.5" text-anchor="middle" font-size="9" font-weight="700" fill="#fff">× 20</text>
    <text x="80" y="151" text-anchor="middle" font-size="10">20 single-use</text>
    <text x="80" y="164" text-anchor="middle" font-size="10" fill="#57534e">addresses</text>
    <line x1="126" y1="92" x2="196" y2="92" stroke="#1c1917" stroke-width="1.6"/>
    <path d="M203 92 L193 87 V97 Z" fill="#1c1917"/>
    <rect x="200" y="48" width="120" height="88" rx="4" fill="#fff" stroke="#1c1917" stroke-width="2"/>
    <rect x="208" y="56" width="104" height="72" rx="2" fill="none" stroke="#ece9e6" stroke-width="1.2"/>
    <circle cx="260" cy="86" r="23" fill="#fff" stroke="#f7931a" stroke-width="2.6"/>
    <text x="260" y="91" text-anchor="middle" font-size="16" font-weight="700">2 / 3</text>
    <text x="260" y="121" text-anchor="middle" font-size="8.5" fill="#57534e">keys to open</text>
    <line x1="324" y1="92" x2="404" y2="92" stroke="#f7931a" stroke-width="2.4"/>
    <path d="M411 92 L401 87 V97 Z" fill="#f7931a"/>
    <rect x="412" y="60" width="92" height="60" rx="4" fill="#fff" stroke="#1c1917" stroke-width="1.6"/>
    <text x="458" y="86" text-anchor="middle" font-size="12" font-weight="700">Your wallet</text>
    <text x="458" y="102" text-anchor="middle" font-size="9" fill="#57534e">hardware or app</text>
    <text x="456" y="151" text-anchor="middle" font-size="10">empties the vault</text>
    <text x="456" y="164" text-anchor="middle" font-size="10" fill="#57534e">once, then retire it</text>
    <path d="M260 136 V176 M120 176 H400 M120 176 V198 M260 176 V198 M400 176 V198" fill="none" stroke="#1c1917" stroke-width="1.4"/>
    ${tokens}
    <text x="260" y="278" text-anchor="middle" font-size="11">Any two keys open the vault: 1+2, 1+3 or 2+3. <tspan fill="#57534e">One alone opens nothing.</tspan></text>
  </svg>`;
}

// The running header, on every sheet: the 3keys mark on the left, the network badge on the right, a rule beneath.
// Same as the overview page's header, so the dossier reads as one document.
function runHead() {
  return `<div class="runhead"><span class="covbrand">${wordmark('clogo')}</span><span class="covnet ${S.net === 'mainnet' ? 'real' : ''}">${netWord()}</span></div>`;
}

// The title page: the front of the dossier. Just the 3keys logo, centred, and what this is — "Bitcoin wallet"
// with the vault's name or its fingerprint ID. Everything else (what it can do, the contents) is the next page.
function titleSheet(map) {
  const fp = map ? V.walletFingerprint(map) : null;
  const id = S.name ? esc(S.name) : (fp || '________');
  return `<div class="sheet doc title">
    <div class="titleinner">
      <div class="titlemark">${logo('tlogo')}<div class="titleword"><span class="b3">3</span>KEYS</div></div>
      <div class="titlewallet">
        <p class="titlelabel">Bitcoin wallet</p>
        <h1 class="titlename">${id}</h1>
        ${S.name && fp ? `<p class="titlefp mono">${fp}</p>` : ''}
      </div>
      <p class="titlenet">${netWord()}${S.born?.date ? ` · ${esc(S.born.date)}` : ''}</p>
    </div>
  </div>`;
}

// The dossier cover: the first page of the kit. It frames the whole package as one person's vault — what it is,
// what it can do, and everything inside — with the wallet fingerprint as its identifying mark, and the diagram
// (the most characteristic thing) on the front where it explains the vault at a glance.
function coverSheet(map) {
  const fp = map ? V.walletFingerprint(map) : null;
  const hp = hasPassphrases();
  const made = [S.born?.date ? `Made ${esc(S.born.date)}` : null, '2-of-3 multisig', 'native segwit (P2WSH)'].filter(Boolean).join(' · ');
  const contents = [
    ['Start here', 'The 6 steps, in order'],
    ['Key cards 1 · 2 · 3', 'Your three keys — any two open the vault'],
    ['Check & place your cards', 'Prove all 3, then hide them apart'],
    ['Receive cards', '20 single-use addresses to be paid to'],
    ['Map sheet', 'Where everything is, and how to open it'],
    ['Check your balance', 'Scan with a phone to see what the vault holds'],
    ['Getting your bitcoin out', 'How to spend or move it'],
    ['Recovery guide', 'Opening it in Sparrow, or if 3keys is ever gone'],
    hp ? ['Passphrase letter', 'Sealed, kept away from every key card'] : null,
  ].filter(Boolean);
  return `<div class="sheet doc cover">
    ${runHead()}
    <div class="covhero">
      <p class="coveyebrow">Bitcoin paper vault</p>
      <h1>${S.name ? esc(S.name) : 'Your vault'}</h1>
      <div class="covid"><span>Wallet</span><b class="mono">${fp || '________'}</b></div>
      <p class="covmade">${made}</p>
    </div>
    ${vaultDiagram()}
    <div class="covbody">
      <div class="covwhat">
        <p>A <b>self-custody Bitcoin vault, held on paper</b>. No app, no company, no account — three key cards and this dossier. <b>Any 2 of the 3 cards</b> open it; one card alone opens nothing, so a card lost or stolen on its own loses nothing.</p>
        <h3>What it can do</h3>
        <ul class="covcan">
          <li><b>Receive</b> — be paid to 20 single-use addresses; print more whenever you run low.</li>
          <li><b>Hold</b> — keep bitcoin for years with nothing to run, renew or trust.</li>
          <li><b>Spend or move</b> — any 2 cards sweep it all into your everyday wallet.</li>
          <li><b>Pass on</b> — keep the map sheet where your family can find it; any 2 cards then open the vault.</li>
        </ul>
      </div>
      <div class="covcontents">
        <h3>In this dossier</h3>
        <ol>${contents.map(([t, d]) => `<li><b>${t}</b><span>${d}</span></li>`).join('')}</ol>
      </div>
    </div>
    <p class="covfoot">Keep this dossier together and safe — but <b>never</b> with your key cards. 3keys has no support desk and will never ask for your words. github.com/defenwycke/3keys · v${__VERSION__}</p>
  </div>`;
}

// "Start here": the one page a beginner reads first. Numbered steps 1–6 joined by a line; every other paper carries
// its step number. Printed with the first papers of a vault: the key cards (or the blank cards), or the practice kit.
function startSheet(map) {
  const hp = S.printed ? false : (S.c?.single || S.keysWithMap === false) ? S.mode !== 'quick' : hasPassphrases();
  const sep = S.keysWithMap === false || (!map && !S.printed);
  const step = (n, title, body = '', extra = '') => `<div class="st"><span class="badge">${n}</span><div><b>${title}</b>${body ? `<p>${body}</p>` : ''}${extra}</div></div>`;
  return `<div class="sheet doc start">
    ${runHead()}
    <h1>Start here</h1>
    <p class="lead">Follow the numbers <b>1 to 6</b> in order. Every paper in this kit carries its step number, and each key has its own colour. The front page shows how the vault works.</p>
    <div class="steps">
      ${step(1, 'Cut out the 3 key cards', 'Cut around each coloured card. Key 1 is cyan (light blue), Key 2 magenta (pink), Key 3 yellow.')}
      ${step(2, S.printed ? 'The words are already printed on each card' : 'Write each key\'s 12 words onto its own card',
        S.printed ? 'This is a practice kit: the words are printed for you. In a real vault you write them by hand.'
        : `The screen shows one key at a time, in its colour. Same number, same colour, same card.${hp ? ' Its passphrase goes in the passphrase letter, never on the card.' : ''}`)}
      ${step(3, 'Check the cards', `Still offline, tap "Check my cards" and enter each card. All 3 must say "opens this vault". ${S.printed ? '' : 'Then print the receive cards.'}`)}
      ${step(4, 'Put each key card in a different location', 'Never keep 2 cards in one location. The next sheet (steps 3–4) has room to write where each one goes.')}
      ${step(5, 'To receive bitcoin, use one receive card', 'Each card is a single-use deposit address — give it to whoever is paying you, or use it to add your own bitcoin. Use each one once, then tick it off. The cards are not secret.')}
      ${step(6, 'Keep the map sheet somewhere safe, away from the key cards', `It records where your key cards are and how to open the vault, so keep it apart from them. It holds no secret and can never spend.${sep ? ' Keep each wallet map card with its key card.' : ''}${hp ? ' Seal the passphrase letter away from every key card.' : ''}`)}
    </div>
    <p class="testfirst">${S.net === 'mainnet'
      ? `<b>Check it before you trust it.</b> Step 3 already proved all 3 cards open this vault. To be sure money arrives, send a small amount to receive card #1 and <b>check the balance</b> — you do not need to sweep to test, and sweeping would make that address's keys public. To rehearse a sweep, use the free practice kit.`
      : `<b>This is a practice run.</b> Make the vault, send practice coins to receive card #1 and check the balance, then sweep them out with any 2 cards. It costs nothing and walks you through the whole kit before you do it for real.`}</p>
    <p class="small"><b>Two more sheets, for later:</b> <b>Check your balance</b> — scan it with your phone to see what is in the vault — and <b>Getting your bitcoin out</b> — how to spend or move it.</p>
    <div class="rules"><b>THE 3 RULES</b><div>
      <p><b>Never photograph</b> the 12 words, or type them into anything online. Only ever enter them on a device in airplane mode.</p>
      <p><b>Never keep 2 key cards together.</b> One card alone opens nothing.</p>
      <p><b>Nobody genuine will ever ask</b> for your words. Not even 3keys.</p>
    </div></div>
    <p class="madewith">3keys v${__VERSION__} · github.com/defenwycke/3keys · no support desk, no app, no staff</p>
  </div>`;
}

// Steps 3 and 4 on their own page. These happen on the device and in the real world — between making the cards
// (1–2) and receiving (5) — so the walk-through had no sheet for them. Check proves every card; then the cards are
// hidden apart, and this is where the locations get written.
function placeSheet(map) {
  const hp = hasPassphrases();
  const lane = (n) => `<div class="lane k${n}"><span class="kchip">KEY ${n}</span><span class="arrow">→</span><span class="place">Location ${n}: ____________________________</span></div>`;
  return `<div class="sheet doc placesheet">
    ${runHead()}
    ${stepHead('3–4', 'Check your cards, then hide them')}
    <p class="plead">Two steps between writing your cards and putting any bitcoin in: prove the cards work, then store them apart.</p>
    <div class="pstep"><span class="badge">3</span><div>
      <b>Check every card — still in airplane mode.</b>
      <p>Open 3keys, tap <b>Check my cards</b>, and enter each card's 12 words${hp ? ' and its passphrase' : ''}. All 3 must say <b>"opens this vault"</b>. This proves the words were written down correctly and that any 2 cards can open the vault — do it before you put any bitcoin in. If a card does not match, write it again and check once more.</p>
    </div></div>
    <div class="pstep"><span class="badge">4</span><div>
      <b>Hide each card in a different location.</b>
      <p>Any 2 cards open the vault, so <b>never keep 2 in one place</b>. Write where each one goes below, then copy the same onto the map sheet (step 6), which you keep safely apart.</p>
      <div class="lanes">${lane(1)}${lane(2)}${lane(3)}</div>
      <div class="two">
        <div><b>Good places</b> — a home safe, a locked drawer, a trusted relative's home, a bank safe-deposit box. Spread them so no two sit in one building.</div>
        <div><b>Avoid</b> — two cards in one room or safe, a photo of a card, anywhere a card's words could touch the internet.${hp ? ' Keep the passphrase letter apart from every card too.' : ''}</div>
      </div>
    </div></div>
  </div>`;
}

// Key cards, 3 to a sheet. Printed before the words are written on (one device: once the keys exist, with the
// wallet map QR; each key on its own device: blank, at the start).
// words: the printed practice kit prints the words. map: print the wallet map QR on each card.
function keySheets({ words = null, passphrase = true, map = null } = {}) {
  const code = map ? qr(map) : '';
  const fp = map ? V.walletFingerprint(map) : '';
  const ids = map ? V.parseWalletMap(map, S.net).cosigners.map((c) => c.fingerprint.toString(16).padStart(8, '0')) : [];
  const card = (n) => `
    <div class="card kcard k${n}">
      <div class="band"><small>KEY</small><span>${n}</span><small>of 3</small></div>
      <div class="mid">
        <div class="head"><span>KEY ${n} · ${KEYCOL[n - 1].toUpperCase()}${S.name ? ` · ${esc(S.name)}` : ''}</span><span class="pill">${words ? 'PRACTICE · ' : ''}SECRET</span></div>
        <div class="lines">${[...Array(12).keys()].map((i) => `<div><span>${String(i + 1).padStart(2, '0')}</span>${words ? `<b>${esc(words[n - 1].split(' ')[i])}</b>` : ''}</div>`).join('')}</div>
        <div class="foot">Wallet <b>${fp ? named(fp) : '______________'}</b> · Key ID <b>${map ? ids[n - 1] : '__________'}</b> · <b>${netWord()}</b><br>
        <b>Any 2 of 3</b> cards open the vault. ${passphrase ? 'Passphrase: <b>not written here</b>.' : '<b>No passphrase: never keep this card with another key card.</b>'} <b>Never</b> photograph these words or type them into a website.</div>
      </div>
      <div class="side">
        ${map ? `<div class="q">${code}</div><div class="qlab">WALLET MAP · NOT THE KEY</div><div class="qsub">The key is the 12 words. Never pay to this QR. Online device? Scan the map sheet.</div>`
          : `<div class="qsub">Keep the <b>wallet map card</b> for Key ${n} with this card.</div>`}
        <div class="goes">Goes to location ${n}</div>
      </div>
    </div>`;
  return `<div class="sheet">
    ${runHead()}
    ${stepHead('1–2', words ? 'Cut around each coloured card. Practice kit: the words are printed.' : "Cut around each coloured card. Write each key's 12 words on its own card.")}
    ${card(1)}${card(2)}${card(3)}</div>`;
}

// One small card per key with the wallet map QR (each key made on its own device), 3 to a sheet.
function mapCards(map) {
  const fp = V.walletFingerprint(map);
  const code = qr(map);
  const keys = V.parseWalletMap(map, S.net).cosigners.map((c) => c.fingerprint.toString(16).padStart(8, '0'));
  const card = (n) => `
    <div class="card mcard k${n}">
      <div class="q">${code}<div class="qlab">NOT FOR PAYING IN</div></div>
      <div class="t">
        <div class="head"><span class="n">WALLET MAP · KEY ${n} · ${KEYCOL[n - 1].toUpperCase()}</span></div>
        <div><b>Not an address: never send bitcoin to this QR.</b> Scan it into 3keys or Sparrow. To pay in, use a receive card.</div>
        <div>Keep with <b>Key card ${n}</b>. Private, not secret: it shows the balance but can never spend.</div>
        <div>Wallet <b class="mono">${named(fp)}</b> · <b>${netWord()}</b></div>
        <div class="ids">Key IDs: 1 = ${keys[0]} · 2 = ${keys[1]} · 3 = ${keys[2]}</div>
      </div>
    </div>`;
  return `<div class="sheet">${runHead()}${stepHead(6, 'Wallet map cards: keep each one with the key card of the same number')}${card(1)}${card(2)}${card(3)}</div>`;
}

const bornText = () => (S.born?.date ? `${S.born.date}${S.born.height ? `, around block ${S.born.height.toLocaleString('en')} (estimated from the device clock)` : ''}` : '');

// Passphrase letter: handwritten, sealed, kept away from every key card. Printed blank with the blank key cards
// (the passphrases are written into it while the keys are made) and again with the kit.
const hasPassphrases = () => !S.printed && S.mode !== 'quick';
// The letter printed with the blank key cards is the one filled in while the keys are made: never print a second,
// blank set with the kit, or the blank one may be the one that gets sealed.
const letterInKit = () => hasPassphrases() && !S.letterEarly;
function passLetter(map) {
  const fp = map ? named(V.walletFingerprint(map)) : '__________';
  const line = (l) => `<div style="height:.5in"><b style="width:1.9in;display:inline-block;white-space:nowrap">${l}</b></div>`;
  // Two copies: if the only one is lost and the passphrases are forgotten, the vault cannot be opened.
  return [1, 2].map((c) => `<div class="sheet doc">
    ${runHead()}
    <h2>Passphrase letter · wallet ${fp} · copy ${c} of 2</h2>
    <p><b>Secret.</b> Seal this letter and keep it where <b>no key card</b> is kept: with a solicitor, or in a separate safe place. The passphrases alone open nothing. With 2 key cards, they open the vault.</p>
    <div class="lines">${line('Key 1 passphrase')}${line('Key 2 passphrase')}${line('Key 3 passphrase')}</div>
    <p>Write each passphrase <b>exactly</b>: ${S.passOwn ? 'every capital, space and dash counts. Ones 3keys made are 6 words, lower case, joined by "-"; one you chose yourself is written exactly as you typed it.' : 'as the page showed it, 6 words, all lower case, joined by "-" (like <span class="mono">apple-river-…</span>).'} Each one only works with its own key card. Fill in <b>both copies</b> and seal them in <b>two different locations</b>, neither of them holding a key card.</p>
    <h3>For whoever opens this letter</h3>
    <p>You also need 2 of the 3 key cards and the wallet map (${mapWhere()}). The map sheet says where they are, and the recovery guide says what to do.</p>
    ${NO_SUPPORT()}
  </div>`).join('');
}

function mapSheet(map) {
  const fp = V.walletFingerprint(map);
  const hp = hasPassphrases();
  const keyRow = (n) => `<div class="mrow k${n}"><span class="kchip">KEY ${n}</span><span class="fillin"></span><span class="when">checked on</span></div>`;
  const row = (l, v = '') => `<div class="mrow"><span class="lab">${l}</span><span class="fillin">${v ? esc(v) : ''}</span></div>`;
  return `<div class="sheet doc mapsheet">
    ${runHead()}
    ${stepHead(6, 'The map: keep it somewhere safe, away from the key cards')}
    <h2>Map of wallet ${named(fp)}</h2>
    <p class="netw">No secrets on this sheet.</p>
    <div class="mapqr"><div class="q">${qr(map)}<div class="qlab">WALLET MAP · NOT FOR PAYING IN</div></div>
      <div class="mapside"><p><b>The wallet map.</b> A wallet like Sparrow, or the 3keys online helper, reads this QR to find the vault and show the balance. It can never spend. Never pay to it, and never hold a key card up to an online camera. For a quick phone check, use the Check-your-balance sheet.</p>
    <h3>Where things are</h3>
    <div class="mrows">${keyRow(1)}${keyRow(2)}${keyRow(3)}${hp ? row('Passphrase letter') : ''}${S.keysWithMap === false ? row('Wallet map cards', 'one with each key card') : ''}${row('Receive cards')}</div></div></div>
    <h3>To open the vault</h3>
    <div class="abcd">
      <div><span>A</span><b>Collect any 2 key cards</b>${hp ? ' and the passphrase letter' : ''}. Any two colours work.${hp ? '' : ' This vault has <b>no passphrases</b>: the words are enough.'}</div>
      <div><span>B</span><b>Online:</b> 3keys online helper → <b>Prepare sweep</b>. Scan the QR above, Find deposits, enter your own wallet's address.</div>
      <div><span>C</span><b>Airplane mode:</b> 3keys → Sweep. Enter any 2 cards' words${hp ? ' and passphrases' : ''} to sign — safer, the second on another offline device, so no device sees two keys.</div>
      <div><span>D</span><b>Online again:</b> send it. Check the money arrived in your own wallet.</div>
    </div>
    <div class="two">
      <div><b>Lost one key card?</b> Nothing is lost. Open the vault with the other two, into a new vault.</div>
      <div><b>3keys gone one day?</b> Any standard wallet opens it, such as Sparrow: 2-of-3 multisig, native segwit (P2WSH). The recovery guide has the steps.</div>
    </div>
    <h3>Record</h3>
    <div class="mrows two">${row('Set up on', S.born?.date || '')}${row('Test spend on')}${row('Receive cards printed')}${row('Opened (swept) on')}</div>
    <div class="mrows">${row('Looked at, yearly', '')}</div>
    <p class="small">Once a year: is each card where it says above, and still readable? Write the date. If a card looks worn, run Check my cards on an offline device and copy it onto a fresh card.</p>
    ${NO_SUPPORT()}
  </div>`;
}

// A whole sheet for one job: see what is in the vault from a phone, no app and no words. One big QR that opens
// the hosted balance checker with this vault filled in (the map rides in the URL fragment, never sent to a server).
function balanceSheet(map) {
  const fp = V.walletFingerprint(map);
  return `<div class="sheet doc balsheet">
    ${runHead()}
    <h1>Check your balance</h1>
    <h2>Wallet ${named(fp)}</h2>
    <p class="netw">No secrets on this sheet.</p>
    <div class="balbig">
      <div class="q">${qr(balanceLink(map), 'medium')}<div class="qlab">SCAN TO CHECK BALANCE</div></div>
      <div class="balsteps">
        <ol>
          <li><b>Point your phone's camera at the code</b>, the same as scanning any QR, and tap the link that appears.</li>
          <li>It opens the <b>3keys balance checker</b> with this vault already filled in.</li>
          <li>Tap <b>Check balance</b>. It shows the total, and every deposit.</li>
        </ol>
        <p><b>This can never spend</b>, and it never asks for your words: it only reads the public blockchain. Anyone who scans it can see the balance, so keep this sheet with your other papers.</p>
        <p class="small">It needs the 3keys website to be online. No camera, or want your own wallet such as Sparrow? Use the wallet map QR on the map sheet instead.</p>
      </div>
    </div>
    ${NO_SUPPORT()}
  </div>`;
}

// A whole sheet for getting bitcoin out: the vault opens once and fully, so spending means sweeping it all to
// your everyday wallet. Clear numbered steps, the same A-B-C-D as the map sheet but with room to explain.
function spendSheet(map) {
  const fp = V.walletFingerprint(map);
  const hp = hasPassphrases();
  return `<div class="sheet doc spendsheet">
    ${runHead()}
    <h1>Getting your bitcoin out</h1>
    <h2>Wallet ${named(fp)}</h2>
    <p class="netw">To spend or move your bitcoin.</p>
    <p class="lead">A vault opens <b>once, and fully</b>. You do not pay a shop straight from it. To spend or move your bitcoin, <b>sweep the whole vault into your everyday wallet</b> — a hardware wallet or a wallet app — and spend from there.</p>
    <ol class="bigsteps">
      <li><b>Collect any 2 key cards.</b> Any two colours work${hp ? ', and the passphrase letter' : ''}. One card alone cannot open the vault.</li>
      <li><b>Online — make a sweep code.</b> Open the 3keys online helper, go to <b>Prepare sweep</b>, scan the wallet map QR on the map sheet, tap <b>Find deposits</b>, and paste a receive address from your everyday wallet. It makes a <b>sweep code</b> — it holds no keys and cannot spend.</li>
      <li><b>Airplane mode — sign.</b> On a device in airplane mode, open 3keys → <b>Sweep</b>, put in the sweep code, check the address matches your own wallet, and sign with <b>any 2 key cards</b>${hp ? ' and their passphrases' : ''}. Safer still: enter the second card on another offline device, so no device ever sees two keys.</li>
      <li><b>Online — send it.</b> Broadcast the signed sweep in the helper. Check the bitcoin arrived in your everyday wallet, then write "Swept on" on your map sheet. The vault is now empty and retired.</li>
    </ol>
    <div class="panel tip">
      <p><b>Just combining or testing?</b> In the helper choose <b>Move within this vault</b> instead of your own wallet. It moves the coins to one of your own receive cards, so the vault stays a vault — good for a first small test spend, or for joining many small deposits into one.</p>
    </div>
    <p class="small"><b>No 3keys one day?</b> The recovery guide opens this same vault in Sparrow, Electrum or Bitcoin Core, with any 2 key cards and the wallet map.</p>
    ${NO_SUPPORT()}
  </div>`;
}

// The 3 keys inside a wallet map, in order: Key 1, 2, 3.
const mapKeys = (map) => [...map.matchAll(/\[([0-9a-f]{8})\/([^\]]+)\]([1-9A-HJ-NP-Za-km-z]+)\/0\/\*/g)].map((m) => ({ fp: m[1], path: m[2], xpub: m[3] }));
// The wallet map printed key by key: each key on its own line, in its own colour and labelled, so it reads in black and white too.
function mapColoured(map) {
  const keys = mapKeys(map);
  const [head] = map.split('[');
  const tail = map.slice(map.lastIndexOf('/0/*') + 4);
  return `<div class="map">${esc(head)}${keys.map((k, i) => `<div class="k k${i + 1}"><b>Key ${i + 1} ▸</b> [${k.fp}/${esc(k.path)}]<u>${esc(k.xpub)}</u>/0/*${i < 2 ? ',' : ''}</div>`).join('')}${esc(tail)}</div>`;
}

function guideSheet(map) {
  const fp = V.walletFingerprint(map);
  const coin = S.net === 'mainnet' ? 0 : 1;
  return `<div class="sheet doc">
    ${runHead()}
    <p class="extra">EXTRA PAGES · only needed to use Sparrow, or if 3keys is ever gone. Keep with the map sheet.</p>
    <h2>Recovery guide · wallet ${named(fp)}</h2>
    <p>This vault is a standard Bitcoin 2-of-3 multisig wallet (P2WSH, sortedmulti). You can open it with 3keys or without it.</p>
    <h3>With 3keys</h3>
    <ol>
      <li>Get 3keys from github.com/defenwycke/3keys and check it against SHA256SUMS there.</li>
      <li><b>Online helper</b> (3keys-online.html, on any online device): go to <b>Prepare sweep</b>, scan ${mapOnline()}, tap Find deposits, enter the address of your own wallet and make a sweep code.</li>
      <li><b>3keys page, in airplane mode:</b> Sweep, scan or open the sweep code, check the address, then enter any 2 key cards${hasPassphrases() ? ' and their passphrases' : ' (no passphrases: leave that field empty)'}. It gives you a signed transaction. Safer: after the first card, choose "sign the second card on another offline device" and finish there, so no device sees 2 keys. A PSBT from Sparrow or another wallet can be used in place of the sweep code.</li>
      <li><b>Online helper again:</b> Broadcast. Then check the money arrived in your own wallet.</li>
    </ol>
    <p>On one phone: open both pages in Safari or Chrome first, then turn on airplane mode for step 3. Copy the signed transaction, then <b>close the 3keys tab</b> before you turn airplane mode off for step 4: no key words stay open on a device that goes online. The online helper never asks for words.</p>
    <h3>Without 3keys — any standard wallet (Sparrow shown)</h3>
    <p>Three stages: watch the vault online, sign it offline, then send it.</p>
    <ol class="recovery">
      <li><b>Watch the vault</b> — online computer, no words.
        <span class="sub">${coin ? 'Tools → Restart In → Signet (practice coins), then ' : ''}File → New Wallet → Multi Signature → 2 of 3 → Native Segwit (P2WSH).</span>
        <span class="sub">Beside <b>Descriptor</b>, click the <b>camera</b> button and scan ${mapOnline()} — or click Edit… and paste the wallet map below. All 3 keys fill in; tap Apply. The addresses shown must match your receive cards.</span>
        <span class="sub">Balance looks short? Raise the gap limit (Settings → Advanced) to the highest receive card number used, plus 20.</span>
        <span class="sub">Build a transaction sending <b>everything</b> to your own wallet — use <b>Max</b>: one output, no change (change would land on an address 3keys never checks). Save it unsigned (PSBT) to a USB stick.</span>
      </li>
      <li><b>Sign</b> — a computer in airplane mode, reset afterwards.
        <span class="sub">${coin ? 'Tools → Restart In → Signet here too, then ' : ''}New wallet → Multi Signature → 2 of 3 → Native Segwit.</span>
        <span class="sub">Add <b>two</b> keystores from your cards: New or Imported Software Wallet → Mnemonic Words (BIP39), the card's 12 words${hasPassphrases() ? ', plus its passphrase <b>exactly as written in the letter</b> (3keys-made ones are lower case, joined by "-")' : ' and no passphrase'}, derivation <span class="mono">m/48'/${coin}'/0'/2'</span>.</span>
        <span class="sub">Add the <b>third</b> keystore for the card you do <b>not</b> have: xPub / Watch Only, using its fingerprint and its own QR below.</span>
        <span class="sub">Load the PSBT, sign, and save it.</span>
      </li>
      <li><b>Send</b> — back on the online computer.
        <span class="sub">Load the signed transaction in the watching wallet and Broadcast.</span>
      </li>
    </ol>
    <div class="panel warn gwarn"><b>Never scan the wallet map QR into a single key's box.</b> Sparrow would take only Key 1 again. For one key at a time, use that key's own QR, below.</div>
    ${S.born?.date ? `<h3>When it was made</h3><p>${esc(bornText())}. A recovery wallet that asks for a start date (Bitcoin Core's rescan, for example) can start from a week before this.</p>` : ''}
    <h3>Wallet map (output descriptor)</h3>
    ${mapColoured(map)}
    <p style="font-size:9pt">Each key: [fingerprint/48h/${coin}h/0h/2h]xpub, Key 1, 2 and 3 in that order. The part to copy into a tpub / xpub box is underlined.</p>
    <h3>The keys one by one</h3>
    <div class="keyqrs">${mapKeys(map).map((k, i) => `<div class="kq k${i + 1}">
      <div class="q">${qr(k.xpub)}</div>
      <div><b>Key ${i + 1}</b><br>Master fingerprint <b class="mono">${k.fp}</b><br>Derivation <span class="mono">m/48'/${coin}'/0'/2'</span><br><span class="muted">The QR holds this key's ${coin ? 'tpub' : 'xpub'} only: scan it into that key's box. Not an address: never pay to it.</span></div>
    </div>`).join('')}</div>
    ${NO_SUPPORT()}
  </div>`;
}

// The kit printed after creation. Key cards are printed blank BEFORE creation (doc 'blank').
const DOCS = { mapcards: mapCards, receive: (m) => receiveSheet(m, 0), map: mapSheet, balance: balanceSheet, out: spendSheet, guide: guideSheet, letter: passLetter };
// Where the wallet map QR is, in the vault's own papers.
// On an online device (the online helper, Sparrow watching), never a key card: its words would be in front of an
// online camera, or in a photo. The map sheet carries the same QR and nothing secret.
function mapOnline() {
  return S.keysWithMap === false ? 'the QR on the map sheet or on a wallet map card' : 'the QR on the map sheet (never a key card: its words would be in view of an online camera)';
}
function mapWhere() {
  if (S.keysWithMap === true) return 'the QR on any key card';
  if (S.keysWithMap === false) return 'the QR on any wallet map card';
  return 'the wallet map QR, on the key cards or the wallet map cards';
}
const EXTRA_DOCS = {
  // One device: the finished key cards, printed once the keys exist and before their words are written on.
  keys: (map) => titleSheet(map) + coverSheet(map) + startSheet(map) + keySheets({ passphrase: hasPassphrases(), map }) + placeSheet(map) + (hasPassphrases() ? passLetter(map) : ''),
  keycards: (map) => keySheets({ passphrase: hasPassphrases(), map }),
  blank: () => titleSheet(null) + coverSheet(null) + startSheet(null) + keySheets({ passphrase: S.mode !== 'quick' }) + placeSheet(null) + (S.mode !== 'quick' ? passLetter(null) : ''),
  filled: (map) => keySheets({ words: S.printed, passphrase: false, map }),
  start: startSheet,
};

// The printed kit's key cards carry the wallet map QR themselves, so it needs no separate wallet map cards.
// Receive cards print only once every key card has passed Check against the printed wallet map: Check is the
// one defence against a device or setup code that slipped in a key that is not on your cards.
// What "Print everything" holds, in words.
function kitList() {
  const l = [S.printed || !S.startPrinted ? 'the cover and Start here pages' : null, S.printed ? 'key cards with words' : S.keysWithMap ? null : 'Wallet map cards', S.printed || !S.startPrinted ? 'check-and-place sheet' : null, receiveAllowed() ? 'receive cards #1–20' : null, 'map sheet', 'check-balance sheet', 'getting-your-bitcoin-out sheet', 'recovery guide', letterInKit() ? 'passphrase letter' : null].filter(Boolean).join(', ');
  return l[0].toUpperCase() + l.slice(1);
}
const receiveAllowed = () => !!S.printed || (!!S.map && S.checked === S.map);
function kitDocs() {
  const { mapcards, letter, receive, ...rest } = DOCS;
  const recv = receiveAllowed() ? [receive] : [];
  if (S.printed) return [titleSheet, coverSheet, startSheet, EXTRA_DOCS.filled, placeSheet, ...recv, ...Object.values(rest)];
  return [...(S.startPrinted ? [] : [titleSheet, coverSheet, startSheet]), ...(S.keysWithMap ? [] : [mapcards]), ...(S.startPrinted ? [] : [placeSheet]), ...recv, ...Object.values(rest), ...(letterInKit() ? [letter] : [])];
}

function printDoc(doc) {
  if (['blank', 'keys'].includes(doc) && S.mode !== 'quick') S.letterEarly = true;
  if (doc === 'keys' && S.c) S.c.printedKeys = true;
  if (['all', 'mapcards', 'filled', 'guide', 'keys', 'keycards'].includes(doc)) S.kitPrinted = true;
  if (['all', 'keys', 'blank', 'start'].includes(doc)) S.startPrinted = true;
  if (['all', 'map', 'guide'].includes(doc)) S.restPrinted = true; // the map sheet and guide: printed once is enough
  if (doc === 'receive' && !receiveAllowed()) { S.err = 'Check all 3 key cards first: the receive cards print once every card is proven.'; return go('check'); }
  printHtml(doc === 'all' ? kitDocs().map((f) => f(S.map)).join('') : (DOCS[doc] || EXTRA_DOCS[doc])(S.map));
}

// Some viewers silently ignore window.print() (a file opened inside another app on iPhone, a sandboxed frame).
// So the pages are always shown on screen too, with a way out that works everywhere.
const PRINT_NOTE = `<div class="printnote">
  <b>Preview of the pages to print.</b>
  <div class="row"><button data-pact="print">Print</button><button class="ghost" data-pact="close">Close preview</button></div>
</div>`;

function printHtml(html) {
  printEl.classList.remove('preview'); // printed only: the pages are not shown on screen
  printEl.innerHTML = html;
  try { window.print(); } catch { /* the print screen says what to do */ }
}
function closePrint() { printEl.innerHTML = ''; printEl.classList.remove('preview'); }

printEl.addEventListener('click', (e) => {
  const b = e.target.closest('[data-pact]');
  if (!b) return;
  if (b.dataset.pact === 'print') { try { window.print(); } catch { /* see note */ } }
  else { closePrint(); window.scrollTo(0, 0); }
});

// The wallet map says which network it is for (coin 0 = real bitcoin, 1 = practice): follow it, not the dropdown.
function netFromMap(map) {
  const coin = /\/48h\/(\d)h\//.exec(map)?.[1];
  if (coin === '0' && S.net !== 'mainnet') S.net = 'mainnet';
  if (coin === '1' && S.net === 'mainnet') S.net = 'testnet';
}

// ---------------- actions ----------------

const ACT = {
  halfDone: () => {
    if (!confirm('Copied or saved it? Once you leave, this half-signed sweep is gone, and you would start again from the sweep code.')) return;
    ACT.home();
  },
  backToPrint: () => { S.c.step = 'print'; render(); },
  home: () => {
    if (S.screen === 'create' && S.c?.keys?.length && !confirm('Leave? This vault is not finished: its keys are forgotten, and any key cards printed for it become useless.')) return;
    S.chk = null; S.printed = null; S.sw = null; S.c = null; S.allowOnline = null; closePrint(); go('home'); },
  allowOnline: () => {
    if (!S.blockNet || S.blockNet !== S.net) return render();
    if (S.net === 'mainnet' && val('offlineok').trim().toLowerCase() !== 'my device is offline') { S.err = 'Type "my device is offline" to continue.'; return render(); }
    S.allowOnline = S.net;
    render();
  },
  startCreate: () => {
    S.net = val('net') || S.net;
    S.map = null;
    S.multi = false;
    S.printed = null;
    S.mode = null;
    S.name = ''; // a new vault starts unnamed
    S.letterEarly = false;
    S.passOwn = false;
    S.kitPrinted = false; S.restPrinted = false; S.startPrinted = false;
    S.born = null;
    S.keysWithMap = null;
    S.c = newKeyState(0, []);
    S.c.step = 'mode';
    S.rng = V.rngHealth(); // one self-test per vault, shown on the key-making screens
    go('create');
  },
  goAbout: () => go('about'),
  goMulti: () => { S.net = val('net') || S.net; S.keysWithMap = false; S.one = null; S.mode = null; S.printed = null; S.letterEarly = false; S.passOwn = false; S.kitPrinted = false; S.restPrinted = false; S.startPrinted = false; S.born = null; go('multi'); },
  startChain: () => { S.map = null; S.c = newKeyState(0, [], false, true); S.rng = V.rngHealth(); go('create'); },
  continueChain: async () => {
    const file = document.getElementById('setupfile').files[0];
    const text = file ? await file.text() : val('setup');
    const s = V.parseSetupCode(text);
    S.net = s.network; // the code says which network the vault is on
    S.map = null;
    S.c = newKeyState(s.keys.length, s.keys.map((k) => ({ fingerprint: k.fingerprint, origin: k.origin, xpub: k.xpub, identity: k.identity })), false, true);
    go('create');
  },
  copyKey: async (el) => {
    try { await navigator.clipboard.writeText(S.one.code); el.textContent = 'Copied'; } catch { document.getElementById('keycode').select(); }
  },
  saveKey: () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([S.one.code], { type: 'text/plain' }));
    a.download = `3keys-setup-after-key-${S.one.n}.txt`;
    a.click();
  },
  startCombine: () => { S.cmb = {}; go('combine'); },
  combine: async () => {
    const keys = [];
    for (const n of [1, 2, 3]) {
      const file = document.getElementById('kf' + n).files[0];
      const text = file ? await file.text() : val('kc' + n);
      S.cmb[n] = text.trim();
      if (!S.cmb[n]) throw new Error(`Key ${n} is missing.`);
      let k;
      try { k = V.parseKeyCode(S.cmb[n], S.net); } catch (e) { throw new Error(`Key ${n}: ${e.message}`); }
      if (k.n !== null && k.n !== n) throw new Error(`The code in the Key ${n} box was made as Key ${k.n}. Put each code in its own box.`);
      if (keys.some((p) => p.identity === k.identity)) throw new Error(`Key ${n} is the same key as an earlier one. Each device must make its own key.`);
      keys.push(k);
    }
    S.map = V.walletMap(keys);
    S.made = S.map;
    S.checked = null;
    S.kitPrinted = false; S.restPrinted = false; S.startPrinted = false;
    S.born = vaultBorn();
    S.multi = true;
    S.keysWithMap = false;
    S.cmb = null;
    go('created');
  },
  roll: (el) => { const b = document.getElementById('rolls'); b.value += el.dataset.v; updateRolls(); S.c.draft = b.value; },
  unroll: () => { const b = document.getElementById('rolls'); b.value = b.value.replace(/[^1-6]/g, '').slice(0, -1); updateRolls(); S.c.draft = b.value; },
  mode: (el) => {
    S.mode = el.dataset.m;
    if (S.mode === 'printed') {
      if (S.net === 'mainnet') throw new Error('The printed kit is for practice coins only.');
      // Everything made here and printed: for learning the process, never for real money.
      S.printed = [0, 1, 2].map(() => V.newMnemonic(''));
      S.map = V.walletMap(S.printed.map((w) => V.keyFromMnemonic(w, '', S.net)));
      S.born = vaultBorn();
      S.multi = false;
      S.keysWithMap = true;
      S.c = null;
      return go('created');
    }
    S.keysWithMap = true; // the key cards are printed once the keys exist, with the wallet map on them
    S.c = newKeyState(0, [], false, false, S.mode === 'quick');
    if (S.c.quick) S.c.step = 'quick'; // the keys are made on the next screen, which only runs offline
    render();
  },
  makeQuick: () => {
    if (blocked()) return render();
    const rolls = val('rolls').replace(/[^1-6]/g, '');
    if (rolls.length < MIN_ROLLS) return;
    const extra = noiseDigest();
    // One set of rolls for all 3 keys, each key kept apart by its own tag and its own fresh device randomness.
    for (let k = 0; S.c.keys.length < 3 && k < 3; k++) { S.c.words = V.newMnemonic(rolls, undefined, extra, `quick/${k}`); S.c.pass = ''; addKey(); }
    if (S.c.keys.length < 3) { S.err = 'Something went wrong making the keys. Start again.'; return render(); }
    S.c.draft = '';
    nextKey();
  },
  noPrinter: () => { S.c.noPrinter = true; S.keysWithMap = false; render(); },
  keysReady: () => {
    if (!S.c.printedKeys && !S.c.noPrinter) { S.err = 'Print the 3 key cards first (or choose plain paper). The words go onto those cards.'; return render(); }
    if (S.mode !== 'quick') S.letterEarly = true; // the letter came with the key cards (or is handwritten): the kit never prints a blank one
    showKey(0);
    render();
  },
  useRolls: () => {
    const rolls = val('rolls').replace(/[^1-6]/g, '');
    if (rolls.length < MIN_ROLLS) return;
    if (S.c.diceOnly) {
      S.c.words = V.diceOnlyMnemonic(rolls);
      S.c.rolls = rolls;
    } else {
      S.c.words = V.newMnemonic(rolls, undefined, noiseDigest(), `key/${S.c.k}`);
    }
    S.c.step = S.c.single ? 'words' : 'pass';
    render();
  },
  wroteWords: () => {
    if (!document.getElementById('wrote').checked) { S.err = 'Tick the box once all 12 words are on the card.'; return render(); }
    const wp = document.getElementById('wrotepass');
    if (wp && !wp.checked) { S.err = 'Tick the box once the passphrase is in both copies of the letter.'; return render(); }
    if (!S.c.single) {
      const c = S.c;
      c.sec[c.k] = null; // this key's words are on paper now: forget them
      if (c.k < 2) { showKey(c.k + 1); return render(); }
      S.made = S.map;
      S.checked = null;
      S.multi = false;
      S.c = null;
      return go('created');
    }
    if (S.c.quick) return finishKey();
    S.c.step = 'pass';
    render();
  },
  newPass: () => { try { S.c.pass = V.newPassphrase(); S.c.own = false; S.c.passFail = false; } catch { S.c.passFail = true; S.c.own = true; } render(); },
  ownPass: () => { S.c.own = true; render(); },
  keepPass: () => {
    if (S.c.own) {
      const p = val('ownpass');
      if (p !== p.trim()) { S.err = 'Remove the space at the start or end: it would be part of the passphrase and is easy to forget.'; return render(); }
      if (p.split(/[\s-]+/).filter((w) => w.length >= 3).length < 6 && p.length < 30) { S.err = 'Too short. Use at least 6 words or 30 characters.'; return render(); }
      S.c.pass = p; // exactly as typed: Sparrow, Electrum and Core take it exactly
      S.c.own = false;
      S.passOwn = true; // the letter then says "exactly as chosen", not the generated format
    }
    if (S.c.single) return finishKey();
    if (!addKey()) {
      S.err = 'This key has the same words as an earlier one (the same dice rolls?). Roll again for this key.';
      S.c = newKeyState(S.c.k, S.c.keys, S.c.diceOnly, false, false, S.c.sec);
      return go('create');
    }
    nextKey();
  },
  goPrint: () => go('print'),
  printDoc: (el) => printDoc(el.dataset.doc),
  preview: () => {
    printEl.innerHTML = PRINT_NOTE + kitDocs().map((f) => f(S.map)).join('');
    printEl.classList.add('preview');
    printEl.scrollIntoView();
  },
  startCheck: () => { S.chk = { parsed: false, verified: [] }; go('check'); },
  startRebuild: () => { S.chk = { rebuild: true, fp: '', keys: [] }; render(); },
  rebuildFp: () => {
    const fp = val('rfp').trim().toUpperCase();
    if (!/^[0-9A-F]{8}$/.test(fp)) { S.err = 'The wallet fingerprint is 8 characters, 0 to 9 and A to F.'; return render(); }
    S.chk.fp = fp;
    render();
  },
  rebuildKey: () => {
    const r = S.chk;
    const words = V.normalizeWords(val('words'));
    if (!V.isValidMnemonic(words)) { S.err = 'Those are not 12 valid words. Check the spelling of each word.'; S.keep = { words: val('words'), pass: val('pass') }; return render(); }
    r.noPass = (r.keys.length ? r.noPass : true) && val('pass') === '';
    // Public parts only, one per way of reading the passphrase.
    r.keys.push(V.passphraseCandidates(val('pass')).map((c) => {
      const key = V.keyFromMnemonic(words, c, S.net);
      return { fingerprint: key.fingerprint, origin: key.origin, xpub: key.xpub, identity: V.keyIdentity(key.account) };
    }));
    if (r.keys.length < 3) return render();
    const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
    for (const o of orders) for (const a of r.keys[o[0]]) for (const b of r.keys[o[1]]) for (const c of r.keys[o[2]]) {
      let map;
      try { map = V.walletMap([a, b, c]); } catch { continue; }
      if (V.walletFingerprint(map) === r.fp) {
        r.map = map;
        S.map = map;
        S.checked = map; // every card was needed to make it: all 3 are proven
        S.made = null;
        S.printed = null;
        S.mode = r.noPass ? 'quick' : null;
        S.born = null; // a rebuilt map does not say when the vault was made
        S.keysWithMap = false; // new wallet map cards are printed for the cards you have
        S.kitPrinted = false; S.restPrinted = false; S.startPrinted = false;
        return render();
      }
    }
    r.keys = [];
    S.err = `These 3 cards and passphrases do not make wallet ${r.fp}. Check each card's words and passphrase (exactly as written in the letter), and that the network at the top is the vault's (${NET_LABEL[S.net]} now), then enter all 3 again.`;
    render();
  },
  reprint: (el) => {
    const hp = document.getElementById('haspass');
    if (hp) { S.mode = hp.checked ? null : 'quick'; S.printed = null; } // the papers' wording follows it
    S.map = S.chk.map;
    printDoc(el.dataset.doc);
  },
  othersChecked: () => {
    if (!document.getElementById('othersok').checked) { S.err = 'Tick the box once every other card has passed Check on its own device.'; return render(); }
    S.checked = S.chk.map;
    S.map = S.chk.map;
    printDoc('receive');
  },
  loadMap: () => {
    const map = val('map').trim();
    try {
      netFromMap(map);
      if (S.mapTyped) {
        const fp = val('mapfp').trim().toUpperCase();
        if (!fp) throw new Error('This wallet map was typed or pasted, not scanned: also type the wallet fingerprint printed on your wallet map card.');
        V.parseWalletMap(map, S.net);
        if (fp !== V.walletFingerprint(map)) throw new Error('This wallet map does not match the fingerprint you typed. Check both against your printed card.');
      }
      if (S.map && map !== S.map && S.screen === 'check' && S.made === S.map) throw new Error(`This wallet map is not the one of the vault you just made (wallet ${V.walletFingerprint(S.map)}). Scan ${mapWhere()} for that vault: a card from an earlier try looks the same but belongs to another vault.`);
      V.parseWalletMap(map, S.net);
      S.chk = { parsed: true, map, verified: [] };
      if (map !== S.made) { S.born = null; S.keysWithMap = null; } // only the vault made on this device knows its birthday and its papers
      S.map = map;
    } catch (e) { S.err = e.message + ` (network: ${NET_LABEL[S.net]})`; }
    render();
  },
  checkKey: () => {
    const k = S.chk;
    const words = V.normalizeWords(val('words'));
    if (!V.isValidMnemonic(words)) { k.msg = 'Those are not 12 valid words. Check the spelling of each word.'; k.msgOk = false; S.keep = { words: val('words'), pass: val('pass') }; return render(); }
    const pos = V.findCardKey(k.map, words, val('pass'), S.net)?.pos;
    if (!pos) { k.msg = 'This card and passphrase do not open this vault. Check each word against the card. If the vault has passphrases, the passphrase is the most likely mistake: try the other lines of the letter too. Or the card belongs to another vault: compare the wallet fingerprint printed on it.'; k.msgOk = false; S.keep = { words: val('words'), pass: '', passWrong: true }; }
    else {
      if (!k.verified.includes(pos)) k.verified.push(pos);
      k.verified.sort();
      if (k.verified.length === 3) { S.checked = k.map; S.map = k.map; }
      const id = mapKeys(k.map)[pos - 1]?.fp;
      k.msg = `This is Key ${pos} of 3${id ? ` (Key ID ${id})` : ''}. It opens this vault. The card must say Key ${pos} of 3${id ? ` and Key ID ${id}` : ''}: if it says something else, correct the card now.`;
      k.msgOk = true;
    }
    render();
  },
  startSweep: () => { S.sw = { step: 'load' }; go('sweep'); },
  readSweep: async () => {
    const map = val('map').trim();
    const file = document.getElementById('codefile').files[0];
    let code = val('code');
    let bin = null;
    if (file) {
      const b = new Uint8Array(await file.arrayBuffer());
      if (V.PSBT_MAGIC.every((x, i) => b[i] === x)) bin = b;
      else code = new TextDecoder().decode(b);
    }
    netFromMap(map);
    V.parseWalletMap(map, S.net);
    if (bin || V.isPsbtText(code)) return readPsbt(map, bin || code);
    const req = V.decodeSweepCode(code);
    if (req.network !== S.net) throw new Error(`This sweep code is for ${NET_LABEL[req.network]}. Choose that network on the home screen.`);
    if (req.wallet !== V.walletFingerprint(map)) throw new Error('This sweep code was made for a different wallet map.');
    // Rebuild the whole transaction from our own wallet map: the code only names coins, amount and destination.
    const built = V.buildSweep(map, S.net, req.utxos, req.destination, { fee: req.fee, lockTime: req.lockTime });
    const info = V.describeSweep(built.psbt, S.net);
    const { feeWarn, feeHigh } = sweepWarnings(info);
    S.map = map;
    // Combining: the destination is one of this vault's own receive cards.
    let selfCard = 0;
    if (req.toCard !== undefined) {
      if (V.addresses(map, S.net, req.toCard, 1)[0].address !== info.destination.toLowerCase()) throw new Error(`This sweep code says it combines into receive card #${req.toCard + 1}, but that is not this vault's card #${req.toCard + 1}. Do not sign it.`);
      selfCard = req.toCard + 1;
    }
    S.sw = { step: 'review', map, psbt: built.psbt, info, feeWarn, feeHigh, signedBy: [], selfCard };
    render();
  },
  handOn: () => {
    const w = S.sw;
    w.half = V.psbtToBase64(w.psbt);
    w.psbt = null;
    w.step = 'half';
    render();
  },
  copyHalf: async (el) => {
    try { await navigator.clipboard.writeText(S.sw.half); el.textContent = 'Copied'; } catch { document.getElementById('half').select(); }
  },
  saveHalf: () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([V.psbtFromBytesOrText(S.sw.half)], { type: 'application/octet-stream' }));
    a.download = 'half-signed-sweep.psbt';
    a.click();
  },
  reviewOk: () => {
    const dest = S.sw.info.destination.toLowerCase();
    let part = val('addrpart').toLowerCase().replace(/[\s-]/g, '');
    if (part.startsWith('bitcoin:')) part = part.slice(8).split('?')[0];
    if (part !== dest && part !== dest.slice(8, 16)) { S.err = 'That does not match the address above. Read characters 9 to 16 from your own wallet, not from this page. If they really differ, do not sign: the address was changed.'; return render(); }
    if (S.sw.feeHigh && !document.getElementById('feeok')?.checked) { S.err = 'Read the warning, then tick the box to accept it, or make a new sweep code.'; return render(); }
    if (S.sw.signedBy.length >= 2) { S.sw.hex = V.finalizeSweep(S.sw.psbt); S.sw.psbt = null; S.sw.step = 'done'; return render(); }
    S.sw.step = 'key';
    render();
  },
  signKey: () => {
    const w = S.sw;
    const words = V.normalizeWords(val('words'));
    if (!V.isValidMnemonic(words)) { S.err = 'Those are not 12 valid words. Check the spelling of each word.'; S.keep = { words: val('words'), pass: val('pass') }; return render(); }
    const found = V.findCardKey(w.map, words, val('pass'), S.net);
    const key = found?.key;
    const pos = found?.pos;
    if (!pos) { S.err = 'This card and passphrase do not open this vault. Check each word against the card. If the vault has passphrases, the passphrase is the most likely mistake: try the other lines of the letter too.'; S.keep = { words: val('words'), pass: '', passWrong: true }; return render(); }
    if (w.signedBy.includes(pos)) { S.err = `Key ${pos} has already signed. Use one of the other two cards.`; return render(); }
    w.psbt = V.signSweep(w.psbt, key, w.map, S.net);
    w.signedBy.push(pos);
    w.signedHere = true;
    if (w.signedBy.length === 2) {
      w.hex = V.finalizeSweep(w.psbt);
      w.psbt = null;
      w.step = 'done';
    }
    render();
  },
  copyHex: async (el) => {
    try { await navigator.clipboard.writeText(S.sw.hex); el.textContent = 'Copied'; } catch { document.getElementById('hex').select(); }
  },
  saveHex: () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([S.sw.hex], { type: 'text/plain' }));
    a.download = 'signed-sweep.txt';
    a.click();
  },
  startRefill: () => { S.born = null; S.refillFirst = null; go('refill'); }, // a wallet map alone does not say when the vault was made
  printRefill: () => {
    const map = val('map').trim();
    const b = Number(val('batch'));
    if (!(b >= 2)) { S.err = 'Choose the batch: the one after the last batch listed on your map sheet.'; return render(); }
    netFromMap(map);
    try { V.parseWalletMap(map, S.net); } catch (e) { S.err = e.message; return render(); }
    if (map === S.made && S.checked !== map) { S.err = 'This vault was made on this device and its cards have not passed Check yet. Check all 3 cards first.'; return render(); }
    S.map = map;
    S.refillFirst = V.addresses(map, S.net, 0, 1)[0].address;
    render();
    printHtml(receiveSheet(map, (b - 1) * 20));
  },
};

app.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  if (el.tagName === 'A') e.preventDefault();
  Promise.resolve().then(() => ACT[el.dataset.act](el)).catch((err) => { S.err = err.message; render(); });
});

// A die only shows 1 to 6: anything else is removed as it is typed, and the page says so.
// Bonus randomness from the device itself: when and where each roll is tapped or typed, and on phones that allow it
// without asking (Android), the motion sensors. Mixed in, never counted on: the dice are the guarantee.
let noise = [];
const addNoise = (...v) => { if (noise.length < 20000) noise.push(performance.now(), ...v); };
function noiseDigest() {
  const d = sha256(new Uint8Array(new Float64Array(noise.length ? noise : [performance.now()]).buffer));
  noise = [];
  return d;
}
if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission !== 'function') {
  window.addEventListener('devicemotion', (e) => {
    if (!S.c || !['dice', 'quick'].includes(S.c.step)) return;
    const a = e.accelerationIncludingGravity || {}, r = e.rotationRate || {};
    addNoise(a.x ?? 0, a.y ?? 0, a.z ?? 0, r.alpha ?? 0, r.beta ?? 0, r.gamma ?? 0);
  });
}
app.addEventListener('pointerdown', (e) => { if (S.c && ['dice', 'quick'].includes(S.c.step)) addNoise(e.clientX, e.clientY, e.pressure, e.width); });
app.addEventListener('keydown', (e) => { if (e.target.id === 'rolls') addNoise(e.keyCode); });

function updateRolls() {
  const box = document.getElementById('rolls');
  const bad = [...new Set(box.value.replace(/[1-6\s]/g, ''))];
  const clean = box.value.replace(/[^1-6]/g, ''); // spaces and line breaks go quietly
  if (clean !== box.value) box.value = clean;
  const n = box.value.length;
  document.getElementById('rollnote').textContent = bad.length
    ? `Removed ${bad.map((c) => `"${c}"`).join(', ')}: a die only shows 1 to 6.`
    : 'Tap the number you rolled, or type it. Only 1 to 6 count.';
  document.getElementById('rollcount').textContent = n < MIN_ROLLS ? `${n} / ${MIN_ROLLS}` : `${n} rolls: enough. Extra rolls are fine, every roll is used`;
  document.getElementById('userolls').disabled = n < MIN_ROLLS;
  const d = V.diceCheck(box.value);
  const max = Math.max(1, ...d.counts);
  document.getElementById('dicebars').innerHTML = n ? `<div class="bars">${d.counts.map((c, i) => `<div><span>${i + 1}</span><i style="width:${(100 * c) / max}%"></i><b>${c}</b></div>`).join('')}</div>
    ${d.ok === null ? '<p class="muted">After 30 rolls this checks that they look like fair dice.</p>'
      : d.ok ? '<p class="ok">Looks like fair dice.</p>'
      : `<p class="bad">This does not look like real dice: ${esc(d.problems.join('; '))}. Roll real dice again, or carry on if you are sure.</p>`}` : '';
}

app.addEventListener('input', (e) => {
  if (e.target.id === 'rolls') { updateRolls(); if (S.c) S.c.draft = e.target.value; }
  if (e.target.id === 'map') S.mapTyped = e.isTrusted;
  if (e.target.id === 'vname') S.name = e.target.value.trim().slice(0, 24);
});
app.addEventListener('change', (e) => {
  if (e.target.id === 'net') { S.net = e.target.value; render(); } // redraw: a screen may now be blocked, or must follow the new network
  if (e.target.id === 'showown') { const o = document.getElementById('ownpass'); if (o) o.classList.toggle('secret', !e.target.checked); }
  if (e.target.id === 'diceonly' && S.c) { S.c.diceOnly = e.target.checked; render(); }
});

window.addEventListener('online', render);
window.addEventListener('offline', render);
// Until the wallet map is on paper, closing the page loses it.
window.addEventListener('beforeunload', (e) => { if (S.c || (S.made && S.made === S.map && !S.kitPrinted)) { e.preventDefault(); e.returnValue = ''; } });
// A page restored from the back/forward cache shows what it showed before: draw it again under today's rules.
window.addEventListener('pageshow', (e) => { if (e.persisted) render(); });

render();
