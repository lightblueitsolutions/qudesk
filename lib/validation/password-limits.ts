/**
 * The one password rule's limits (07 §3.2): 8 to 72 characters with at least one letter and
 * one digit. 72 is bcrypt's limit, which Supabase Auth also enforces. Kept apart from the Zod
 * rule so the browser can show the limits without loading Zod (v6 §13.3 C11).
 */
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 72;
export const PASSWORD_RULE_TEXT = "Use 8 to 72 characters with at least one letter and one digit.";
