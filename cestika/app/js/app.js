// Interfaz de Cestika. No accede a Supabase directamente: usa data.js.
import { configured } from './supabase.js';
import * as api from './data.js';
import { StockSync, withQty, qtyAt } from './stock.js';
import { hydrate, shrink, clearCache } from './images.js';
import { mark } from './logo.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const release = {
  version: 'Alpha 0.1',
  changes: [
    ['Fotos y emojis', 'Toca la imagen del producto para elegir una foto o cualquier emoji de tu teclado.'],
    ['Tu perfil', 'Toca tu avatar para encontrar los ajustes y volver a ver el tutorial.'],
    ['Compra más rápida', 'Ajusta las cantidades sin perder tu sitio en la lista.']
  ]
};
const AVS = ['🦊','🐼','🦁','🐸','🐵','🦄','🐙','🐯','🐨','🐧'];
const COLS = ['#f7c59f','#b8e0d2','#cdb4db','#ffd6a5','#a0c4ff','#fdffb6','#ffc6ff','#caffbf'];
const profileColor = value => typeof value === 'string' && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value) ? value : '#eeeeee';
let sessionEpoch = 0;
const STORES = ['Mercadona', 'Carrefour', 'Dia', 'Lidl', 'Alcampo'];
const GUESS = [['leche','🥛'],['huevo','🥚'],['pan','🍞'],['arroz','🍚'],['pasta','🍝'],['macarr','🍝'],['espagu','🍝'],['tomate','🍅'],['pollo','🍗'],['carne','🥩'],['pescado','🐟'],['atún','🐟'],['manzana','🍎'],['plátano','🍌'],['naranja','🍊'],['limon','🍋'],['limón','🍋'],['queso','🧀'],['yogur','🥣'],['aceite','🫒'],['agua','💧'],['café','☕'],['cerveza','🍺'],['vino','🍷'],['patata','🥔'],['cebolla','🧅'],['zanahoria','🥕'],['lechuga','🥬'],['papel','🧻'],['jabón','🧼'],['detergente','🧴'],['champú','🧴'],['galleta','🍪'],['chocolate','🍫'],['azúcar','🧂'],['sal','🧂'],['jamón','🥓'],['helado','🍨'],['zumo','🧃'],['fruta','🍇'],['verdura','🥦'],['cereal','🥣']];
const VERBS = {
  family_created: 'creó la familia', member_joined: 'se unió a la familia',
  product_created: 'añadió', product_updated: 'editó', product_deleted: 'eliminó',
  stock_changed: 'actualizó el stock de', added_to_list: 'añadió a la lista',
  removed_from_list: 'quitó de la lista', bought: 'compró', invite_regenerated: 'generó un código nuevo',
  stock_moved: 'movió', location_created: 'creó la ubicación', location_updated: 'editó la ubicación', location_deleted: 'eliminó la ubicación'
};

const S = {
  uid: null, user: null, profile: null, familyId: null, role: null, family: null,
  members: [], products: [], locations: [], supermarkets: [], history: [], activity: [],
  tab: 'list', loc: 'all', buyQ: {}, loaded: false, dirty: new Set()
};
let unsubRealtime = null, refreshTimer = null, lockOverlay = false, firstLoad = true;

// ---------- utilidades ----------
function hue(s) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }
function guess(n) { n = n.toLowerCase(); for (const [k, e] of GUESS) if (n.includes(k)) return e; return '🛒'; }
const isEmpty = p => p.stock === 0;
const listItems = () => S.products.filter(p => p.list_quantity != null);
const fmtDate = s => new Date(s).toLocaleString('es-ES', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
function toast(msg) {
  const e = $('#toast'); e.textContent = msg; e.classList.add('on');
  clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.remove('on'), 2400);
}
function setNote(html) { $('#note').innerHTML = html; }
function setLoading() { $('#main').innerHTML = `<div class="loading" role="status">${mark('symbol')}Cargando…</div>`; }
// El logo conserva la reacción al comprar; la marca ya no es interactiva.
function logoPop() {
  const el = document.querySelector('#brand .cv'); if (!el) return;
  el.classList.remove('pop'); void el.getBoundingClientRect(); el.classList.add('pop');
  clearTimeout(logoPop.t); logoPop.t = setTimeout(() => el.classList.remove('pop'), 700);
}
function showError(e) { console.error(e); setNote(`<div class="note">⚠️ ${esc(e.message || 'Error inesperado')}</div>`); }
function actText(a) {
  const who = a.profiles?.display_name || 'Alguien';
  const pl = a.payload || {};
  const qty = a.action === 'bought' ? ` × ${pl.qty ?? 1}` : a.action === 'stock_moved' ? ` × ${pl.qty} (${pl.from} → ${pl.to})`
    : a.action === 'stock_changed' && pl.location ? ` (${pl.location})` : '';
  return `${who} ${VERBS[a.action] || a.action} ${a.entity_name || ''}${qty}`.trim();
}

// ---------- ventanas emergentes ----------
let previewURL;
function clearPreview() {
  if (previewURL) URL.revokeObjectURL(previewURL);
  previewURL = null;
}
function open(html, { lock = false } = {}) {
  clearPreview();
  $('#sheet').innerHTML = html; $('#sheet').onclick = null; lockOverlay = lock; $('#ov').classList.add('on');
  document.querySelectorAll('.app, nav, #fab').forEach(el => el.inert = true);
  $('#sheet').querySelectorAll('label').forEach(label => {
    const field = label.nextElementSibling;
    if (field?.matches('input,select,textarea') && field.id) label.htmlFor = field.id;
  });
  $('#sheet').focus(); $('#sheet').scrollTop = 0;
}
function close(force = false) {
  if (lockOverlay && !force) return;
  clearPreview();
  document.querySelectorAll('.app, nav, #fab').forEach(el => el.inert = false);
  lockOverlay = false; $('#ov').classList.remove('on');
}

