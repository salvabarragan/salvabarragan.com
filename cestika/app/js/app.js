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
  id: 'alpha-0.1-final',
  changes: [
    ['Tu cuenta', 'Puedes mostrar, recuperar y cambiar tu contraseña, y gestionar la eliminación de tu cuenta.'],
    ['Supermercados', 'Edita o elimina los supermercados desde Familia sin borrar tus productos.'],
    ['Aprende haciendo', 'Practica cómo crear un producto, reponerlo y marcarlo como comprado.']
  ]
};
const AVS = ['🦊','🐼','🦁','🐸','🐵','🦄','🐙','🐯','🐨','🐧'];
const COLS = ['#f7c59f','#b8e0d2','#cdb4db','#ffd6a5','#a0c4ff','#fdffb6','#ffc6ff','#caffbf'];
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
let unsubRealtime = null, refreshTimer = null, lockOverlay = false, firstLoad = true, recoveryUid = null;
let scrollBefore = 0, priorFocus = null;
const GUIDE_VERSION = 'interactive-v1';
let registrationRequested = new URLSearchParams(window.location.search).has('registro');
function recoveryMarker(value) {
  try {
    if (value === undefined) return window.sessionStorage.getItem('cestika:recovery');
    if (value === null) window.sessionStorage.removeItem('cestika:recovery');
    else window.sessionStorage.setItem('cestika:recovery', value);
  } catch {}
}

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
  if (!$('#ov').classList.contains('on')) {
    scrollBefore = window.scrollY; priorFocus = document.activeElement;
    document.body.style.top = `-${scrollBefore}px`;
    document.documentElement.classList.add('modal-open');
  }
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
  if (!$('#ov').classList.contains('on')) return;
  lockOverlay = false; $('#ov').classList.remove('on');
  document.documentElement.classList.remove('modal-open'); document.body.style.top = '';
  if (window.scrollY !== scrollBefore) window.scrollTo(0, scrollBefore);
  if (priorFocus?.isConnected) priorFocus.focus({ preventScroll: true });
  priorFocus = null;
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
  const familyId=S.familyId, uid=S.uid;
  try {
    const d = await api.loadFamily(familyId);
    if (uid!==S.uid || familyId!==S.familyId) return;
    Object.assign(S, { family: d.family, members: d.members, products: d.products, locations: d.locations,
      supermarkets: d.supermarkets, history: d.history, activity: d.activity, loaded: true });
    S.role = S.members.find(m => m.user_id === S.uid)?.role || S.role;
    S.dirty.clear(); firstLoad = false; setNote(''); render();
  } catch (e) {
    if (firstLoad) $('#main').innerHTML = '';
    showError(e);
  }
}
// Recargas parciales agrupadas (200 ms) para que varios eventos seguidos cuesten una sola lectura.
function scheduleReload(...kinds) { kinds.forEach(k => S.dirty.add(k)); clearTimeout(refreshTimer); refreshTimer = setTimeout(flush, 200); }
async function flush() {
  if (!S.familyId) return;
  const lazy = new Set(['history', 'activity']);
  const kinds = [...S.dirty].filter(k => S.tab === 'fam' || !lazy.has(k));
  kinds.forEach(k => S.dirty.delete(k));
  if (!kinds.length) return;
  try {
    const uid=S.uid, familyId=S.familyId;
    const out = await Promise.all(kinds.map(k => api.load(k, familyId)));
    if (uid!==S.uid || familyId!==S.familyId) return;
    kinds.forEach((k, i) => {
      if (k === 'products') {   // lo que está en vuelo en pantalla no se pisa
        S.products = out[i].map(n => (sync.busyProduct(n.id) && prod(n.id)) || n);
      } else S[k] = out[i];
    });
    if (kinds.includes('members')) S.role = S.members.find(m => m.user_id === S.uid)?.role || S.role;
    render();
  } catch (e) { kinds.forEach(k => S.dirty.add(k)); console.warn('Recarga parcial fallida:', e.message); }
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
  if (table === 'supermarkets') return scheduleReload('supermarkets', 'products');
  if (table === 'purchase_history') return scheduleReload('history');
  if (table === 'activity_log') return scheduleReload('activity');
  scheduleReload('members', 'family');   // profiles, families, family_members
}

