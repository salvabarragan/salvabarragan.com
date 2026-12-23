// Fotografías de producto: reducción antes de subir, URLs firmadas en caché y carga perezosa.
import * as api from './data.js';

const MAX = 512;                     // lado mayor tras reducir (la foto se ve en cuadros de 44-96 px)
const cache = new Map();             // path → { url, exp }
const TTL = 3600e3, MARGIN = 300e3;  // las URLs firmadas duran 1 h; se renuevan 5 min antes

// Reduce y comprime en el navegador: ~20-60 KB en lugar de varios MB. Devuelve un Blob webp (o jpeg).
export async function shrink(file) {
  if (!file || !file.type.startsWith('image/')) throw new Error('Elige una imagen.');
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const k = Math.min(1, MAX / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); bmp.close?.();
  const blob = b => new Promise(r => c.toBlob(r, b[0], b[1]));
  let out = await blob(['image/webp', .82]);
  if (!out || out.type !== 'image/webp') out = await blob(['image/jpeg', .85]);   // Safari antiguo
  if (!out || out.size > 500 * 1024) throw new Error('La foto es demasiado grande.');
  return out;
}

async function ensure(paths) {
  const now = Date.now();
  const need = [...new Set(paths)].filter(p => !(cache.get(p)?.exp > now + MARGIN));
  if (!need.length) return;
  const urls = await api.signedUrls(need);
  need.forEach(p => { if (urls[p]) cache.set(p, { url: urls[p], exp: now + TTL }); });
}
export const forget = path => cache.delete(path);
export const clearCache = () => cache.clear();

// Rellena los huecos <… data-img="ruta"> que haya dentro de root. El emoji ya está pintado debajo:
// si la foto falta o falla, simplemente se queda el emoji.
export async function hydrate(root = document) {
  const holes = [...root.querySelectorAll('[data-img]:not([data-img-done])')];
  if (!holes.length) return;
  try { await ensure(holes.map(h => h.dataset.img)); } catch (e) { console.warn(e.message); return; }
  for (const h of holes) {
    const hit = cache.get(h.dataset.img); if (!hit || !h.isConnected) continue;
    h.dataset.imgDone = '1';
    const img = new Image(); img.alt = ''; img.loading = 'lazy'; img.decoding = 'async'; img.src = hit.url;
    img.onload = () => { if (img.parentNode === h) h.classList.add('has-img'); };
    img.onerror = () => { img.remove(); h.classList.remove('has-img'); forget(h.dataset.img); };
    h.appendChild(img);
  }
}
