// Service-role database client and small HTTP helpers for the edge functions.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

let client: SupabaseClient | null = null;

/** The server key: a secret key (sb_secret_...) on current projects, the service_role key on older ones. */
export function serverKey(env: (name: string) => string | undefined = (n) => Deno.env.get(n)): string | undefined {
  try {
    const keys = JSON.parse(env("SUPABASE_SECRET_KEYS") || "{}");
    const first = keys.default ?? Object.values(keys)[0];
    if (typeof first === "string" && first) return first;
  } catch { /* not JSON: fall through to the older variable */ }
  return env("SUPABASE_SERVICE_ROLE_KEY") || undefined;
}

/** The server-side database client. It bypasses row level security, so it never leaves the server. */
export function db(): SupabaseClient {
  if (!client) {
    const url = Deno.env.get("SUPABASE_URL");
    const key = serverKey();
    if (!url || !key) throw new Error("SUPABASE_URL and a server key (SUPABASE_SECRET_KEYS or SUPABASE_SERVICE_ROLE_KEY) must be set");
    client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  return client;
}

/** Calls a database function and throws on a transport or database error. */
// deno-lint-ignore no-explicit-any
export async function rpc<T = any>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await db().rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}

export function corsHeaders(): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": Deno.env.get("SITE_ORIGIN") || "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

export function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra },
  });
}