async function handleSession(session, event) {
  const user = session?.user;
  if (!user) { recoveryUid = null; recoveryMarker(null); teardown(); const mode=registrationRequested?'register':'login'; registrationRequested=false; showAuth(mode); return; }
  registrationRequested = false;
  if (event === 'PASSWORD_RECOVERY' || (recoveryUid!==user.id && recoveryMarker()===user.id)) {
    teardown(); recoveryUid = user.id; recoveryMarker(user.id); showRecovery(user.id); return;
  }
  if (recoveryUid === user.id) return;
  recoveryUid = null; recoveryMarker(null);
  if (S.uid === user.id) { S.user = user; return; } // refresco de token o reautenticación
  S.uid = user.id; S.user = user;
  try { await loadUserContext(); }
  catch (e) { S.uid = null; showError(e); }
}
async function loadUserContext() {
  close(true);
  const uid = S.uid;
  const profile = await api.getProfile(uid);
  if (uid!==S.uid) return; S.profile=profile;
  const m = await api.getMembership(uid);
  if (uid!==S.uid) return;
  if (!m) return showOnboarding();
  S.familyId = m.family_id; S.role = m.role;
  paintHeader();
  unsubRealtime?.(); subscribed = false;
  unsubRealtime = api.subscribeFamily(S.familyId, onRealtime);
  await refresh();
  if (uid!==S.uid) return;
  if (S.loaded && !$('#ov').classList.contains('on')) {
    if (preference('release-' + S.uid) !== release.id) showRelease(true);
    else if (preference('guide-' + S.uid) !== GUIDE_VERSION) guide();
  }

}
function teardown() {
  unsubRealtime?.(); unsubRealtime = null; sync.k.clear(); clearCache();
  Object.assign(S, {
    uid: null, user: null, profile: null, familyId: null, role: null, family: null,
    members: [], products: [], locations: [], supermarkets: [], history: [], activity: [], loaded: false, buyQ: {}, loc: 'all'
  });
  clearTimeout(refreshTimer); S.dirty.clear(); $('#main').innerHTML = '';
  $('#me').textContent = ''; $('#me').style.background = ''; $('#fab').hidden = true;
  ['#s1','#s2','#s3'].forEach(id => $(id).textContent = '0'); $('#pb').style.width = '0';
}

