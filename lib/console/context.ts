import type { StaffEmail } from "@/lib/email/send";
import { messageFor } from "@/lib/server/errors";
import { t } from "./html";

/** A call the database refused, by its code. */
export class Refused extends Error {
  constructor(readonly code: string) { super(code); }
}

export interface Deps {
  /** Calls one of the database functions of the console. Throws Refused, or Unreachable when there is no answer. */
  rpc: <T>(fn: string, args: Record<string, unknown>, from: { ip: string; device: string }) => Promise<T>;
  sendEmail: (email: StaffEmail) => Promise<boolean>;
  /** Seals the authenticator's secret before it reaches the database. */
  secret: string;
  now: () => number;
  /** Runs after the answer has gone out. */
  later: (work: () => Promise<unknown>) => void;
  /** Asks for the new sign-in to be made ready now, not at the next minute. */
  newSignIn: () => void;
  wait: (ms: number) => Promise<unknown>;
}

export interface Me { admin: string; full_name: string; email: string; confirmed: boolean; product_id: string; backup_codes_left: number }

export interface Ctx {
  deps: Deps;
  method: "GET" | "POST";
  path: string;
  params: string[];
  query: URLSearchParams;
  form: FormData;
  nonce: string;
  session: string | null;
  step: string | null;
  me: Me | null;
  rpc: <T>(fn: string, args?: Record<string, unknown>) => Promise<T>;
  /** The same, with the live session as its first argument. */
  as: <T>(fn: string, args?: Record<string, unknown>) => Promise<T>;
}

export const field = (c: Ctx, name: string): string => {
  const v = c.form.get(name);
  return typeof v === "string" ? v : "";
};

const OWN: Record<string, string> = {
  console_code_needed: "Type a new code to confirm that it is you.",
};
export const textOf = (code: string) => OWN[code] ?? t(messageFor(code));
