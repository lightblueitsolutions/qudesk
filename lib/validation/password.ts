import { z } from "zod";
import { PASSWORD_MAX, PASSWORD_MIN } from "./password-limits";

export { PASSWORD_MAX, PASSWORD_MIN, PASSWORD_RULE_TEXT } from "./password-limits";

/** The one password rule (07 §3.2), checked on the server. Limits in `password-limits.ts`. */
export const PasswordRule = z
  .string()
  .min(PASSWORD_MIN)
  .refine((v) => new TextEncoder().encode(v).length <= PASSWORD_MAX)
  .refine((v) => /[A-Za-z]/.test(v) && /[0-9]/.test(v));