// ---------- pantallas de acceso ----------
function passwordField(id, title, auto, min = 0) {
  return `<label for="${id}">${title}</label><div class="password-field">
    <input id="${id}" type="password" autocomplete="${auto}" ${min ? `minlength="${min}"` : ''} required>
    <button class="mini reveal" type="button" data-reveal="${id}" aria-label="Mostrar: ${title.toLowerCase()}" aria-pressed="false">Mostrar</button></div>`;
}
function wirePasswords() {
  $('#sheet').querySelectorAll('[data-reveal]').forEach(button => button.onclick = () => {
    const input = document.getElementById(button.dataset.reveal), visible = input.type === 'password';
    input.type = visible ? 'text' : 'password'; button.textContent = visible ? 'Ocultar' : 'Mostrar';
    button.setAttribute('aria-pressed', String(visible));
    button.setAttribute('aria-label', `${visible ? 'Ocultar' : 'Mostrar'}: ${input.labels[0].textContent.toLowerCase()}`);
  });
}
function showAuth(mode = 'login', msg = '', email = '') {
  const reg = mode === 'register';
  open(`<form id="access" novalidate><div class="hero">${mark()}</div>
    <h2>${reg ? 'Crear cuenta en Cestika' : 'Entrar en Cestika'}</h2>
    <p class="sub">${reg ? 'Te enviaremos un enlace para confirmar tu correo.' : 'Tu hogar, en orden.'}</p>
    <div class="note account-message" id="auth-message" role="alert">${esc(msg)}</div>
    ${reg ? '<label for="an">Tu nombre</label><input id="an" maxlength="40" autocomplete="name" placeholder="Ej. Ana" required>' : ''}
    <label for="ae">Correo electrónico</label><input id="ae" type="email" autocomplete="email" value="${esc(email)}" required>
    ${passwordField('ap', reg ? 'Contraseña (mínimo 12 caracteres)' : 'Contraseña', reg ? 'new-password' : 'current-password', reg ? 12 : 0)}
    ${reg ? passwordField('ap-repeat', 'Repite la contraseña', 'new-password', 12) : '<button type="button" class="gd-link forgot-link" id="forgot">¿Has olvidado tu contraseña?</button>'}
    ${reg ? '<label class="chk-row terms-check"><input id="terms" type="checkbox" required><span>Acepto las <a href="legal.html" target="_blank" rel="noopener">condiciones de uso</a> y he leído la <a href="legal.html#privacidad" target="_blank" rel="noopener">política de privacidad</a>.</span></label>' : '<p class="sub"><a href="legal.html" target="_blank" rel="noopener">Condiciones y privacidad</a></p>'}
    <button class="btn" id="ago">${reg ? 'Crear cuenta' : 'Entrar'}</button>
    <button class="btn sec" id="aswitch" type="button">${reg ? 'Ya tengo cuenta' : 'No tengo cuenta'}</button></form>`, { lock: true });
  wirePasswords();
  const form = $('#access'), error = $('#auth-message');
  $('#aswitch').onclick = () => showAuth(reg ? 'login' : 'register', '', $('#ae').value);
  if ($('#forgot')) $('#forgot').onclick = () => forgotSheet($('#ae').value);
  form.onsubmit = async event => {
    event.preventDefault();
    if ($('#ago').disabled) return;
    const email = $('#ae').value.trim(), pass = $('#ap').value;
    const invalid = (message, field) => { error.textContent = message; $(field)?.focus(); };
    if (!email || !$('#ae').validity.valid || !pass) return invalid('Escribe un correo válido y tu contraseña.', !email || !$('#ae').validity.valid ? '#ae' : '#ap');
    if (reg && pass.length < 12) return invalid('La contraseña debe tener al menos 12 caracteres.', '#ap');
    if (reg && pass !== $('#ap-repeat').value) return invalid('Las contraseñas no coinciden.', '#ap-repeat');
    if (reg && !$('#an').value.trim()) return invalid('Escribe tu nombre.', '#an');
    if (reg && !$('#terms').checked) return invalid('Debes aceptar las condiciones de uso.', '#terms');
    const controls = [...form.querySelectorAll('button,input')]; controls.forEach(x => x.disabled = true);
    error.textContent = '';
    try {
      if (reg) {
        const { needsConfirmation } = await api.auth.signUp(email, pass, $('#an').value.trim());
        if (needsConfirmation) return showAuth('login', 'Te hemos enviado un email para confirmar la cuenta. Confírmala y después entra.', email);
      } else await api.auth.signIn(email, pass);
    } catch (e) { error.textContent = e.message; }
    finally { controls.forEach(x => x.disabled = false); }
  };
}
function forgotSheet(email = '') {
  open(`<form id="access"><div class="hero">${mark('symbol')}</div><h2>Recuperar contraseña</h2>
    <p class="sub">Te enviaremos un enlace para elegir una contraseña nueva.</p>
    <label for="ae">Correo de tu cuenta</label><input id="ae" type="email" value="${esc(email)}" autocomplete="email" required>
    <p class="account-message" id="auth-message" role="alert"></p>
    <button class="btn" id="ago">Enviar enlace</button><button class="btn sec" id="aswitch" type="button">Volver a iniciar sesión</button></form>`, {lock:true});
  $('#aswitch').onclick = () => showAuth('login', '', $('#ae').value);
  $('#access').onsubmit = async e => {
    e.preventDefault(); const email = $('#ae').value.trim(), send = $('#ago'), back = $('#aswitch'), error = $('#auth-message');
    if (send.disabled || !email || !$('#ae').validity.valid) return;
    send.disabled = back.disabled = true; error.textContent = '';
    try { await api.auth.requestRecovery(email); showAuth('login', 'Si existe una cuenta con ese correo, recibirás un enlace. Revisa también el correo no deseado.', email); }
    catch (err) { error.textContent = err.message; }
    finally { send.disabled = back.disabled = false; }
  };
}
function showRecovery(uid) {
  open(`<form id="access" novalidate><div class="hero">${mark('symbol')}</div><h2>Elige una nueva contraseña</h2>
    <p class="sub">Usa al menos 12 caracteres y repite la nueva contraseña.</p>
    ${passwordField('ap', 'Nueva contraseña', 'new-password', 12)}${passwordField('ap-repeat', 'Repite la contraseña', 'new-password', 12)}
    <p class="account-message" id="auth-message" role="alert"></p><button class="btn" id="ago">Guardar nueva contraseña</button><button class="btn sec" id="aswitch" type="button">Cancelar e iniciar sesión</button></form>`, {lock:true});
  wirePasswords();
  $('#aswitch').onclick = async () => { try { await api.auth.signOut(); } catch(e) { $('#auth-message').textContent = e.message; } };
  $('#access').onsubmit = async e => {
    e.preventDefault(); const password = $('#ap').value, repeat = $('#ap-repeat').value, send = $('#ago'), back = $('#aswitch'), error = $('#auth-message');
    if (send.disabled) return;
    if (password.length < 12 || password !== repeat) { error.textContent = 'Las contraseñas deben coincidir y tener al menos 12 caracteres.'; return; }
    send.disabled = back.disabled = true;
    try { await api.auth.finishRecovery(uid, password); await api.auth.signOut(); toast('Contraseña actualizada. Ya puedes entrar.'); }
    catch (err) { error.textContent = err.message; }
    finally { send.disabled = back.disabled = false; }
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
    <button class="btn sec" id="delete-account">Eliminar mi cuenta</button>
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
  $('#delete-account').onclick = () => deleteAccountSheet(() => showOnboarding());
}

// ---------- render ----------
function paintHeader() {
  const b = $('#me'), pr = S.profile;
  if (pr) { b.textContent = pr.avatar_emoji; b.style.background = pr.color; b.setAttribute('aria-label', 'Perfil y ajustes de ' + pr.display_name); }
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
  $('#fab').hidden = false;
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
  const groups = Object.create(null);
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
    emoji: m.profiles?.avatar_emoji || '🙂', color: m.profiles?.color || '#eeeeee'
  }));
  return `
  <div class="note"><b>${esc(f.name || 'Mi familia')}</b><br>Código de invitación: <b style="letter-spacing:2px">${esc(f.invite_code || '—')}</b>
    <div class="row2"><button class="mini" id="copyc">Copiar</button>${S.role === 'owner' ? '<button class="mini" id="regc">Nuevo código</button>' : ''}</div>
    <span style="font-size:12px;color:var(--mut)">Compártelo con quien quieras añadir. Solo el creador puede generar un código nuevo.</span></div>
  <div class="store">Miembros</div>
  ${members.map(m => `<div class="chip"><div class="av" style="background:${m.color}">${esc(m.emoji)}</div>
    <div><b>${esc(m.name)}</b>${m.role === 'owner' ? ' <span class="pill">creador</span>' : ''}<br><span style="color:var(--mut);font-size:13px">${count(m.id)} compras registradas</span></div></div>`).join('')}
  <div class="store">Supermercados <button class="mini" id="new-store">Añadir</button></div>
  ${S.supermarkets.length ? S.supermarkets.map(s => {
    const n = S.products.filter(p => p.supermarket_id === s.id).length;
    return `<div class="chip"><b style="flex:1">${esc(s.name)}</b><span style="color:var(--mut);font-size:13px">${n} productos</span><button class="mini" data-store="${esc(s.id)}" aria-label="Editar ${esc(s.name)}">Editar</button></div>`;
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
    : { name: '', emoji: '🛒', supermarket: S.supermarkets[0]?.name || '', unit: 'ud', stock: 0, min_qty: 1, list_quantity: null, locations: [], default_location_id: dflt?.id };
  if (!p) return;
  if (!S.locations.length) return toast('Aún no se han cargado las ubicaciones');
  let emo = p.emoji, touched = !!id, photo = null;            // photo: null | {blob,url} | 'remove'
  const hadPhoto = !!p.image_path;
  const supers = [...new Set(S.supermarkets.map(s => s.name))];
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
    <div class="row"><div><label>Supermercado</label><input id="ps" value="${esc(p.supermarket || '')}" list="sl">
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
      name, emoji: emo, unit: $('#pu').value, supermarket: $('#ps').value.trim(),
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
function supermarketSheet(id) {
  const store = S.supermarkets.find(s => s.id === id);
  if (id && !store) return;
  const count = store ? S.products.filter(p => p.supermarket_id === id).length : 0;
  open(`<form id="store-form"><h2>${store ? 'Editar supermercado' : 'Añadir supermercado'}</h2>
    <label for="store-name">Nombre</label><input id="store-name" value="${esc(store?.name || '')}" maxlength="40" required>
    <p id="store-message" class="account-message" role="alert"></p><button class="btn" id="store-save">Guardar</button>
    ${store ? `<p class="sub">${count} productos asociados. Si eliminas el supermercado, se conservarán sus productos y su historial de compras.</p><button type="button" class="btn del" id="store-delete">Eliminar supermercado</button>` : ''}
    <button type="button" class="btn sec" id="store-back">Cancelar</button></form>`, {lock:true});
  const form = $('#store-form'), message = $('#store-message');
  const execute = async (fn, success) => {
    const buttons = [...form.querySelectorAll('button')];
    if (buttons.some(b => b.disabled)) return;
    buttons.forEach(b => b.disabled = true); message.textContent = '';
    try { await fn(); scheduleReload('products', 'supermarkets'); close(true); toast(success); }
    catch (e) { message.textContent = e.message; }
    finally { buttons.forEach(b => b.disabled = false); }
  };
  $('#store-back').onclick = () => close(true);
  form.onsubmit = e => { e.preventDefault(); const name = $('#store-name').value.trim();
    if (!name) { message.textContent = 'Escribe un nombre.'; return; }
    return execute(() => store ? api.updateSupermarket(id, name) : api.createSupermarket(S.familyId, name), 'Supermercado guardado'); };
  if (store) $('#store-delete').onclick = () => {
    if (confirm(`¿Eliminar ${store.name}? Los productos quedarán sin supermercado.`)) return execute(() => api.deleteSupermarket(id), 'Supermercado eliminado');
  };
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
      ${passwordField('pw-current', 'Contraseña actual', 'current-password', 0)}
      ${passwordField('pw-new', 'Nueva contraseña', 'new-password', 12)}
      ${passwordField('pw-repeat', 'Repite la nueva contraseña', 'new-password', 12)}
      <p class="account-message" id="pw-message" role="alert"></p>
      <button class="btn" type="submit" id="pw-save">Cambiar contraseña</button>
      <button class="btn sec" type="button" id="pw-cancel">Volver</button>
    </form>`, { lock: true });
  wirePasswords();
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
  let emo = pr.avatar_emoji, col = pr.color;
  open(`<div class="profile-head"><h2>Mi perfil</h2><button class="mini" id="settings">Ajustes y ayuda</button></div>
    <label>Tu nombre</label><input id="mn" value="${esc(pr.display_name)}" maxlength="40" style="margin-bottom:12px">
    <label>Avatar</label><div class="emos" id="ae">${AVS.map(e => `<button data-e="${e}" class="${e === emo ? 'on' : ''}">${e}</button>`).join('')}</div>
    <label>Color</label><div class="emos" id="ac">${COLS.map(c => `<button data-c="${c}" class="${c === col ? 'on' : ''}" style="background:${c}"></button>`).join('')}</div>
    <button class="btn" id="ok">Guardar</button>
    <button class="btn sec" id="cx">Cancelar</button>
    ${canChangePassword() ? '<button class="btn sec" id="change-password">Cambiar contraseña</button>' : ''}
    <button class="btn del" id="lo">Cerrar sesión</button>
    <button class="btn sec" id="delete-account">Eliminar mi cuenta</button>`);
  $('#settings').onclick = settings;
  $('#delete-account').onclick = () => deleteAccountSheet(profileSheet);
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

