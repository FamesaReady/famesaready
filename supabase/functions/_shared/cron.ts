// Who may run the scheduled tasks. Kept apart from the function so it can be tested offline.
import { timingSafeEqual } from "./stripe-signature.ts";

/**
 * True when the x-cron-secret header is right. Two ways to be right:
 * 1. it equals the CRON_SECRET function secret, when one is set; or
 * 2. it is the secret the database made for its own schedule (checked by cron_secret_ok()).
 * The database is only asked when the header looks like one of its secrets, so a stranger
 * calling the function with no header or a short guess costs nothing.
 */
export async function cronAuthorized(
  given: string,
  envSecret: string | undefined,
  // deno-lint-ignore no-explicit-any
  rpc: (fn: string, args?: Record<string, unknown>) => Promise<any>,
): Promise<boolean> {
  if (!given) return false;
  if (envSecret && timingSafeEqual(given, envSecret)) return true;
  if (!/^[0-9a-f]{64}$/.test(given)) return false;
  try {
    return (await rpc("cron_secret_ok", { p_secret: given })) === true;
  } catch (e) {
    console.error("send-emails: could not check the schedule secret:", e);
    return false;
  }
}
