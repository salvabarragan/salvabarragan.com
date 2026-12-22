// Conexión única a Supabase. Solo este archivo conoce el cliente.
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';
import * as config from '../config.js';
const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } = config;

export const googleAuthEnabled = config.GOOGLE_AUTH_ENABLED === true;

export const configured =
  !SUPABASE_URL.includes('TU-PROYECTO') && !SUPABASE_PUBLISHABLE_KEY.startsWith('TU_');

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
});