function deleteAccountSheet(back) {
  const uid = S.uid;
  open(`<form id="delete-form"><h2>Eliminar mi cuenta</h2>
    <p>Esta acción es irreversible. Se eliminarán tu cuenta y tu perfil. Si hay más miembros, se conservarán sus productos y compras; si eres el único miembro, también se eliminará tu familia. Las referencias a tu cuenta en el historial compartido se desvincularán.</p>
    ${canChangePassword() ? passwordField('delete-password', 'Confirma tu contraseña', 'current-password') : '<p>Por seguridad, la eliminación de cuentas sin contraseña se gestiona por correo.</p>'}
    <label class="chk-row terms-check"><input id="delete-confirm" type="checkbox" required><span>Entiendo las consecuencias y quiero eliminar mi cuenta.</span></label>
    <p class="account-message" id="delete-message" role="alert"></p>
    ${canChangePassword() ? '<button class="btn del" id="delete-submit">Eliminar definitivamente</button>' : ''}
    <p class="legal-link">Si necesitas ayuda, <a href="mailto:hello@salvabarragan.com?subject=Solicitud%20de%20eliminaci%C3%B3n%20de%20cuenta%20Cestika">contacta con Cestika</a>.</p><button type="button" class="btn sec" id="delete-back">Cancelar</button></form>`, {lock:true});
  wirePasswords();
  $('#delete-back').onclick = back;
  const form = $('#delete-form');
  form.onsubmit = async e => {
    e.preventDefault(); const send = $('#delete-submit'), cancel = $('#delete-back'), error = $('#delete-message');
    if (!send || send.disabled || !$('#delete-confirm').checked || !$('#delete-password').value) return;
    send.disabled = cancel.disabled = true;
    try {
      await api.auth.deleteAccount(uid, $('#delete-password').value);
      for (const key of ['release-', 'guide-']) { try { window.localStorage.removeItem('cestika:' + key + uid); } catch {} }
      teardown(); showAuth('login', 'Tu cuenta ha sido eliminada.');
    } catch (e) { error.textContent = e.message; }
    finally { send.disabled = cancel.disabled = false; }
  };
}
function preference(key, value) {
  try {
    if (value === undefined) return window.localStorage.getItem('cestika:' + key);
    window.localStorage.setItem('cestika:' + key, value);
  } catch { if (value !== undefined) toast('No se pudo guardar en este dispositivo'); }
}

