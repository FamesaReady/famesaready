import { assertEquals } from "./assert.ts";
import { cronAuthorized } from "../_shared/cron.ts";

const DB_SECRET = "a".repeat(64);
function db() {
  const calls: string[] = [];
  // deno-lint-ignore no-explicit-any
  const rpc = (fn: string, args?: Record<string, unknown>): Promise<any> => {
    calls.push(fn);
    return Promise.resolve(fn === "cron_secret_ok" && args?.p_secret === DB_SECRET);
  };
  return { rpc, calls };
}

Deno.test("schedule: no header, a short guess and a wrong secret are refused without asking the database", async () => {
  const d = db();
  assertEquals(await cronAuthorized("", undefined, d.rpc), false);
  assertEquals(await cronAuthorized("guess", undefined, d.rpc), false);
  assertEquals(await cronAuthorized("x".repeat(64), "typed-secret", d.rpc), false);   // right length, not a database secret
  assertEquals(d.calls.length, 0);
});

Deno.test("schedule: the database's own secret is accepted, a wrong one of the same shape is not", async () => {
  const d = db();
  assertEquals(await cronAuthorized(DB_SECRET, undefined, d.rpc), true);
  assertEquals(await cronAuthorized("b".repeat(64), undefined, d.rpc), false);
  assertEquals(d.calls, ["cron_secret_ok", "cron_secret_ok"]);
});

Deno.test("schedule: a CRON_SECRET set on the function still works, and a database error refuses", async () => {
  const d = db();
  assertEquals(await cronAuthorized("typed-secret", "typed-secret", d.rpc), true);
  assertEquals(d.calls.length, 0);
  const broken = () => Promise.reject(new Error("database down"));
  assertEquals(await cronAuthorized(DB_SECRET, undefined, broken), false);
});
