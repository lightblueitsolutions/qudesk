import "server-only";

import { setTimeout as sleep } from "node:timers/promises";
import { isStolen } from "@/lib/auth/stolen-password";
import { sendStaffEmail } from "@/lib/email/send";
import { kickJob } from "@/lib/jobs/auth";
import { isTrouble, Unreachable } from "@/lib/server/trouble";
import { serverRpcSecret, supabaseAnon } from "@/lib/supabase/server";
import { Refused, type Deps } from "./context";

/**
 * The console calls the database with the key that can read nothing, plus the server's own
 * secret (D-0363). The visitor's address and browser go along for the console's log.
 */
export const consoleRpc: Deps["rpc"] = async <T>(fn: string, args: Record<string, unknown>, from: { ip: string; device: string }) => {
  const { data, error, status } = await supabaseAnon().rpc(fn, { p_secret: serverRpcSecret(), ...args })
    .setHeader("x-qd-ip", from.ip).setHeader("x-qd-device", from.device.replace(/[^\x20-\x7e]/g, "?"));
  if (!error) return data as T;
  if (isTrouble(error, status)) throw new Unreachable();
  const code = /^QD:([a-z_]+)/.exec(error.message ?? "")?.[1];
  if (code) throw new Refused(code);
  throw new Error(`[console] ${fn} failed code=${error.code}`);
};

export const consoleEmail: Deps["sendEmail"] = async (email) => {
  const sent = await sendStaffEmail(email).catch(() => ({ ok: false as const, status: 0, error: "no_answer" }));
  if (!sent.ok) console.error(`[console] email failed status=${sent.status} error=${sent.error}`);
  return sent.ok;
};

export const liveDeps = (later: Deps["later"]): Deps =>
  ({ rpc: consoleRpc, sendEmail: consoleEmail, secret: serverRpcSecret(), now: () => Date.now(), later, newSignIn: () => kickJob("/api/jobs/provision"), wait: (ms) => sleep(ms), stolen: isStolen });
