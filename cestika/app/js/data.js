// Capa de datos: toda la comunicación con Supabase pasa por aquí.
// La interfaz (app.js) no conoce tablas ni RPC, solo estas funciones.
import { supabase } from './supabase.js';

export class AppError extends Error {}

const MESSAGES = {
  'Invalid login credentials': 'Email o contraseña incorrectos.',
  'User already registered': 'Ya existe una cuenta con ese email.',
  'Email not confirmed': 'Confirma tu email antes de entrar.',
  'Failed to fetch': 'Sin conexión con el servidor.'
};

const ERROR_CODES = {
  over_email_send_rate_limit: 'Se ha alcanzado el límite temporal de correos. Espera antes de volver a intentarlo.',
  email_address_not_authorized: 'El registro por correo no está disponible para esta dirección en este momento.',
  over_request_rate_limit: 'Demasiados intentos. Espera antes de volver a intentarlo.',
  otp_expired: 'El enlace ha caducado. Solicita otro correo de recuperación.',
  weak_password: 'La contraseña debe cumplir los requisitos de seguridad (al menos 12 caracteres).'
};

function unwrap({ data, error }) {
  if (error) throw new AppError(ERROR_CODES[error.code] || MESSAGES[error.message] || error.message || 'Error inesperado.');
  return data;
}

// ---------- Autenticación ----------
export const auth = {
  async signUp(email, password, displayName) {
    const data = unwrap(await supabase.auth.signUp({
      email, password, options: { emailRedirectTo: new URL(".", document.baseURI).href, data: { display_name: displayName } }
    }));
    return { needsConfirmation: !data.session };
  },
  async signIn(email, password) {
    unwrap(await supabase.auth.signInWithPassword({ email, password }));
  },
  async requestRecovery(email) {
    unwrap(await supabase.auth.resetPasswordForEmail(email, { redirectTo: new URL('.', document.baseURI).href }));
  },
  async finishRecovery(expectedUserId, password) {
    if (password.length < 12) throw new AppError('La contraseña debe tener al menos 12 caracteres.');
    const { user } = unwrap(await supabase.auth.getUser());
    if (user?.id !== expectedUserId) throw new AppError('El enlace ya no es válido. Solicita otro.');
    unwrap(await supabase.auth.updateUser({ password }));
  },
  async deleteAccount(expectedUserId, password) {
    const { user } = unwrap(await supabase.auth.getUser());
    if (user?.id !== expectedUserId || !user.email || !password) throw new AppError('Confirma tu cuenta antes de eliminarla.');
    const fresh = unwrap(await supabase.auth.signInWithPassword({ email: user.email, password }));
    if (fresh.user?.id !== expectedUserId || !fresh.session) throw new AppError('Tu sesión ha cambiado.');
    const { user: active } = unwrap(await supabase.auth.getUser());
    if (active?.id !== expectedUserId) throw new AppError('Tu sesión ha cambiado.');
    const result = unwrap(await supabase.rpc('delete_my_account'));
    if (result !== 'deleted') throw new AppError('Tu cuenta tiene archivos o datos asociados que necesitan revisión. No hemos borrado nada. Solicita ayuda por correo para completar la eliminación sin afectar a otras personas.');
    // La cuenta ya no existe: aunque la revocación remota falle, intentar limpiar la sesión local.
    try { await supabase.auth.signOut({ scope: 'local' }); } catch { /* el token no recupera acceso a la familia eliminada */ }
  },
  async changePassword(expectedUserId, currentPassword, newPassword) {
    if (!currentPassword || newPassword.length < 12 || currentPassword === newPassword) {
      throw new AppError('Elige una contraseña nueva distinta, de al menos 12 caracteres.');
    }
    const { user } = unwrap(await supabase.auth.getUser());
    if (!user || user.id !== expectedUserId || !user.email) {
      throw new AppError('Tu sesión ha cambiado. Vuelve a iniciar sesión.');
    }
    // Verificar la contraseña actual renueva la autenticación sin enviar correos.
    const reauthenticated = unwrap(await supabase.auth.signInWithPassword({
      email: user.email, password: currentPassword
    }));
    if (reauthenticated.user?.id !== expectedUserId || !reauthenticated.session) {
      throw new AppError('Tu sesión ha cambiado. Vuelve a iniciar sesión.');
    }
    const { user: activeUser } = unwrap(await supabase.auth.getUser());
    if (activeUser?.id !== expectedUserId) throw new AppError('Tu sesión ha cambiado.');
    unwrap(await supabase.auth.updateUser({ password: newPassword }));
  },
  async signOut() {
    unwrap(await supabase.auth.signOut());
  },
  // Se difiere con setTimeout para no llamar a Supabase dentro del propio callback.
  onChange(cb) {
    const { data } = supabase.auth.onAuthStateChange((event, session) => setTimeout(() => cb(session, event), 0));
    return () => data.subscription.unsubscribe();
  }
};

