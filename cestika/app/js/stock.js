// Motor de existencias de Cestiva. Sin DOM ni Supabase: se puede probar con Node.
//
// Estrategia (actualización optimista consistente):
//  · Cada pulsación de +/− cambia la cantidad AL INSTANTE en memoria y avisa a la interfaz (onChange).
//  · Por cada (producto, ubicación) solo hay UNA petición en vuelo. Las pulsaciones que llegan mientras
//    tanto se suman en un delta pendiente y se envían juntas después. Así las respuestas nunca llegan
//    desordenadas y el servidor aplica la suma de forma atómica (quantity + delta, mínimo 0).
//  · La respuesta del servidor es la verdad: reemplaza al valor local (y trae el total, el estado y la lista).
//  · Si falla, se vuelve al último valor confirmado y se avisa (onError) para releer ese producto.
//  · Los eventos Realtime ajenos se aplican solo si no hay nada pendiente en esa clave y no son más
//    antiguos (updated_at) que lo ya aplicado; los ecos propios son idempotentes.

export const statusOf = (total, min) =>
  !(min > 0) ? 'ok' : total <= 0 ? 'out' : total < min ? 'low' : 'ok';   // misma regla que stock_status() en SQL

export const qtyAt = (p, locId) => (p.locations.find(l => l.location_id === locId)?.quantity) ?? 0;

// Devuelve el producto con una ubicación cambiada y todo lo derivado recalculado (total, estado, lista automática).
export function withQty(p, locId, qty) {
  const q = Math.max(0, qty | 0);
  const exists = p.locations.some(l => l.location_id === locId);
  const locations = exists
    ? p.locations.map(l => l.location_id === locId ? { ...l, quantity: q } : l)
    : [...p.locations, { location_id: locId, quantity: q }];
  const stock = locations.reduce((n, l) => n + l.quantity, 0);
  const out = { ...p, locations, stock, stock_status: statusOf(stock, p.min_qty) };
  if (p.list_auto !== false) {          // la entrada manual de la lista no se toca nunca
    const need = Math.max(p.min_qty - stock, 0);
    out.list_quantity = need > 0 ? need : null;
    out.list_auto = need > 0 ? true : null;
  }
  return out;
}

const key = (pid, lid) => `${pid}|${lid}`;
const ts = s => (s ? Date.parse(s) || 0 : 0);

export class StockSync {
  // send(productId, locationId, delta) → Promise<estado del producto devuelto por la RPC>
  constructor({ send, getQty, onChange, onState, onError }) {
    Object.assign(this, { send, getQty, onChange, onState, onError });
    this.k = new Map();
  }
  _s(pid, lid) {
    const kk = key(pid, lid);
    if (!this.k.has(kk)) this.k.set(kk, { pid, lid, pending: 0, sending: false, base: null, lastTs: 0 });
    return this.k.get(kk);
  }
  busy(pid, lid) { const s = this.k.get(key(pid, lid)); return !!s && (s.sending || s.pending !== 0); }
  busyProduct(pid) { for (const s of this.k.values()) if (s.pid === pid && (s.sending || s.pending)) return true; return false; }

  // Pulsación de +/−. Devuelve false si se ignora (no se baja de 0).
  bump(pid, lid, delta) {
    const s = this._s(pid, lid);
    const shown = this.getQty(pid, lid);
    if (shown + delta < 0) return false;
    if (s.base === null) s.base = shown - s.pending;          // último valor confirmado conocido
    s.pending += delta;
    this.onChange(pid, lid, shown + delta);
    if (!s.sending) this._pump(s);
    return true;
  }
  async _pump(s) {
    while (s.pending !== 0) {
      const d = s.pending; s.pending = 0; s.sending = true;
      try {
        const st = await this.send(s.pid, s.lid, d);
        if (this.k.get(key(s.pid, s.lid)) !== s) return;
        const loc = st.locations?.find(l => l.location_id === s.lid);
        const server = loc ? loc.quantity : 0;
        s.base = server; s.lastTs = Math.max(s.lastTs, ts(loc?.updated_at));
        // Si hubo más pulsaciones mientras esperábamos, se muestra el valor del servidor + lo pendiente.
        this.onState(st, s.lid, Math.max(0, server + s.pending));
      } catch (e) {
        if (this.k.get(key(s.pid, s.lid)) !== s) return;
        const back = s.base ?? 0;
        s.pending = 0; s.sending = false; s.base = null;
        this.onChange(s.pid, s.lid, back);
        this.onError(e, s.pid, s.lid);
        return;
      }
    }
    s.sending = false; s.base = null;
  }
  // Evento Realtime de pantry_items (INSERT/UPDATE: qty y updated_at; DELETE: qty = 0).
  remote(pid, lid, qty, updatedAt) {
    const s = this._s(pid, lid);
    if (s.sending || s.pending !== 0) return false;           // la respuesta de la RPC reconciliará
    const t = ts(updatedAt);
    if (t && t < s.lastTs) return false;                      // evento antiguo / eco desordenado
    if (t) s.lastTs = t;
    if (this.getQty(pid, lid) === qty) return false;          // eco idempotente: nada que pintar
    this.onChange(pid, lid, qty); return true;
  }
}