// ---------- carga y sincronización ----------
// Qué se recarga ante cada cambio (en vez de volver a leerlo todo con refresh()):
//   products → 1 consulta · locations → 1 · supermarkets → 1 · members/family → 2 · history/activity → 1 (solo en la pestaña Familia)
const sync = new StockSync({
  send: api.adjustStock,
  getQty: (pid, lid) => { const p = prod(pid); return p ? qtyAt(p, lid) : 0; },
  onChange: (pid, lid, q) => { setQty(pid, lid, q); patch(pid, lid); },
  onState: (st, lid, q) => { applyState(st, lid, q); },
  onError: (e, pid) => { toast(e.message || 'No se pudo guardar el cambio'); scheduleReload('products'); }
});
const prod = id => S.products.find(p => p.id === id);
function setQty(pid, lid, q) {
  const i = S.products.findIndex(p => p.id === pid); if (i < 0) return;
  S.products[i] = withQty(S.products[i], lid, q);
}
// Mezcla el estado que devuelve el servidor (total, lista, ubicaciones) con lo pendiente en pantalla.
function applyState(st, lid, shownQty) {
  const i = S.products.findIndex(p => p.id === st.product_id); if (i < 0) return;
  let p = { ...S.products[i], locations: st.locations, stock: st.stock, stock_status: st.stock_status,
            list_quantity: st.list_quantity, list_auto: st.list_auto };
  if (lid && qtyAt(p, lid) !== shownQty) p = withQty(p, lid, shownQty);   // quedan pulsaciones por enviar
  S.products[i] = p; patch(p.id, lid);
}
async function run(fn, msg, kinds = ['products']) {
  try { const r = await fn(); if (msg) toast(msg); scheduleReload(...kinds); return r === undefined ? true : r; }
  catch (e) { console.error(e); toast(e.message || 'Error'); return false; }
}
// Recarga completa: solo al entrar y para recuperarse de errores.
async function refresh() {
  if (!S.familyId) return;
  const epoch = sessionEpoch;
  try {
    const d = await api.loadFamily(S.familyId);
    if (epoch !== sessionEpoch) return;
    Object.assign(S, { family: d.family, members: d.members, products: d.products, locations: d.locations,
      supermarkets: d.supermarkets, history: d.history, activity: d.activity, loaded: true });
    S.dirty.clear(); firstLoad = false; setNote(''); render();
  } catch (e) {
    if (epoch !== sessionEpoch) return;
    if (firstLoad) $('#main').innerHTML = '';
    showError(e);
  }
}
// Recargas parciales agrupadas (200 ms) para que varios eventos seguidos cuesten una sola lectura.
function scheduleReload(...kinds) { kinds.forEach(k => S.dirty.add(k)); clearTimeout(refreshTimer); refreshTimer = setTimeout(flush, 200); }
async function flush() {
  if (!S.familyId) return;
  const epoch = sessionEpoch;
  const lazy = new Set(['history', 'activity']);
  const kinds = [...S.dirty].filter(k => S.tab === 'fam' || !lazy.has(k));
  kinds.forEach(k => S.dirty.delete(k));
  if (!kinds.length) return;
  try {
    const out = await Promise.all(kinds.map(k => api.load(k, S.familyId)));
    if (epoch !== sessionEpoch) return;
    kinds.forEach((k, i) => {
      if (k === 'products') {   // lo que está en vuelo en pantalla no se pisa
        S.products = out[i].map(n => (sync.busyProduct(n.id) && prod(n.id)) || n);
      } else S[k] = out[i];
    });
    render();
  } catch (e) { if (epoch !== sessionEpoch) return; kinds.forEach(k => S.dirty.add(k)); console.warn('Recarga parcial fallida:', e.message); }
}
let subscribed = false;
function onRealtime(table, payload) {
  if (table === '_subscribed') {   // al reconectar se pudo perder algo: resincronizar una vez
    if (subscribed) scheduleReload('products', 'locations', 'supermarkets', 'members', 'family', 'history', 'activity');
    subscribed = true; return;
  }
  const n = payload.new || {}, o = payload.old || {};
  if (table === 'pantry_items') {
    const pid = n.product_id || o.product_id, lid = n.location_id || o.location_id, p = prod(pid);
    if (!p) return scheduleReload('products');
    if (payload.eventType === 'DELETE') {
      if (sync.busy(pid, lid)) return;
      const i = S.products.findIndex(x => x.id === pid), w = withQty(p, lid, 0);
      S.products[i] = { ...w, locations: w.locations.filter(l => l.location_id !== lid) };
      return S.tab === 'pantry' ? render() : (summary(), S.tab === 'list' && render());
    }
    return void sync.remote(pid, lid, n.quantity, n.updated_at);
  }
  if (table === 'shopping_list_items') {
    const pid = n.product_id || o.product_id, i = S.products.findIndex(x => x.id === pid);
    if (i < 0 || sync.busyProduct(pid)) return;
    const gone = payload.eventType === 'DELETE';
    S.products[i] = { ...S.products[i], list_quantity: gone ? null : n.quantity, list_auto: gone ? null : n.is_auto };
    summary(); return patch(pid) || (S.tab === 'list' && render());
  }
  if (table === 'products') return scheduleReload('products', 'supermarkets');
  if (table === 'storage_locations') return scheduleReload('locations', 'products');
  if (table === 'supermarkets') return scheduleReload('supermarkets');
  if (table === 'purchase_history') return scheduleReload('history');
  if (table === 'activity_log') return scheduleReload('activity');
  scheduleReload('members', 'family');   // profiles, families, family_members
}

async function handleSession(session) {
  const user = session?.user;
  if (!user) { teardown(); showAuth(window.location.search === '?registro' ? 'register' : 'login'); return; }
  if (S.uid === user.id) { S.user = user; return; } // refresco de token o reautenticación
  if (S.uid) teardown();
  const epoch = sessionEpoch;
  S.uid = user.id; S.user = user;
  try { await loadUserContext(); }
  catch (e) { if (epoch === sessionEpoch) { teardown(); showError(e); } }
}
async function loadUserContext() {
  close(true);
  const epoch = sessionEpoch, uid = S.uid;
  const profile = await api.getProfile(uid);
  if (epoch !== sessionEpoch) return;
  const m = await api.getMembership(uid);
  if (epoch !== sessionEpoch) return;
  S.profile = profile;
  if (!m) return showOnboarding();
  S.familyId = m.family_id; S.role = m.role;
  paintHeader();
  unsubRealtime?.(); subscribed = false;
  unsubRealtime = api.subscribeFamily(S.familyId, (...args) => { if (epoch === sessionEpoch) onRealtime(...args); });
  await refresh();
  if (epoch !== sessionEpoch) return;
  if (S.loaded && !$('#ov').classList.contains('on')) {
    if (preference('release-' + S.uid) !== release.version) showRelease(true);
    else if (!preference('guide-' + S.uid)) guide();
  }

}
function teardown() {
  sessionEpoch++;
  clearTimeout(refreshTimer);
  firstLoad = true;
  $('#sheet').replaceChildren();
  $('#me').textContent = '';
  $('#me').removeAttribute('aria-label');
  $('#me').style.backgroundColor = '';
  $('#toast').textContent = '';
  setNote('');
  unsubRealtime?.(); unsubRealtime = null; sync.k.clear(); clearCache();
  Object.assign(S, {
    uid: null, user: null, profile: null, familyId: null, role: null, family: null,
    members: [], products: [], locations: [], supermarkets: [], history: [], activity: [], loaded: false, buyQ: {}, loc: 'all'
  });
  S.dirty.clear(); $('#main').innerHTML = '';
  summary();
}

// ---------- pantallas de acceso ----------
function showAuth(mode = 'login', msg = '') {
  const reg = mode === 'register';
  open(`<form id="access"><div class="hero">${mark()}</div>
    <h2>${reg ? 'Crear cuenta en Cestika' : 'Entrar en Cestika'}</h2>
    <p class="sub">${reg ? 'Te enviaremos un enlace para confirmar tu correo.' : 'Tu hogar, en orden.'}</p>
    ${msg ? `<div class="note">${esc(msg)}</div>` : ''}
    ${reg ? '<label>Tu nombre</label><input id="an" maxlength="40" placeholder="Ej. Mamá" style="margin-bottom:10px">' : ''}
    <label>Email</label><input id="ae" type="email" autocomplete="email" style="margin-bottom:10px">
    <label>Contraseña${reg ? ' (mínimo 12 caracteres)' : ''}</label><input id="ap" type="password" autocomplete="${reg ? 'new-password' : 'current-password'}" style="margin-bottom:8px">
    <p class="sub">Al continuar aceptas las <a href="legal.html" target="_blank" rel="noopener">condiciones de uso</a>. Consulta la <a href="legal.html#privacidad" target="_blank" rel="noopener">política de privacidad</a>.</p><button class="btn" id="ago">${reg ? 'Crear cuenta' : 'Entrar'}</button>
    <button class="btn sec" id="aswitch" type="button">${reg ? 'Ya tengo cuenta' : 'No tengo cuenta'}</button></form>`, { lock: true });
  $('#aswitch').onclick = () => showAuth(reg ? 'login' : 'register');
  const setAuthBusy = busy => {
    for (const id of ['#ago', '#aswitch']) {
      const button = $(id);
      if (button) button.disabled = busy;
    }
  };
  $('#access').onsubmit = async event => {
    event.preventDefault();
    if ($('#ago').disabled) return;
    const email = $('#ae').value.trim(), pass = $('#ap').value;
    if (!email || !pass) return showAuth(mode, 'Escribe tu email y contraseña.');
    if (reg && pass.length < 12) return showAuth(mode, 'La contraseña debe tener al menos 12 caracteres.');
    setAuthBusy(true);
    try {
      if (reg) {
        const name = $('#an').value.trim();
        if (!name) return showAuth(mode, 'Escribe tu nombre.');
        const { needsConfirmation } = await api.auth.signUp(email, pass, name);
        if (needsConfirmation) return showAuth('login', 'Te hemos enviado un email para confirmar la cuenta. Confírmala y después entra.');
      } else {
        await api.auth.signIn(email, pass);
      }
      // Al cambiar la sesión, handleSession cierra esta ventana y continúa.
    } catch (e) { showAuth(mode, e.message); }
  };
}

