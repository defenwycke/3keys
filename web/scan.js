// QR scanning for both pages: live camera, or a photo (phones where a saved page cannot use the camera live).
// Only ever used for public codes: wallet map, setup code, key code, sweep code, signed sweep, an address.
import decodeQR from 'qr/decode.js';
import { partCollector } from './qrpass.js';

const MAX_SIDE = 1600;

export const scanButton = (target) => `<button type="button" class="ghost scanbtn" data-scan="${target}">Scan QR</button>`;

function decodeCanvas(canvas) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  try { return decodeQR({ width: img.width, height: img.height, data: img.data }); } catch { return null; }
}

function drawScaled(source, w, h) {
  const k = Math.min(1, MAX_SIDE / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * k);
  c.height = Math.round(h * k);
  c.getContext('2d', { willReadFrequently: true }).drawImage(source, 0, 0, c.width, c.height);
  return c;
}

// What a scanned code becomes in a field. An address QR may be a "bitcoin:" link or upper case.
function clean(text, target) {
  let t = text.trim();
  if (/^bitcoin:/i.test(t)) t = t.slice(8).split('?')[0];
  if (/^(BC1|TB1|BCRT1)[0-9A-Z]+$/.test(t)) t = t.toLowerCase();
  if (target === 'hex' && /^[0-9A-F]+$/.test(t)) t = t.toLowerCase();
  return t;
}

let open = null;

function close() {
  if (!open) return;
  open.stop = true;
  if (open.stream) open.stream.getTracks().forEach((tr) => tr.stop());
  open.box.remove();
  open = null;
}

function deliver(target, text) {
  const el = document.getElementById(target);
  close();
  if (!el) return;
  el.value = clean(text, target);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function openScanner(target) {
  close();
  const box = document.createElement('div');
  box.className = 'scanner';
  box.innerHTML = `<div class="scanbox">
    <video playsinline muted></video>
    <p class="scanmsg">Point the camera at the QR code. If your browser asks, allow the camera: it is only used to read the code, and it stops as soon as the code is read.</p>
    <div class="row"><button type="button" class="ghost" data-scanclose>Cancel</button>
    <label class="ghost photo">Take a photo instead<input type="file" accept="image/*" capture="environment" hidden></label></div>
  </div>`;
  document.body.appendChild(box);
  const s = { box, stop: false, stream: null, parts: partCollector() };
  open = s;
  const msg = box.querySelector('.scanmsg');
  box.querySelector('[data-scanclose]').onclick = close;
  box.querySelector('input[type=file]').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const bmp = await createImageBitmap(f);
      const r = decodeCanvas(drawScaled(bmp, bmp.width, bmp.height));
      if (r && /^3KP\d/.test(r)) { msg.textContent = 'That is one part of an animated code. Use the live camera, or open the code as a file.'; return; }
      if (r) return deliver(target, r);
      msg.textContent = 'No QR code found in that photo. Hold the phone closer and steady, then try again.';
    } catch { msg.textContent = 'Could not read that photo.'; }
  };
  const video = box.querySelector('video');
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    msg.textContent = 'The live camera is not available here. Take a photo instead.';
    return;
  }
  navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false }).then(async (stream) => {
    if (s.stop) { stream.getTracks().forEach((tr) => tr.stop()); return; }
    s.stream = stream;
    video.srcObject = stream;
    await video.play();
    const tick = () => {
      if (s.stop) return;
      if (video.videoWidth) {
        const r = decodeCanvas(drawScaled(video, video.videoWidth, video.videoHeight));
        const part = r && s.parts(r);
        if (part && part.done) return deliver(target, part.done);
        if (part) msg.textContent = `Animated code: ${part.got} of ${part.n} parts read. Keep the camera on it.`;
        else if (r) return deliver(target, r);
      }
      setTimeout(tick, 150);
    };
    tick();
  }).catch(() => { msg.textContent = 'The camera could not start. Take a photo instead.'; });
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-scan]');
  if (b) { e.preventDefault(); openScanner(b.dataset.scan); }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
