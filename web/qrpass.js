// Moving a public code between devices by QR, whatever its size.
// Small: one QR code. Large (a sweep code carries whole earlier transactions): an animated QR that loops
// through numbered parts "3KP<i>/<n>:<piece>"; the scanner keeps reading until it has every part.
// A file is always offered as well.
import encodeQR from 'qr';

const ONE = 1100; // characters that still scan easily as one code on a phone screen
const PART = 700; // characters per animated frame

export function qrParts(text) {
  if (text.length <= ONE) return [text];
  const n = Math.ceil(text.length / PART);
  return Array.from({ length: n }, (_, i) => `3KP${i + 1}/${n}:${text.slice(i * PART, (i + 1) * PART)}`);
}

export function qrBlock(text) {
  const parts = qrParts(text);
  if (parts.length === 1) return `<div class="qrpass">${encodeQR(text, 'svg', { ecc: 'low' })}</div>`;
  return `<div class="qrpass anim" data-n="${parts.length}">
    ${parts.map((p, i) => `<div class="frame"${i ? ' hidden' : ''}>${encodeQR(p, 'svg', { ecc: 'low' })}</div>`).join('')}
    <p class="muted">Animated code: ${parts.length} parts, shown in turn. Hold the other device's camera on it until it has them all.</p>
  </div>`;
}

// One timer drives every animated code on the page.
if (typeof document !== 'undefined') setInterval(() => {
  for (const a of document.querySelectorAll('.qrpass.anim')) {
    const f = [...a.querySelectorAll('.frame')];
    const i = f.findIndex((x) => !x.hidden);
    f[i].hidden = true;
    f[(i + 1) % f.length].hidden = false;
  }
}, 450);

// Scanner side: collect parts. Returns { done: text } when complete, { got, n } while collecting, or null if not a part.
export function partCollector() {
  let n = 0;
  const got = new Map();
  return (text) => {
    const m = /^3KP(\d{1,4})\/(\d{1,4}):([\s\S]*)$/.exec(text);
    if (!m) return null;
    const i = Number(m[1]), total = Number(m[2]);
    if (!total || i < 1 || i > total) return null;
    if (n !== total) { n = total; got.clear(); }
    got.set(i, m[3]);
    if (got.size === n) return { done: [...Array(n).keys()].map((k) => got.get(k + 1)).join('') };
    return { got: got.size, n };
  };
}