function showOnboarding(msg = '') {
  const name = S.profile?.display_name ? `, ${esc(S.profile.display_name)}` : '';
  open(`<div class="hero">${mark('symbol')}</div>
    <h2>¡Hola${name}! 👋</h2>
    <p class="sub">Crea tu familia o únete con el código que te haya dado quien la creó.</p>
    ${msg ? `<div class="note">${esc(msg)}</div>` : ''}
    <label>Crear una familia nueva</label>
    <input id="fn" maxlength="60" placeholder="Ej. Familia García" style="margin-bottom:8px">
    <button class="btn" id="fc">Crear familia</button>
    <div style="text-align:center;color:var(--mut);margin:14px 0;font-size:13px">— o —</div>
    <label>Unirme con código</label>
    <input id="fj" maxlength="32" placeholder="Código de invitación" style="text-transform:uppercase;margin-bottom:8px">
    <button class="btn sec" id="fjn">Unirme</button>
    ${canChangePassword() ? '<button class="btn sec" id="change-password">Cambiar contraseña</button>' : ''}
    <button class="btn del" id="lo" style="margin-top:14px">Cerrar sesión</button>`, { lock: true });
  $('#fc').onclick = async () => {
    const n = $('#fn').value.trim();
    if (!n) return showOnboarding('Escribe el nombre de la familia.');
    try { await api.createFamily(n); await loadUserContext(); }
    catch (e) { showOnboarding(e.message); }
  };
  $('#fjn').onclick = async () => {
    const c = $('#fj').value.trim();
    if (!c) return showOnboarding('Escribe el código de invitación.');
    try { await api.joinFamily(c); await loadUserContext(); }
    catch (e) { showOnboarding(e.message); }
  };
  if ($('#change-password')) $('#change-password').onclick = () => passwordSheet(() => showOnboarding());
  $('#lo').onclick = () => api.auth.signOut();
}

// ---------- render ----------
function paintHeader() {
  const b = $('#me'), pr = S.profile;
  if (pr) { b.textContent = pr.avatar_emoji; b.style.backgroundColor = profileColor(pr.color); b.setAttribute('aria-label', 'Perfil y ajustes de ' + pr.display_name); }
}
function summary() {
  const all = S.products, toBuy = listItems().length;
  $('#s1').textContent = toBuy;
  $('#s2').textContent = all.filter(p => p.stock > 0).length;
  $('#s3').textContent = all.filter(isEmpty).length;
  $('#pb').style.width = all.length ? Math.round(100 * (all.length - toBuy) / all.length) + '%' : '0';
  $('#sw').style.display = S.tab === 'pantry' ? 'block' : 'none';
}
function render() {
  if (!S.loaded) return;
  summary();
  $('#fab').hidden = S.tab === 'fam';
  $('#main').innerHTML = S.tab === 'list' ? listHTML() : S.tab === 'pantry' ? pantryHTML() : familyHTML();
  hydrate($('#main'));
}
const thumb = (p, extra = '') =>
  `<div class="emo" ${p.image_path ? `data-img="${esc(p.image_path)}"` : ''} ${extra}>${esc(p.emoji)}</div>`;
