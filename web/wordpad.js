// On-page word keyboard for typing a key card's words and passphrase.
// The phone's own keyboard never opens, so no keyboard app, autocorrect or typing history ever sees the words.
// Letters that cannot lead to a BIP39 word are disabled, so a misspelt word cannot be entered. Every BIP39
// word is unique by its first 4 letters, so a word is entered as soon as only one word fits.
// The pad writes into ordinary fields (#words, #pass): the rest of the page reads them as before.
import { wordlist } from '../src/vault.js';

const ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
const MAX = { words: 12, pass: 6 };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function wordPad(wordsId, passId) {
  return `<div class="wordpad" data-words="${wordsId}" data-pass="${passId}" data-target="words" data-prefix="">
    <div class="wp-tabs">
      <button type="button" data-wp="tab" data-t="words">12 words</button>
      <button type="button" data-wp="tab" data-t="pass">Passphrase</button>
    </div>
    <div class="wp-now" aria-live="polite"></div>
    <div class="wp-sugg"></div>
    <div class="wp-keys">${ROWS.map((r, i) => `<div>${[...r].map((c) => `<button type="button" data-wp="key" data-c="${c}">${c}</button>`).join('')}${i === 2 ? '<button type="button" data-wp="back" aria-label="Delete a letter">⌫</button>' : ''}</div>`).join('')}</div>
    <div class="row"><button type="button" class="ghost" data-wp="undo">Remove last word</button>
    <button type="button" class="ghost" data-wp="own">Use my keyboard instead</button></div>
    <p class="muted">This keyboard is part of the page, so your phone's keyboard never sees the words. Use your own keyboard only for a passphrase you made up yourself.</p>
  </div>`;
}

const field = (pad, t = pad.dataset.target) => document.getElementById(pad.dataset[t]);
const sep = (t) => (t === 'words' ? ' ' : '-');
const entered = (pad, t = pad.dataset.target) => (field(pad, t)?.value || '').trim().toLowerCase().split(t === 'words' ? /\s+/ : /[\s-]+/).filter(Boolean);
const matching = (prefix) => (prefix ? wordlist.filter((w) => w.startsWith(prefix)) : []);

function setWords(pad, t, words) {
  const f = field(pad, t);
  f.value = words.join(sep(t));
  f.dispatchEvent(new Event('input', { bubbles: true }));
}

export function refreshPads(root = document) {
  for (const pad of root.querySelectorAll('.wordpad')) {
    const t = pad.dataset.target;
    const words = entered(pad);
    const prefix = pad.dataset.prefix;
    const full = words.length >= MAX[t];
    for (const b of pad.querySelectorAll('[data-wp=tab]')) {
      const on = b.dataset.t === t;
      b.classList.toggle('ghost', !on);
      b.setAttribute('aria-pressed', on);
      b.textContent = `${b.dataset.t === 'words' ? 'Words' : 'Passphrase'} ${entered(pad, b.dataset.t).length}/${MAX[b.dataset.t]}`;
    }
    pad.querySelector('.wp-now').innerHTML = `<div class="wp-list mono">${words.map((w, i) => `<span><i>${i + 1}</i>${esc(w)}</span>`).join('')}${full ? '' : `<span class="wp-cur"><i>${words.length + 1}</i>${esc(prefix)}<b>_</b></span>`}</div>`;
    const m = matching(prefix);
    pad.querySelector('.wp-sugg').innerHTML = !prefix
      ? `<p class="muted">${full ? (t === 'words' ? 'All 12 words entered.' : 'Passphrase entered.') : `Tap the letters of word ${words.length + 1}.`}</p>`
      : m.length <= 6
        ? m.map((w) => `<button type="button" data-wp="pick" data-w="${w}">${w}</button>`).join('')
        : `${m.includes(prefix) ? `<button type="button" data-wp="pick" data-w="${prefix}">${prefix}</button>` : ''}<p class="muted">${m.length} words start with "${esc(prefix)}"</p>`; // a whole word that starts others (win → wind, wine…) can always be picked
    const next = new Set(m.length ? m.map((w) => w[prefix.length]) : wordlist.map((w) => w[0]));
    for (const b of pad.querySelectorAll('[data-wp=key]')) b.disabled = full || !next.has(b.dataset.c);
    pad.querySelector('[data-wp=back]').disabled = !prefix;
    pad.querySelector('[data-wp=undo]').disabled = !words.length && !prefix;
  }
}

function commit(pad, word) {
  const t = pad.dataset.target;
  const words = [...entered(pad), word];
  pad.dataset.prefix = '';
  setWords(pad, t, words);
  if (t === 'words' && words.length === MAX.words && field(pad, 'pass')) pad.dataset.target = 'pass';
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-wp]');
  if (!b || b.disabled) return;
  const pad = b.closest('.wordpad');
  const act = b.dataset.wp;
  if (act === 'tab') { pad.dataset.target = b.dataset.t; pad.dataset.prefix = ''; }
  if (act === 'key') {
    pad.dataset.prefix += b.dataset.c;
    const m = matching(pad.dataset.prefix);
    if (m.length === 1) commit(pad, m[0]);
  }
  if (act === 'pick') commit(pad, b.dataset.w);
  if (act === 'back') pad.dataset.prefix = pad.dataset.prefix.slice(0, -1);
  if (act === 'undo') {
    if (pad.dataset.prefix) pad.dataset.prefix = '';
    else setWords(pad, pad.dataset.target, entered(pad).slice(0, -1));
  }
  if (act === 'own') {
    // A made-up passphrase may not be BIP39 words: hand both fields back to the device keyboard.
    // Only the passphrase goes to the device keyboard; the 12 words stay on the page's own keys.
    field(pad, 'pass')?.setAttribute('inputmode', 'text');
    pad.dataset.target = 'words';
    pad.dataset.own = '1';
    field(pad, 'pass')?.focus();
    return;
  }
  refreshPads(pad.parentElement);
});

// Typing on a hardware keyboard into the fields still works; keep the pad's view in step.
document.addEventListener('input', (e) => { if (e.target.closest?.('.panel')?.querySelector('.wordpad')) refreshPads(e.target.closest('.panel')); });