// ---------- Perfil y pertenencia a familia ----------
export const getProfile = async uid =>
  unwrap(await supabase.from('profiles').select('*').eq('id', uid).maybeSingle());

export const updateProfile = async (uid, patch) =>
  unwrap(await supabase.from('profiles').update(patch).eq('id', uid));

export const getMembership = async uid =>
  unwrap(await supabase.from('family_members').select('family_id, role').eq('user_id', uid).maybeSingle());

// ---------- Lectura de datos de la familia (RLS limita todo a su familia) ----------
// Lecturas pequeñas y específicas: la app recarga solo lo que ha cambiado.
const q = {
  family: id => supabase.from('families').select('id, name, invite_code').eq('id', id).single(),
  members: id => supabase.from('family_members').select('user_id, role, profiles(display_name, avatar_emoji, color)').eq('family_id', id),
  products: id => supabase.from('product_overview').select('*').eq('family_id', id).order('name'),
  locations: id => supabase.from('storage_locations').select('id, name, description, position').eq('family_id', id).order('position').order('created_at'),
  supermarkets: id => supabase.from('supermarkets').select('id, name').eq('family_id', id).order('name'),
  history: id => supabase.from('purchase_history').select('*').eq('family_id', id).order('bought_at', { ascending: false }).limit(30),
  activity: id => supabase.from('activity_log').select('id, action, entity_name, payload, created_at, profiles(display_name)')
    .eq('family_id', id).order('created_at', { ascending: false }).limit(30)
};
export const load = async (kind, familyId) => unwrap(await q[kind](familyId));

// Carga completa: solo al entrar y para recuperarse de un error.
export async function loadFamily(familyId) {
  const kinds = Object.keys(q);
  const res = await Promise.all(kinds.map(k => q[k](familyId)));
  return Object.fromEntries(kinds.map((k, i) => [k, unwrap(res[i])]));
}

// ---------- Escrituras: todas van por funciones SQL que comprueban permisos ----------
const rpc = async (fn, args) => unwrap(await supabase.rpc(fn, args));
const productArgs = p => ({
  p_name: p.name, p_emoji: p.emoji, p_unit: p.unit, p_supermarket: p.supermarket, p_min: p.min
});

export const createFamily = name => rpc('create_family', { p_name: name });
export const joinFamily = code => rpc('join_family', { p_code: code });
export const createSupermarket = (familyId, name) => rpc('create_supermarket', { p_family: familyId, p_name: name });
export const updateSupermarket = (id, name) => rpc('update_supermarket', { p_store: id, p_name: name });
export const deleteSupermarket = id => rpc('delete_supermarket', { p_store: id });
export const regenerateInvite = familyId => rpc('regenerate_invite', { p_family: familyId });
export const createProduct = (familyId, p) =>
  rpc('create_product', { p_family: familyId, ...productArgs(p), p_stock: p.stock, p_location: p.location });