// «Despensa 2 · Cochera 3»: dónde está el stock de un producto.
function whereText(p, skip) {
  return p.locations.filter(
    l => l.quantity > 0 && l.location_id !== skip
  )
    .map(l => `${esc(locName(l.location_id))} ${l.quantity}`)
    .join(' · ');
}
function listHTML() {
  const items = listItems();
  if (!items.length) return `<div class="empty"><span class="big">🎉</span><b>¡Todo comprado!</b><br>La despensa está completa. Pulsa + para añadir algo.</div>`;
  const groups = {};
  items.forEach(p => (groups[p.supermarket || 'Sin súper'] ??= []).push(p));
  return Object.keys(groups).sort().map(s =>
    `<div class="store"><i style="background:hsl(${hue(s)} 60% 50%)"></i>${esc(s)}<em>${groups[s].length} producto${groups[s].length > 1 ? 's' : ''}</em></div>` +
    groups[s].sort((a, b) => a.name.localeCompare(b.name)).map((p, i) => {
      const q = S.buyQ[p.id] ?? p.list_quantity, w = whereText(p);
      return `<div class="item" style="animation-delay:${i * .04}s" data-id="${p.id}">
        ${thumb(p)}
        <div class="info"><b>${esc(p.name)}</b><span>Tienes ${p.stock} · objetivo ${p.min_qty} ${esc(p.unit)}${p.list_auto ? '' : ' · añadido a mano'}</span>${w ? `<small class="where">${w}</small>` : ''}</div>
        <div class="step"><button data-a="bm" aria-label="Menos">−</button><span aria-live="polite">${q}</span><button data-a="bp" aria-label="Más">+</button></div>
        ${p.list_auto ? '' : '<button class="x" data-a="rm" aria-label="Quitar de la lista">✕</button>'}
        <button class="chk" data-a="buy" aria-label="Comprado">✓</button></div>`;
    }).join('')).join('');
}
// ----- despensa por ubicaciones -----
const pct = p => p.min_qty ? Math.min(100, Math.round(100 * p.stock / p.min_qty)) : 100;
function metaHTML(p, lid) {
  const w = whereText(p, lid);
  return `Total ${p.stock} · mín. ${p.min_qty} ${esc(p.unit)} ` +
    (p.stock === 0 ? '<span class="pill low">Agotado</span> ' : '') +
    (p.list_quantity != null ? '<span class="pill">En lista</span>' : '') +
    (w ? `<small class="where">También en: ${w}</small>` : '');
}
function locCount(l) { return S.products.filter(p => p.locations.some(x => x.location_id === l.id)).length; }
function pantryRow(p, l, i) {
  return `<div class="item" style="animation-delay:${Math.min(i, 12) * .03}s" data-id="${p.id}" data-loc="${l.id}">
    ${thumb(p, 'data-a="edit" style="cursor:pointer"')}
    <div class="info" tabindex="0" role="button" data-a="edit" style="cursor:pointer"><b>${esc(p.name)}</b><span class="meta">${metaHTML(p, l.id)}</span>
      <div class="pbar"><i class="${isEmpty(p) ? 'low' : ''}" style="width:${pct(p)}%"></i></div></div>
    <div class="step"><button data-a="sm" aria-label="Quitar uno">−</button><span class="q">${qtyAt(p, l.id)}</span><button data-a="sp" aria-label="Añadir uno">+</button></div></div>`;
}
function pantryHTML() {
  const f = ($('#q').value || '').toLowerCase().trim();
  const first = S.locations[0];
  const chips = `<div class="chips" id="chips"><button data-loc="all" class="${S.loc === 'all' ? 'on' : ''}">Todo</button>` +
    S.locations.map(l => `<button data-loc="${l.id}" class="${S.loc === l.id ? 'on' : ''}">${esc(l.name)} <small>${locCount(l)}</small></button>`).join('') +
    `<button data-a="locs" class="cfg" aria-label="Gestionar ubicaciones">Ajustes</button></div>`;
  if (!S.products.length) return chips + `<div class="empty"><span class="big">🥫</span>La despensa está vacía.<br>Añade productos con +</div>`;
  const shown = S.loc === 'all' ? S.locations : S.locations.filter(l => l.id === S.loc);
  let n = 0;
  const sections = shown.map(l => {
    const rows = S.products
      .filter(p => p.name.toLowerCase().includes(f) &&
        (p.locations.some(x => x.location_id === l.id) || (!p.locations.length && l === first)))
      .sort((a, b) => a.name.localeCompare(b.name));
    if (!rows.length && S.loc === 'all') return '';
    n += rows.length;
    return `<div class="store"><i style="background:hsl(${hue(l.name)} 45% 45%)"></i>${esc(l.name)}<em>${rows.length} producto${rows.length === 1 ? '' : 's'}</em></div>` +
      (l.description && S.loc !== 'all' ? `<div class="desc">${esc(l.description)}</div>` : '') +
      (rows.length ? rows.map((p, i) => pantryRow(p, l, i)).join('')
        : `<div class="empty small"><span class="big">📭</span>Aquí no hay nada todavía.</div>`) +
      (S.loc !== 'all' ? `<button class="btn sec" data-a="bring">＋ Traer un producto que ya tengo</button>` : '');
  }).join('');
  return chips + (n || S.loc !== 'all' ? sections : `<div class="empty"><span class="big">🔍</span>Nada coincide con «${esc(f)}».</div>`);
}
// Actualiza SOLO las filas afectadas (sin reconstruir la lista). Devuelve true si pintó algo.
function patch(pid, lid) {
  summary();
  const p = prod(pid); if (!p) return false;
  if (S.tab === 'list') return false;
  if (S.tab !== 'pantry') return true;
  const rows = [...document.querySelectorAll(`#main .item[data-id="${pid}"]`)];
  const visible = p.locations.filter(l => S.loc === 'all' || S.loc === l.location_id);
  if (visible.some(l => !rows.some(r => r.dataset.loc === l.location_id))) { render(); return true; }   // fila nueva
  rows.forEach(r => {
    const q = r.querySelector('.q'), v = String(qtyAt(p, r.dataset.loc));
    if (q.textContent !== v) { q.textContent = v; q.classList.remove('bump'); void q.offsetWidth; q.classList.add('bump'); }
    r.querySelector('.meta').innerHTML = metaHTML(p, r.dataset.loc);
    const b = r.querySelector('.pbar i'); b.style.width = pct(p) + '%'; b.classList.toggle('low', isEmpty(p));
  });
  return true;
}
function familyHTML() {
  const f = S.family || {};
  const count = uid => S.history.filter(h => h.bought_by === uid).length;
  const members = S.members.map(m => ({
    id: m.user_id, role: m.role, name: m.profiles?.display_name || 'Miembro',
    emoji: m.profiles?.avatar_emoji || '🙂', color: profileColor(m.profiles?.color)
  }));
  return `
  <div class="note"><b>${esc(f.name || 'Mi familia')}</b><br>Código de invitación: <b style="letter-spacing:2px">${esc(f.invite_code || '—')}</b>
    <div class="row2"><button class="mini" id="copyc">Copiar</button>${S.role === 'owner' ? '<button class="mini" id="regc">Nuevo código</button>' : ''}</div>
    <span style="font-size:12px;color:var(--mut)">Compártelo con quien quieras añadir. Solo el creador puede generar un código nuevo.</span></div>
  <div class="store">Miembros</div>
  ${members.map(m => `<div class="chip"><div class="av" style="background:${m.color}">${esc(m.emoji)}</div>
    <div><b>${esc(m.name)}</b>${m.role === 'owner' ? ' <span class="pill">creador</span>' : ''}<br><span style="color:var(--mut);font-size:13px">${count(m.id)} compras registradas</span></div></div>`).join('')}
  <div class="store">Supermercados</div>
  ${S.supermarkets.length ? S.supermarkets.map(s => {
    const n = S.products.filter(p => p.supermarket_id === s.id).length;
    return `<div class="chip"><b style="flex:1">${esc(s.name)}</b><span style="color:var(--mut);font-size:13px">${n} productos</span></div>`;
  }).join('') : '<div class="empty">Aún no hay supermercados</div>'}
  <div class="store">Historial de compras</div>
  ${S.history.length ? S.history.map(h => `<div class="chip"><span style="font-size:20px">${esc(h.emoji)}</span>
    <div style="flex:1;min-width:0"><b>${esc(h.product_name)}</b> × ${h.quantity}<br><span style="color:var(--mut);font-size:12px">${esc(h.supermarket_name || '')} · ${fmtDate(h.bought_at)}</span></div></div>`).join('')
    : '<div class="empty">Todavía no hay compras</div>'}
  <div class="store">Actividad</div>
  ${S.activity.length ? S.activity.map(a => `<div class="chip"><div style="flex:1"><span>${esc(actText(a))}</span><br><span style="color:var(--mut);font-size:12px">${fmtDate(a.created_at)}</span></div></div>`).join('')
    : '<div class="empty">Sin actividad</div>'}
  <button class="btn sec" id="editme" style="margin-top:16px">Mi perfil</button>
`;
}

