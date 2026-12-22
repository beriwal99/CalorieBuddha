import { createClient } from "@supabase/supabase-js";

export const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
export const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
export const supabaseConfigured = Boolean(supabaseUrl && supabaseKey);
export const supabaseRequested = Boolean(supabaseUrl || supabaseKey);

let browserClient: ReturnType<typeof createClient> | undefined;

export function createBrowserSupabase() {
  if (!supabaseUrl || !supabaseKey) throw new Error("Supabase is not configured.");
  return browserClient ??= createClient(supabaseUrl, supabaseKey);
}

export function createRequestSupabase(token: string) {
  if (!supabaseUrl || !supabaseKey) throw new Error("Supabase is not configured.");
  return createClient(supabaseUrl, supabaseKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
}