export const updateProduct = (id, p) => rpc('update_product', { p_product: id, ...productArgs(p), p_default_location: p.location ?? null });
export const deleteProduct = async (id, imagePath) => {
  await rpc('delete_product', { p_product: id });
  if (imagePath) removeImages([imagePath]);            // limpieza best-effort del archivo
};
export const addToList = (id, quantity) => rpc('add_to_list', { p_product: id, p_quantity: quantity });
export const removeFromList = id => rpc('remove_from_list', { p_product: id });
export const buyProduct = (id, quantity) => rpc('buy_product', { p_product: id, p_quantity: quantity });

// Existencias por ubicación: todas devuelven el estado del producto (total, lista, ubicaciones).
export const adjustStock = (id, locationId, delta) => rpc('adjust_stock', { p_product: id, p_location: locationId, p_delta: delta });
export const setStock = (id, locationId, qty) => rpc('set_stock', { p_product: id, p_location: locationId, p_qty: qty });
export const moveStock = (id, from, to, qty) => rpc('move_stock', { p_product: id, p_from: from, p_to: to, p_qty: qty });

// Ubicaciones
export const createLocation = (familyId, name, description) => rpc('create_location', { p_family: familyId, p_name: name, p_description: description || null });
export const updateLocation = (id, name, description) => rpc('update_location', { p_location: id, p_name: name, p_description: description || null });
export const reorderLocations = (familyId, ids) => rpc('reorder_locations', { p_family: familyId, p_ids: ids });
export const deleteLocation = (id, moveTo) => rpc('delete_location', { p_location: id, p_move_to: moveTo || null });

// ---------- Fotografías (Supabase Storage, bucket privado) ----------
const BUCKET = 'product-images';
export async function uploadProductImage(familyId, productId, blob) {
  const ext = blob.type === 'image/jpeg' ? 'jpg' : 'webp';
  const path = `${familyId}/${productId}-${Date.now().toString(36)}.${ext}`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: blob.type, cacheControl: '31536000' });
  if (error) throw new AppError('No se pudo subir la foto.');
  try {
    const old = await rpc('set_product_image', { p_product: productId, p_path: path });
    if (old) removeImages([old]);
  } catch (e) { removeImages([path]); throw e; }
  return path;
}
export async function clearProductImage(productId) {
  const old = await rpc('set_product_image', { p_product: productId, p_path: null });
  if (old) removeImages([old]);
}
function removeImages(paths) { supabase.storage.from(BUCKET).remove(paths).catch(() => {}); }
// URLs firmadas de 1 hora: el bucket nunca es público.
export async function signedUrls(paths, seconds = 3600) {
  if (!paths.length) return {};
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrls(paths, seconds);
  if (error) throw new AppError('No se pudieron cargar las fotos.');
  return Object.fromEntries(data.filter(d => d.signedUrl).map(d => [d.path, d.signedUrl]));
}

// ---------- Tiempo real ----------
const REALTIME_TABLES = [
  'profiles', 'families', 'family_members', 'products', 'pantry_items', 'storage_locations',
  'shopping_list_items', 'supermarkets', 'purchase_history', 'activity_log'
];

// RLS filtra qué eventos recibe cada miembro. Cada evento llega con su tabla y su contenido
// para que la app actualice solo lo necesario (onEvent(table, payload)).
export function subscribeFamily(familyId, onEvent) {
  const channel = supabase.channel(`familia-${familyId}`);
  REALTIME_TABLES.forEach(table =>
    channel.on('postgres_changes', { event: '*', schema: 'public', table }, payload => onEvent(table, payload))
  );
  channel.subscribe(status => {
    if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') console.warn('Realtime:', status);
    if (status === 'SUBSCRIBED') onEvent('_subscribed', null);   // tras reconectar, la app resincroniza
  });
  return () => supabase.removeChannel(channel);
}