// ---------- hojas: producto, ubicaciones y perfil ----------
const locName = id => S.locations.find(l => l.id === id)?.name || 'Ubicación';
const locOptions = sel => S.locations.map(l => `<option value="${l.id}" ${l.id === sel ? 'selected' : ''}>${esc(l.name)}</option>`).join('');
// Aplica el estado que devuelve una RPC de existencias (mover, fijar cantidad…).
function applyFullState(st) {
  const i = S.products.findIndex(p => p.id === st.product_id); if (i < 0) return scheduleReload('products');
  S.products[i] = { ...S.products[i], locations: st.locations, stock: st.stock, stock_status: st.stock_status,
    list_quantity: st.list_quantity, list_auto: st.list_auto };
  render();
}
function productSheet(id, presetLoc) {
  const dflt = S.locations.find(l => l.id === (presetLoc && presetLoc !== 'all' ? presetLoc : null)) || S.locations[0];
  const p = id ? prod(id)
    : { name: '', emoji: '🛒', supermarket: STORES[0], unit: 'ud', stock: 0, min_qty: 1, list_quantity: null, locations: [], default_location_id: dflt?.id };
  if (!p) return;
  if (!S.locations.length) return toast('Aún no se han cargado las ubicaciones');
  let emo = p.emoji, touched = !!id, photo = null;            // photo: null | {blob,url} | 'remove'
  const hadPhoto = !!p.image_path;
  const supers = [...new Set([...STORES, ...S.supermarkets.map(s => s.name)])];
  const stockBlock = id
    ? `<label>Existencias por ubicación</label><div class="locq">${S.locations.map(l => `
        <div class="lq"><span>${esc(l.name)}</span>
          <input type="number" min="0" inputmode="numeric" data-lq="${l.id}" value="${qtyAt(p, l.id)}" aria-label="Cantidad en ${esc(l.name)}">
          ${qtyAt(p, l.id) > 0 && S.locations.length > 1 ? `<button class="mini" data-mv="${l.id}" aria-label="Mover desde ${esc(l.name)}">⇄</button>` : '<i></i>'}</div>`).join('')}</div>`
    : `<div class="row"><div><label>Guardar en</label><select id="ploc">${locOptions(p.default_location_id)}</select></div>
        <div><label>Cantidad que hay</label><input id="pk" type="number" min="0" value="0" inputmode="numeric"></div></div>`;
  open(`<h2>${id ? 'Editar producto' : 'Nuevo producto'}</h2>
    <label>Nombre</label><input id="pn" value="${esc(p.name)}" placeholder="Ej. Leche entera" autocomplete="off" style="margin-bottom:10px">
    <button class="photo media-trigger" id="media" aria-expanded="false" aria-controls="choices">
      <span class="pv emo" id="pv" ${hadPhoto ? `data-img="${esc(p.image_path)}"` : ''}>${esc(emo)}</span>
      <span>Foto o emoji<small class="where">Toca para cambiar</small></span>
    </button>
    <div id="choices" hidden>
      <div class="row"><button id="pcam" class="mini">Foto</button><button id="pemoji" class="mini">Emoji</button></div>
      <input type="file" id="pf" accept="image/*" hidden>
      <div id="emoji-panel" hidden>
        <label for="custom-emoji">Escribe o pega un emoji de tu teclado</label>
        <div class="row"><input autocomplete="off" id="custom-emoji" placeholder="🥑"><button class="mini" id="apply-emoji">Usar emoji</button></div>
      </div>
      <button class="mini" id="pdel" ${hadPhoto ? '' : 'hidden'}>Quitar foto</button>
    </div>
    <div class="row"><div><label>Supermercado</label><input id="ps" value="${esc(p.supermarket || STORES[0])}" list="sl">
      <datalist id="sl">${supers.map(s => `<option value="${esc(s)}">`).join('')}</datalist></div>
      <div><label>Unidad</label><select id="pu">${['ud', 'kg', 'L', 'pack', 'botella', 'lata'].map(u => `<option ${u === p.unit ? 'selected' : ''}>${u}</option>`).join('')}</select></div></div>
    <div class="row"><div><label>Mínimo familiar deseado</label><input id="pm" type="number" min="0" value="${p.min_qty}" inputmode="numeric"></div>
      <div><label>Ubicación habitual</label><select id="pdl">${locOptions(p.default_location_id || dflt?.id)}</select></div></div>
    <small class="where" style="margin:-4px 0 10px;display:block">Si el total de todas las ubicaciones baja de este mínimo, lo que falta pasa a la lista. Usa 0 para desactivar la reposición automática. La ubicación habitual es donde se guardan las compras.</small>
    ${stockBlock}
    <label class="chk-row"><input type="checkbox" id="pmn" style="width:auto" ${p.list_quantity != null && !p.list_auto ? 'checked' : ''}> Añadir ya a la lista de la compra</label>
    <button class="btn" id="ok">${id ? 'Guardar' : 'Añadir'}</button>
    ${id ? '<button class="btn del" id="rm">Eliminar</button>' : ''}
    <button class="btn sec" id="cx">Cancelar</button>`);
  $('#pn').oninput = e => {
    if (touched) return;
    emo = guess(e.target.value); paintPreview();
  };
  const chooser = $('#choices'), input = $('#custom-emoji'), trigger = $('#media'), file = $('#pf');
  function toggleMedia(show) {
    chooser.hidden = !show;
    trigger.setAttribute('aria-expanded', String(show));
    if (!show) { $('#emoji-panel').hidden = true; trigger.focus(); }
  }
  trigger.onclick = () => toggleMedia(chooser.hidden);
  function paintPreview() {
    const pv = $('#pv');
    pv.classList.remove('has-img');
    pv.removeAttribute('data-img');
    pv.textContent = emo;
    if (photo?.url) {
      const img = document.createElement('img');
      img.alt = ''; img.src = photo.url; pv.append(img); pv.classList.add('has-img');
    }
    $('#pdel').hidden = !photo?.url;
  }
  if (hadPhoto) hydrate($('#sheet'));
  $('#pemoji').onclick = () => {
    $('#emoji-panel').hidden = false;
    input.focus(); input.select();
  };
  function applyEmoji() {
    const value = input.value.trim();
    const single = Intl.Segmenter ? [...new Intl.Segmenter().segment(value)].length === 1 :
      /^(?:\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3|\p{Extended_Pictographic}[\uFE0F\p{Emoji_Modifier}]*(?:\u200D\p{Extended_Pictographic}[\uFE0F\p{Emoji_Modifier}]*)*)$/u.test(value);
    if (!single || !/[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\u20E3]/u.test(value)) {
      toast('Elige un solo emoji'); input.focus(); return false;
    }
    clearPreview(); emo = value; touched = true; photo = hadPhoto ? 'remove' : null;
    paintPreview(); toggleMedia(false); return true;
  }
  $('#apply-emoji').onclick = applyEmoji;
  input.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) applyEmoji(); };
  $('#pcam').onclick = () => file.click();
  file.onchange = async () => {
    const f = file.files[0]; if (!f) return;
    file.value = '';
    const save = $('#ok'); save.disabled = true;
    try {
      const blob = await shrink(f);
      if (!file.isConnected) return;
      clearPreview(); previewURL = URL.createObjectURL(blob);
      photo = {blob, url: previewURL}; touched = true; input.value = '';
      paintPreview(); toggleMedia(false);
    } catch (err) { toast(err.message || 'No se pudo usar esa imagen'); }
    finally { save.disabled = false; }
  };
  $('#pdel').onclick = () => {
    clearPreview(); photo = hadPhoto ? 'remove' : null;
    paintPreview(); toggleMedia(false);
  };
  $('#cx').onclick = () => close();
  document.querySelectorAll('[data-mv]').forEach(b => b.onclick = () => moveSheet(id, b.dataset.mv));
  if (id) {
    let armed = false;
    $('#rm').onclick = async function () {
      if (!armed) { armed = true; this.textContent = 'Toca otra vez para confirmar'; return; }
      if (await run(() => api.deleteProduct(id, p.image_path), 'Producto eliminado', ['products', 'activity'])) close();
    };
  }
  $('#ok').onclick = async () => {
    if (!chooser.hidden && !$('#emoji-panel').hidden && input.value.trim() && !applyEmoji()) return;
    const name = $('#pn').value.trim();
    if (!name) return $('#pn').focus();
    const data = {
      name, emoji: emo, unit: $('#pu').value, supermarket: $('#ps').value.trim() || 'Sin súper',
      min: Math.max(0, parseInt($('#pm').value) || 0), location: $('#pdl').value
    };
    const wantList = $('#pmn').checked;
    let photoFailed = false;
    const ok = await run(async () => {
      let pid = id;
      if (id) {
        await api.updateProduct(id, data);
        for (const inp of document.querySelectorAll('[data-lq]')) {
          const n = Math.max(0, parseInt(inp.value) || 0);
          if (n !== qtyAt(p, inp.dataset.lq)) await api.setStock(id, inp.dataset.lq, n);
        }
      } else {
        pid = await api.createProduct(S.familyId,
          { ...data, stock: Math.max(0, parseInt($('#pk').value) || 0), location: $('#ploc').value });
      }
      if (photo) {
        try { photo === 'remove' ? await api.clearProductImage(pid) : await api.uploadProductImage(S.familyId, pid, photo.blob); }
        catch (e) { photoFailed = true; console.warn(e); }
      }
      const total = id ? S.locations.reduce((s, l) => s + Math.max(0, parseInt(document.querySelector(`[data-lq="${l.id}"]`).value) || 0), 0)
                       : Math.max(0, parseInt($('#pk').value) || 0);
      if (wantList) await api.addToList(pid, Math.max(1, data.min - total));
      else if (id && p.list_quantity != null && !p.list_auto) await api.removeFromList(pid);
    }, id ? 'Guardado ✅' : 'Añadido ✅', ['products', 'supermarkets', 'activity']);
    if (photoFailed) toast('Guardado, pero no se pudo actualizar la foto');
    if (ok) close();
  };
}
function moveSheet(pid, from) {
  const p = prod(pid); if (!p) return;
  const have = qtyAt(p, from), others = S.locations.filter(l => l.id !== from);
  open(`<h2>Mover ${esc(p.emoji)} ${esc(p.name)}</h2>
    <p class="sub">Ahora en ${esc(locName(from))}: ${have} ${esc(p.unit)}. El total familiar no cambia.</p>
    <div class="row"><div><label>Mover a</label><select id="mt">${others.map(l => `<option value="${l.id}">${esc(l.name)}</option>`).join('')}</select></div>
      <div><label>Cantidad</label><input id="mq" type="number" min="1" max="${have}" value="${have}" inputmode="numeric"></div></div>
    <button class="btn" id="ok">Mover</button><button class="btn sec" id="cx">Cancelar</button>`);
  $('#cx').onclick = () => productSheet(pid);
  $('#ok').onclick = async () => {
    const q = Math.min(have, Math.max(1, parseInt($('#mq').value) || 1)), to = $('#mt').value;
    const st = await run(() => api.moveStock(pid, from, to, q), `Movido a ${locName(to)}`, ['activity']);
    if (st && st !== true) { applyFullState(st); close(); }
  };
}
function bringSheet(lid) {
  const cands = S.products.filter(p => !p.locations.some(l => l.location_id === lid)).sort((a, b) => a.name.localeCompare(b.name));
  open(`<h2>Traer a ${esc(locName(lid))}</h2>
    ${cands.length ? '<input id="bq" placeholder="🔍 Buscar…" style="margin-bottom:8px"><div id="bl"></div>'
      : '<p class="sub">Todos tus productos ya están en esta ubicación.</p>'}
    <button class="btn sec" id="cx">Cerrar</button>`);
  $('#cx').onclick = () => close();
  if (!cands.length) return;
  const paint = () => {
    const f = $('#bq').value.toLowerCase();
    $('#bl').innerHTML = cands.filter(p => p.name.toLowerCase().includes(f)).slice(0, 40).map(p =>
      `<div class="chip" data-p="${p.id}" style="cursor:pointer">${thumb(p)}<b style="flex:1">${esc(p.name)}</b><span class="where">Total ${p.stock}</span></div>`).join('');
    hydrate($('#bl'));
  };
  paint(); $('#bq').oninput = paint;
  $('#bl').onclick = async e => {
    const row = e.target.closest('[data-p]'); if (!row) return;
    const st = await run(() => api.setStock(row.dataset.p, lid, 1), 'Añadido a esta ubicación', ['activity']);
    if (st && st !== true) { applyFullState(st); close(); }
  };
}
// ----- gestión de ubicaciones -----
function locationsSheet(msg = '') {
  const rows = S.locations.map((l, i) => `<div class="chip" data-loc="${l.id}">
    <div style="flex:1;min-width:0"><b>${esc(l.name)}</b>${l.description ? `<br><span class="where">${esc(l.description)}</span>` : ''}
      <br><span class="where">${locCount(l)} producto${locCount(l) === 1 ? '' : 's'}</span></div>
    <button class="mini" data-a="up" ${i === 0 ? 'disabled' : ''} aria-label="Subir">↑</button>
    <button class="mini" data-a="down" ${i === S.locations.length - 1 ? 'disabled' : ''} aria-label="Bajar">↓</button>
    <button class="mini" data-a="ed" aria-label="Editar">Editar</button></div>`).join('');
  open(`<h2>Ubicaciones</h2><p class="sub">Los sitios donde tu familia guarda las cosas.</p>
    ${msg ? `<div class="note">${esc(msg)}</div>` : ''}${rows}
    <label style="margin-top:14px">Nueva ubicación</label>
    <input id="ln" placeholder="Ej. Cochera" maxlength="40"><input id="ld" placeholder="Descripción (opcional)" maxlength="120" style="margin-top:6px">
    <button class="btn" id="lok">Añadir ubicación</button><button class="btn sec" id="cx">Cerrar</button>`);
  $('#cx').onclick = () => close();
  $('#lok').onclick = async () => {
    const n = $('#ln').value.trim(); if (!n) return $('#ln').focus();
    if (await run(() => api.createLocation(S.familyId, n, $('#ld').value.trim()), 'Ubicación creada', ['locations'])) {
      await flush(); locationsSheet();
    }
  };
  $('#sheet').onclick = async e => {
    const b = e.target.closest('[data-a]'); const row = b?.closest('[data-loc]'); if (!b || !row) return;
    const i = S.locations.findIndex(l => l.id === row.dataset.loc);
    if (b.dataset.a === 'ed') return locationEditSheet(row.dataset.loc);
    const j = b.dataset.a === 'up' ? i - 1 : i + 1; if (j < 0 || j >= S.locations.length) return;
    const prev = [...S.locations];
    [S.locations[i], S.locations[j]] = [S.locations[j], S.locations[i]]; locationsSheet();   // orden inmediato
    try { await api.reorderLocations(S.familyId, S.locations.map(l => l.id)); render(); }
    catch (err) { S.locations = prev; locationsSheet(err.message); }
  };
}
function locationEditSheet(id) {
  const l = S.locations.find(x => x.id === id); if (!l) return locationsSheet();
  const n = S.products.filter(p => qtyAt(p, id) > 0).length, others = S.locations.filter(x => x.id !== id);
  open(`<h2>Editar ubicación</h2>
    <label>Nombre</label><input id="ln" value="${esc(l.name)}" maxlength="40" style="margin-bottom:10px">
    <label>Descripción</label><input id="ld" value="${esc(l.description || '')}" maxlength="120" placeholder="Opcional" style="margin-bottom:6px">
    <button class="btn" id="ok">Guardar</button>
    ${others.length ? `<div class="delbox"><label>${n ? `Tiene ${n} producto${n === 1 ? '' : 's'} con existencias. Para eliminarla, muévelos a:` : 'Eliminar esta ubicación'}</label>
      ${n ? `<select id="dm">${others.map(x => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select>` : ''}
      <button class="btn del" id="rm">Eliminar ubicación</button></div>` : '<p class="sub">Es la única ubicación: no se puede eliminar.</p>'}
    <button class="btn sec" id="cx">Volver</button>`);
  $('#cx').onclick = () => locationsSheet();
  $('#ok').onclick = async () => {
    const nm = $('#ln').value.trim(); if (!nm) return $('#ln').focus();
    if (await run(() => api.updateLocation(id, nm, $('#ld').value.trim()), 'Guardado ✅', ['locations'])) { await flush(); locationsSheet(); }
  };
  if ($('#rm')) {
    let armed = false;
    $('#rm').onclick = async function () {
      if (!armed) { armed = true; this.textContent = 'Toca otra vez para confirmar'; return; }
      if (await run(() => api.deleteLocation(id, $('#dm')?.value), 'Ubicación eliminada', ['locations', 'products', 'activity'])) {
        if (S.loc === id) S.loc = 'all';
        await flush(); locationsSheet();
      }
    };
  }
}
function canChangePassword() {
  const identities = S.user?.identities || [];
  const providers = S.user?.app_metadata?.providers || [];
  return !!S.user?.email && (identities.some(i => i.provider === 'email') ||
    providers.includes('email') || S.user?.app_metadata?.provider === 'email');
}
function passwordSheet(back = profileSheet) {
  if (!canChangePassword()) return;
  const uid = S.uid;
  open(`<h2>Cambiar contraseña</h2>
    <p class="sub">Confirma tu contraseña actual y elige una nueva de al menos 12 caracteres.</p>
    <form class="account-password" id="password-form">
      <label for="pw-current">Contraseña actual</label>
      <input id="pw-current" name="current-password" type="password" autocomplete="current-password" required>
      <label for="pw-new">Nueva contraseña</label>
      <input id="pw-new" name="new-password" type="password" autocomplete="new-password" minlength="12" required>
      <label for="pw-repeat">Repite la nueva contraseña</label>
      <input id="pw-repeat" type="password" autocomplete="new-password" minlength="12" required>
      <p class="account-message" id="pw-message" role="alert"></p>
      <button class="btn" type="submit" id="pw-save">Cambiar contraseña</button>
      <button class="btn sec" type="button" id="pw-cancel">Volver</button>
    </form>`, { lock: true });
  const form = $('#password-form'), current = $('#pw-current'), next = $('#pw-new'), repeat = $('#pw-repeat'),
    message = $('#pw-message'), save = $('#pw-save'), cancel = $('#pw-cancel');
  cancel.onclick = () => { form.reset(); back(); };
  form.onsubmit = async e => {
    e.preventDefault();
    if (save.disabled) return;
    if (next.value.length < 12 || next.value !== repeat.value || next.value === current.value) {
      message.textContent = 'Las contraseñas nuevas deben coincidir, tener al menos 12 caracteres y ser distintas de la actual.';
      return;
    }
    message.textContent = '';
    save.disabled = cancel.disabled = true;
    try {
      await api.auth.changePassword(uid, current.value, next.value);
      form.reset();
      if (S.uid === uid) { back(); toast('Contraseña actualizada'); }
    } catch (e) {
      if (form.isConnected) { message.textContent = e.message; current.value = ''; current.focus(); }
    } finally { save.disabled = cancel.disabled = false; }
  };
}
function profileSheet() {
  const pr = S.profile || { display_name: '', avatar_emoji: AVS[0], color: COLS[0] };
  let emo = pr.avatar_emoji, col = profileColor(pr.color);
  open(`<div class="profile-head"><h2>Mi perfil</h2><button class="mini" id="settings">Ajustes y ayuda</button></div>
    <label>Tu nombre</label><input id="mn" value="${esc(pr.display_name)}" maxlength="40" style="margin-bottom:12px">
    <label>Avatar</label><div class="emos" id="ae">${AVS.map(e => `<button data-e="${e}" class="${e === emo ? 'on' : ''}">${e}</button>`).join('')}</div>
    <label>Color</label><div class="emos" id="ac">${COLS.map(c => `<button data-c="${c}" class="${c === col ? 'on' : ''}" style="background:${c}"></button>`).join('')}</div>
    <button class="btn" id="ok">Guardar</button>
    <button class="btn sec" id="cx">Cancelar</button>
    ${canChangePassword() ? '<button class="btn sec" id="change-password">Cambiar contraseña</button>' : ''}
    <button class="btn del" id="lo">Cerrar sesión</button>`);
  $('#settings').onclick = settings;
  $('#ae').onclick = e => { const b = e.target.closest('button'); if (!b) return; emo = b.dataset.e; document.querySelectorAll('#ae button').forEach(x => x.classList.toggle('on', x === b)); };
  $('#ac').onclick = e => { const b = e.target.closest('button'); if (!b) return; col = b.dataset.c; document.querySelectorAll('#ac button').forEach(x => x.classList.toggle('on', x === b)); };
  $('#cx').onclick = () => close();
  if ($('#change-password')) $('#change-password').onclick = () => passwordSheet();
  $('#lo').onclick = () => api.auth.signOut();
  $('#ok').onclick = async () => {
    const n = $('#mn').value.trim();
    if (!n) return $('#mn').focus();
    const ok = await run(() => api.updateProfile(S.user.id, { display_name: n, avatar_emoji: emo, color: col }), 'Perfil guardado');
    if (ok) { S.profile = { ...(S.profile || {}), display_name: n, avatar_emoji: emo, color: col }; paintHeader(); close(); }
  };
}

