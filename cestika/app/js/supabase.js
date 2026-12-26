// Conexión única a Supabase. Solo este archivo conoce el cliente.
import { createClient } from './supabase-client.js';
import * as config from '../config.js';
const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } = config;

export const configured =
  !SUPABASE_URL.includes('TU-PROYECTO') && !SUPABASE_PUBLISHABLE_KEY.startsWith('TU_');

// Solo acceso por correo y contraseña. La confirmación del correo no inicia sesión.
if (/(?:^#|&)(?:access_token|refresh_token|id_token)=/.test(location.hash)) {
  history.replaceState(history.state, '', location.pathname + location.search);
}
export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
});