function showRelease(automatic = false) {
  const first = automatic && preference('guide-' + S.uid) !== GUIDE_VERSION;
  open(`<div class="release-head">${mark('symbol')}<span>${release.version}</span></div>
    <h2>Novedades de Cestika</h2>
    <ul class="release-notes">${release.changes.map(([title, detail]) =>
      `<li><b>${esc(title)}</b><p>${esc(detail)}</p></li>`).join('')}</ul>
    <button class="btn" id="release-ok">${first ? 'Ver tutorial' : 'Entendido'}</button>
    `, {lock:true});
  $('#release-ok').onclick = () => { if (automatic) preference('release-' + S.uid, release.id); return first ? guide() : automatic ? close(true) : settings(); };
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

// Práctica local: no crea datos reales ni contacta con Supabase.
function guide() {
  const demo = { name:'', stock:1, min:3, quantity:2 };
  
  const titles = ['Añade un producto', 'Configura la reposición automática', 'Haz la compra', 'Comprueba la despensa'];
  function step(i) {
    const controls = [
      `<p>Pulsa + para abrir el formulario de un producto de práctica.</p><button class="btn" id="demo-add">+ Añadir producto</button><form id="demo-form" hidden><label for="demo-name">Nombre del producto</label><input id="demo-name" placeholder="Ej. Leche" maxlength="80" required><label for="demo-stock">Cantidad que tienes</label><input id="demo-stock" type="number" min="1" max="98" value="1" required><label for="demo-location">Ubicación</label><select id="demo-location"><option>Despensa</option><option>Nevera</option></select><button class="btn" id="demo-save">Añadir</button></form>`,
      `<p>Tienes ${demo.stock} unidades de ${esc(demo.name)}. Pon un mínimo mayor que esa cantidad para que Cestika calcule lo que falta.</p><form id="demo-min-form"><label for="demo-min">Mínimo familiar deseado</label><input type="number" id="demo-min" min="${demo.stock+1}" max="99" value="${demo.stock+2 > 99 ? 99 : demo.stock+2}" required><button class="btn">Guardar mínimo</button></form>`,
      `<p>La lista ya tiene las unidades que faltan. Practica ajustando la cantidad y marca la compra con ✓ cuando esté completa.</p><div class="gd-demo"><div class="gd-item"><span class="gd-emo">🛒</span><div class="gd-info"><b>${esc(demo.name)}</b><span>Stock: ${demo.stock} · mínimo ${demo.min}</span></div><div class="step"><button id="demo-minus" aria-label="Menos">−</button><span id="demo-qty" aria-live="polite">${demo.quantity}</span><button id="demo-plus" aria-label="Más">+</button></div><button class="chk" id="demo-buy" aria-label="Marcar como comprado">✓</button></div></div><p id="demo-message" class="account-message" role="alert"></p>`,
      `<p>Has comprado ${demo.quantity} unidades. La despensa ahora tiene ${demo.stock+demo.quantity}. Si vuelves a bajar del mínimo, el producto aparecerá en la lista otra vez.</p><div class="gd-demo"><div class="gd-item"><span class="gd-emo">📦</span><div class="gd-info"><b>${esc(demo.name)}</b><span>En despensa · ${demo.stock+demo.quantity} unidades</span></div><span class="pill">Al día</span></div></div><p>En Familia puedes compartir el código de invitación, editar supermercados y ver el historial.</p><button class="btn" id="demo-finish">Empezar a usar Cestika</button>`
    ];
    open(`<div class="gd-head">${mark('symbol')}<span>Paso ${i+1} de 4</span><div class="gd-dots" aria-hidden="true">${titles.map((_,j)=>`<span class="${j<=i?'on':''}"></span>`).join('')}</div></div>
      <div class="gd-copy"><h2>${titles[i]}</h2><p class="tutorial-note">Modo práctica · sin cambios en tu familia</p></div><div class="tutorial-actions">${controls[i]}</div>`, {lock:true});
    if(i===0) {
      $('#demo-add').onclick = () => { $('#demo-form').hidden = false; $('#demo-add').hidden = true; $('#demo-name').focus(); };
      $('#demo-form').onsubmit = e => { e.preventDefault(); const n=$('#demo-name').value.trim(), qty=Number($('#demo-stock').value); if(!n || !Number.isInteger(qty) || qty < 1 || qty > 98) return; demo.name=n; demo.stock=qty; step(1); };
    }
    if(i===1) $('#demo-min-form').onsubmit = e => { e.preventDefault(); const n=Number($('#demo-min').value); if(!Number.isInteger(n) || n<=demo.stock || n>99) return; demo.min=n; demo.quantity=n-demo.stock; step(2); };
    if(i===2) {
      const adjust = delta => { demo.quantity=Math.max(1,Math.min(99,demo.quantity+delta)); $('#demo-qty').textContent=demo.quantity; $('#demo-message').textContent=''; };
      $('#demo-minus').onclick=()=>adjust(-1); $('#demo-plus').onclick=()=>adjust(1);
      $('#demo-buy').onclick=()=>{ if(demo.stock+demo.quantity<demo.min) { $('#demo-message').textContent='Aún faltan unidades para alcanzar el mínimo. Aumenta la cantidad.'; return; } step(3); };
    }
    if(i===3) $('#demo-finish').onclick=()=>{ preference('guide-'+S.uid,GUIDE_VERSION); close(true); };
  }
  step(0);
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
  if (e.target.id === 'new-store') return supermarketSheet();
  const vendor = e.target.closest('[data-store]'); if (vendor) return supermarketSheet(vendor.dataset.store);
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
  if (e.key === 'Tab') {
    const items = [...$('#sheet').querySelectorAll('button,input,select,textarea,a[href],[tabindex]')].filter(el=>!el.disabled && el.tabIndex>=0 && !el.closest('[hidden]'));
    if (!items.length) { e.preventDefault(); return; }
    const first=items[0], last=items[items.length-1];
    if(e.shiftKey && (document.activeElement===first || document.activeElement===$('#sheet'))) { e.preventDefault(); last.focus(); }
    else if(!e.shiftKey && document.activeElement===last) { e.preventDefault(); first.focus(); }
  }

});
const h1 = $('#ttl'); h1.insertAdjacentHTML('afterbegin', '<span class="sr">Cestika</span>');

// ---------- arranque ----------
if (!configured) {
  setNote('<div class="note">⚠️ Falta configurar <b>config.js</b> con la URL y la publishable key de Supabase.</div>');
} else {
  setLoading();
  api.auth.onChange(handleSession);
}