function preference(key, value) {
  try {
    if (value === undefined) return window.localStorage.getItem('cestika:' + key);
    window.localStorage.setItem('cestika:' + key, value);
  } catch { if (value !== undefined) toast('No se pudo guardar en este dispositivo'); }
}

function showRelease(automatic = false) {
  const first = automatic && !preference('guide-' + S.uid);
  open(`<div class="release-head">${mark('symbol')}<span>${release.version}</span></div>
    <h2>Novedades de Cestika</h2>
    <ul class="release-notes">${release.changes.map(([title, detail]) =>
      `<li><b>${esc(title)}</b><p>${esc(detail)}</p></li>`).join('')}</ul>
    <button class="btn" id="release-ok">${first ? 'Ver tutorial' : 'Entendido'}</button>
    ${first ? '<button class="btn sec" id="release-skip">Ir a la app</button>' : ''}`);
  if (automatic) preference('release-' + S.uid, release.version);
  $('#release-ok').onclick = () => first ? guide() : automatic ? close() : settings();
  if (first) $('#release-skip').onclick = () => { preference('guide-' + S.uid, 'seen'); close(); };
}

function settings() {
  open(`<h2>Ajustes y ayuda</h2><p class="sub">Preferencias de este dispositivo</p>
    <label>Apariencia</label><select id="appearance">
    <option value="">Según el sistema</option><option value="light">Claro</option><option value="dark">Oscuro</option></select>
    ${navigator.vibrate ? '<label class="chk-row"><input style="width:auto" type="checkbox" id="buzz"> Vibrar al ajustar la despensa</label>' : ''}
    <button class="btn sec" id="guide">Ver tutorial</button>
    <button class="btn sec" id="release">Novedades · ${release.version}</button>
    <p class="legal-link"><a href="legal.html" target="_blank" rel="noopener">Condiciones y privacidad</a></p>
    <button class="btn" id="done">Listo</button>`);
  const theme = $('#appearance');
  theme.value = preference('theme') || '';
  theme.onchange = () => {
    preference('theme', theme.value);
    document.documentElement.dataset.theme = theme.value || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  };
  if ($('#buzz')) {
    $('#buzz').checked = preference('haptics') !== 'off';
    $('#buzz').onchange = e => preference('haptics', e.target.checked ? 'on' : 'off');
  }
  $('#release').onclick = () => showRelease();
  $('#guide').onclick = () => guide();
  $('#done').onclick = () => close();
}

