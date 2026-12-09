// Tiny assertions so the tests run offline (no jsr:/npm: downloads needed).
function show(v: unknown): string {
  try { return typeof v === "string" ? JSON.stringify(v) : JSON.stringify(v, null, 1); } catch { return String(v); }
}
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a as object).sort(), kb = Object.keys(b as object).sort();
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}
export function assertEquals(actual: unknown, expected: unknown, msg?: string): void {
  if (!same(actual, expected)) {
    throw new Error(`${msg ? msg + "\n" : ""}expected: ${show(expected)}\n  actual: ${show(actual)}`);
  }
}
export function assert(cond: unknown, msg = "assertion failed"): asserts cond {
  if (!cond) throw new Error(msg);
}
export function assertIncludes(haystack: string, needle: string, msg?: string): void {
  if (!haystack.includes(needle)) throw new Error(`${msg ? msg + "\n" : ""}expected to find ${show(needle)} in:\n${haystack.slice(0, 1500)}`);
}
export function assertNotIncludes(haystack: string, needle: string, msg?: string): void {
  if (haystack.includes(needle)) throw new Error(`${msg ? msg + "\n" : ""}did not expect ${show(needle)}`);
}
export async function assertRejects(fn: () => Promise<unknown>, pattern?: RegExp): Promise<void> {
  try { await fn(); } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    if (pattern && !pattern.test(m)) throw new Error(`rejected with ${show(m)}, expected ${pattern}`);
    return;
  }
  throw new Error("expected the call to reject");
}
