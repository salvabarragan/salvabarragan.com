// Configuración pública de Supabase.
// La publishable key es pública por diseño: la seguridad real la aplica RLS en PostgreSQL.
// NUNCA pongas aquí la service_role key ni ninguna clave secreta.
export const SUPABASE_URL = 'https://bmwbfwpeonpfeqrtifdr.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_9r613Q52O2tc801mvzwP3A_YoC76szc';

// Activa este botón solo después de configurar Google OAuth en Supabase y probar el flujo.
export const GOOGLE_AUTH_ENABLED = false;