// Pequeñas vistas de ejemplo construidas con los mismos componentes de la app
// (no son ilustraciones genéricas): reflejan exactamente lo que el usuario verá.
const GUIDE_STEPS = [
  { title: 'Añade tu primer producto', body: 'Pulsa +, escribe «Leche» e indica cuántas unidades tienes y dónde las guardas.',
    demo: `<div class="gd-item"><span class="gd-emo">🥛</span><div class="gd-info"><b>Leche entera</b><span>1 unidad · Nevera</span></div></div>` },
  { title: 'Elige cuándo reponer', body: 'Si quieres tener 3 y te queda 1, se añaden 2 a la lista. Pon el mínimo en 0 para reponer a mano.',
    demo: `<div class="gd-item"><span class="gd-emo">🥛</span><div class="gd-info"><b>Leche entera</b><span>1 de 3 unidades</span><div class="gd-bar"><i style="width:33%"></i></div></div><span class="pill">En lista</span></div>` },
  { title: 'Marca tu compra', body: 'En Lista, ajusta la cantidad con − y +. Pulsa ✓ para sumar esas unidades a la despensa.',
    demo: `<div class="gd-item"><span class="gd-emo">🥛</span><div class="gd-info"><b>Leche entera</b><span>Queda 1</span></div><div class="gd-step"><span>−</span><span class="gd-q">2</span><span>+</span></div><span class="gd-chk">✓</span></div>` },
  { title: 'Comparte con tu familia', body: 'En Familia, copia tu código y envíalo solo a quienes quieras invitar. Podrán ver y editar la lista.',
    demo: `<div class="gd-item"><span class="gd-emo"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="9" cy="8" r="3.5"/><path d="M2 20a7 7 0 0 1 14 0M19 8v6m-3-3h6"/></svg></span><div class="gd-info"><b>Código de ejemplo</b><span style="letter-spacing:2px">FAM72K9X</span></div></div>` }
];
function guide(step = 0) {
  const last = step === GUIDE_STEPS.length - 1, s = GUIDE_STEPS[step];
  open(`<div class="gd-head">
      ${mark('symbol')}
      <span>Paso ${step + 1} de ${GUIDE_STEPS.length}</span>
      <div class="gd-dots" aria-hidden="true">
        ${GUIDE_STEPS.map((_, i) => `<span class="${i <= step ? 'on' : ''}"></span>`).join('')}
      </div>
    </div>
    <div class="gd-copy"><h2>${s.title}</h2><p>${s.body}</p></div>
    <div class="gd-demo" aria-hidden="true">${s.demo}</div>
    <button class="btn" id="next">${last ? 'Empezar' : 'Siguiente'}</button>
    <div class="gd-nav">
      <button class="gd-link" id="prev" ${step ? '' : 'style="visibility:hidden" tabindex="-1"'}>Atrás</button>
      <button class="gd-link" id="skip" ${last ? 'style="visibility:hidden" tabindex="-1"' : ''}>Omitir tutorial</button>
    </div>`);
  const finish = () => { preference('guide-' + S.uid, 'seen'); close(); };
  $('#next').onclick = last ? finish : () => guide(step + 1);
  $('#prev').onclick = step ? () => guide(step - 1) : null;
  $('#skip').onclick = last ? null : finish;
}

