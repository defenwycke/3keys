// Moving a public code between devices by QR, whatever its size.
// Small: one QR code. Large (a sweep code carries whole earlier transactions): an animated QR that loops
// through numbered parts "3KP<i>/<n>/<id>:<piece>"; the scanner keeps reading until it has every part.
// <id> is the start of the whole code's SHA-256: parts of two different codes never mix, and the joined code is
// checked against it. A file is always offered as well, and is the better way for very big codes.
import encodeQR from 'qr';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

const codeId = (text) => bytesToHex(sha256(utf8ToBytes(text))).slice(0, 8);
export const MANY_FRAMES = 20; // beyond this, an animated code takes too long to scan: use the file

const ONE = 1100; // characters that still scan easily as one code on a phone screen
const PART = 1000; // characters per animated frame (low error correction still reads well from a screen)
// Frames are drawn one at a time as the code loops, not all at once: a big sweep code can have hundreds.
const ANIM = new Map();
let animKey = 0;

export function qrParts(text) {
  if (text.length <= ONE) return [text];
  const n = Math.ceil(text.length / PART);
  const id = codeId(text);
  return Array.from({ length: n }, (_, i) => `3KP${i + 1}/${n}/${id}:${text.slice(i * PART, (i + 1) * PART)}`);
}

export function qrBlock(text) {
  const parts = qrParts(text);
  if (parts.length === 1) return `<div class="qrpass">${encodeQR(text, 'svg', { ecc: 'low' })}</div>`;
  const key = String(++animKey);
  ANIM.set(key, parts);
  if (ANIM.size > 8) ANIM.delete(ANIM.keys().next().value);
  return `<div class="qrpass anim" data-n="${parts.length}" data-k="${key}" data-i="0">
    <div class="frame">${encodeQR(parts[0], 'svg', { ecc: 'low' })}</div>
    <p class="muted">Animated code: ${parts.length} parts, shown in turn. Hold the other device's camera on it until it has them all.</p>
    ${parts.length > MANY_FRAMES ? `<p class="bad">This code is big (${parts.length} parts): scanning it could take minutes. Save it as a file instead and move it on a USB stick or SD card.</p>` : ''}
  </div>`;
}

// One timer drives every animated code on the page.
if (typeof document !== 'undefined') setInterval(() => {
  for (const a of document.querySelectorAll('.qrpass.anim')) {
    const parts = ANIM.get(a.dataset.k);
    if (!parts) continue;
    const i = (Number(a.dataset.i) + 1) % parts.length;
    a.dataset.i = String(i);
    a.querySelector('.frame').innerHTML = encodeQR(parts[i], 'svg', { ecc: 'low' });
  }
}, 450);

// Scanner side: collect parts. Returns { done: text } when complete, { got, n } while collecting, or null if not a part.
export function partCollector() {
  let n = 0, id = '';
  const got = new Map();
  return (text) => {
    const m = /^3KP(\d{1,6})\/(\d{1,6})\/([0-9a-f]{8}):([\s\S]*)$/.exec(text);
    if (!m) return null;
    const i = Number(m[1]), total = Number(m[2]);
    if (!total || i < 1 || i > total) return null;
    if (n !== total || id !== m[3]) { n = total; id = m[3]; got.clear(); } // another code: start again
    got.set(i, m[4]);
    if (got.size < n) return { got: got.size, n };
    const whole = [...Array(n).keys()].map((k) => got.get(k + 1)).join('');
    got.clear();
    if (codeId(whole) !== id) return { got: 0, n }; // a misread part: read them all again
    return { done: whole };
  };
}
