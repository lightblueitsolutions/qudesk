import { z } from "zod";

/**
 * The one password rule (07 §3.2): 8 to 72 characters with at least one letter and one
 * digit. 72 is bcrypt's limit, which Supabase Auth also enforces; a longer password would
 * be cut silently.
 */
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 72;
export const PASSWORD_RULE_TEXT = "Use 8 to 72 characters with at least one letter and one digit.";

export const PasswordRule = z
  .string()
  .min(PASSWORD_MIN)
  .refine((v) => new TextEncoder().encode(v).length <= PASSWORD_MAX)
  .refine((v) => /[A-Za-z]/.test(v) && /[0-9]/.test(v));