// ---------- eventos ----------
async function onMainClick(e) {
  if (e.target.id === 'editme') return profileSheet();

  if (e.target.id === 'copyc') {
    return navigator.clipboard.writeText(S.family?.invite_code || '')
      .then(() => toast('Código copiado')).catch(() => toast('No se pudo copiar'));
  }
  if (e.target.id === 'regc') {
    if (!confirm('¿Generar un código nuevo? El anterior dejará de funcionar.')) return;
    return run(() => api.regenerateInvite(S.familyId), 'Código nuevo generado', ['family', 'activity']);
  }
  const chip = e.target.closest('#chips [data-loc]');
  if (chip) { S.loc = chip.dataset.loc; return render(); }
  const b = e.target.closest('[data-a]'); if (!b) return;
  const a = b.dataset.a;
  if (a === 'locs') return locationsSheet();
  if (a === 'bring') return bringSheet(S.loc);
  const it = b.closest('.item'); if (!it) return;
  const p = prod(it.dataset.id); if (!p) return;
  if (a === 'edit') return productSheet(p.id);
  if (a === 'bp' || a === 'bm') {
    S.buyQ[p.id] = Math.max(1, (S.buyQ[p.id] ?? p.list_quantity) + (a === 'bp' ? 1 : -1));
    it.querySelector('.step span').textContent = S.buyQ[p.id];
    return;
  }
  // +/− de la despensa: cambio inmediato, sin releer nada (ver js/stock.js)
  if (a === 'sp' || a === 'sm') { if (preference('haptics') !== 'off') navigator.vibrate?.(8); sync.bump(p.id, it.dataset.loc, a === 'sp' ? 1 : -1); return; }
  if (a === 'rm') return run(() => api.removeFromList(p.id), 'Quitado de la lista', ['products', 'activity']);
  if (a === 'buy') {
    const q = S.buyQ[p.id] ?? p.list_quantity;
    it.querySelectorAll('button').forEach(button => button.disabled = true);
    it.classList.add('out');
    setTimeout(() => {
      delete S.buyQ[p.id];
      run(() => api.buyProduct(p.id, q), `${p.emoji} ${p.name} comprado (+${q})`, ['products', 'history', 'activity']).then(ok => {
        if (ok) return logoPop();
        it.classList.remove('out');
        S.buyQ[p.id] = q;
        it.querySelectorAll('button').forEach(button => button.disabled = false);
      });
    }, 280);
  }
}

document.querySelectorAll('nav button').forEach(b => b.onclick = () => {
  S.tab = b.dataset.t;
  if (S.tab === 'fam' && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    $('#main').animate?.([{opacity: 0, transform: 'translateY(10px)'}, {opacity: 1, transform: 'none'}], {duration: 240, easing: 'ease-out'});
  }
  document.querySelectorAll('nav button').forEach(x => x.classList.toggle('on', x === b));
  render();
  if (S.tab === 'fam' && S.dirty.size) scheduleReload();   // trae historial/actividad pendientes
});
$('#fab').onclick = () => productSheet(null, S.tab === 'pantry' ? S.loc : null);
$('#me').onclick = () => profileSheet();
$('#q').oninput = render;
$('#main').onclick = onMainClick;
$('#ov').onclick = e => { if (e.target.id === 'ov') close(); };

// Estilos complementarios (no cambian el diseño existente).
const extraCss = `.row2{display:flex;gap:8px;margin:8px 0}
.mini{padding:6px 10px;font-size:13px;border-radius:10px;border:0;background:var(--pri2);color:var(--pri);cursor:pointer}
.sub{color:var(--mut);margin:-6px 0 12px}
.chk-row{display:flex;gap:8px;align-items:center;font-size:14px;color:var(--ink);margin:6px 0 10px}
.x{border:0;background:transparent;color:var(--mut);font-size:18px;cursor:pointer;padding:4px}
.btn:disabled{opacity:.6}
`;
document.head.insertAdjacentHTML('beforeend', `<style>${extraCss}</style>`);

// ---------- marca ----------
$('#brand').innerHTML = mark();
$('#sub').textContent = release.version;
// La marca permanece estática al pulsarla.
document.addEventListener('keydown', e => {
  if (e.target.matches?.('.info[data-a="edit"]') && ['Enter',' '].includes(e.key)) { e.preventDefault(); e.target.click(); }
  if (!$('#ov').classList.contains('on')) return;
  if (e.key === 'Escape') close();

});
const h1 = $('#ttl'); h1.insertAdjacentHTML('afterbegin', '<span class="sr">Cestika</span>');

// ---------- arranque ----------
if (!configured) {
  setNote('<div class="note">⚠️ Falta configurar <b>config.js</b> con la URL y la publishable key de Supabase.</div>');
} else {
  setLoading();
  api.auth.onChange(handleSession);
}

