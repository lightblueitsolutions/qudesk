import { readStep } from "./codes";
import { field, Refused, textOf, type Ctx } from "./context";

export const WRONG = "Sign-in details incorrect";
export const CLOSED = "Too many wrong tries. Sign-in is closed for 30 minutes.";
type Asked = { locked?: boolean; try: number; totp_enc: string; last_step: number; password_hash: string };

/** Asks the database to judge the typed code; an error text, or null when it was right. `extra` must be right as well. */
export async function judgeStep(c: Ctx, typed: string, extra?: (asked: Asked) => Promise<boolean>): Promise<string | null> {
  const asked = await c.as<Asked>("console_confirm_try");
  if (asked.locked) return CLOSED;
  const good = extra ? await extra(asked) : true;
  const step = good ? readStep(c, typed, asked) : { p_step: null, p_backup_hash: null };
  const right = await c.as<boolean>("console_confirm_done", { p_try: asked.try, ...step });
  if (right && c.me) c.me = { ...c.me, confirmed: true };
  return right ? null : extra ? "The password or the code is not right." : "That code is not right. Wait for the next one and type it.";
}

/** Runs one change, after a fresh second step when it is due (D-0365). Answers what went wrong, or null. */
export async function change(c: Ctx, work: () => Promise<unknown>): Promise<string | null> {
  try {
    if (!c.me!.confirmed) {
      const typed = field(c, "step_code");
      const wrong = typed.trim() ? await judgeStep(c, typed) : textOf("console_code_needed");
      if (wrong) return wrong;
    }
    await work();
    return null;
  } catch (e) {
    if (!(e instanceof Refused) || e.code === "console_signed_out") throw e;
    if (e.code === "console_code_needed" && c.me) c.me = { ...c.me, confirmed: false };
    return textOf(e.code);
  }
}
