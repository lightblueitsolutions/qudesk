/**
 * Username rule (LBIT v4.1 §5.1, D-0142): lower-case letters, digits, dot, hyphen and
 * underscore; 3 to 30 characters; starts and ends with a letter or digit; at least one letter, so a mobile
 * number is never a username (D-0283). No comma, no
 * spaces. The database holds the same rule in `private.username_ok`, and a unit test keeps
 * the two in step.
 */
export const USERNAME_RE = /^(?=.*[a-z])[a-z0-9]([a-z0-9._-]{1,28})[a-z0-9]$/;

/** The same rule for an HTML `pattern` attribute (anchored by the browser). */
export const USERNAME_PATTERN = "(?=.*[a-z])[a-z0-9][a-z0-9._\\-]{1,28}[a-z0-9]";

export const USERNAME_HELP = "3 to 30 lower-case letters, digits, dots, hyphens or underscores, starting and ending with a letter or digit, with at least one letter.";

/** Lower-cases and trims, the way every check, lookup and save sees a username. */
export function normaliseUsername(v: unknown): string {
  return String(v ?? "").trim().toLowerCase();
}

export function isValidUsername(v: string): boolean {
  return USERNAME_RE.test(v);
}
