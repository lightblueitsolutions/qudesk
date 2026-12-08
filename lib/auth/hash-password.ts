import "server-only";

import bcrypt from "bcryptjs";

/**
 * Hashes a password the way Supabase Auth stores it (bcrypt, cost 10), so an admin-set
 * password reaches the database only as a hash (D-0135). `$2b$` and `$2a$` are the same
 * algorithm for passwords under 72 bytes; `$2a$` is what Supabase Auth itself writes.
 */
export async function hashPassword(password: string): Promise<string> {
  const hash = await bcrypt.hash(password, 10);
  return hash.replace(/^\$2b\$/, "$2a$");
}
