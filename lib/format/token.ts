/** A {token} number made without internet, as private.token_text writes it: at least so many digits (D-0384). */
export function tokenText(prefix: string | null, n: number, digits = 3): string {
  return `${prefix ? `${prefix}-` : ""}${String(n).padStart(digits, "0")}`;
}

/** Whether what somebody typed means this {token}: "7", "007" and "L-007" all do; another letter means another {token}. */
export function isToken(typed: string, token: { token: string; token_number: number }): boolean {
  const x = typed.trim().toUpperCase();
  if (x === token.token.toUpperCase()) return true;
  const typedAs = x.match(/^(?:([A-Z]+)-?)?0*([1-9]\d*)$/);
  return !!typedAs && Number(typedAs[2]) === token.token_number && (!typedAs[1] || token.token.toUpperCase().startsWith(`${typedAs[1]}-`));
}
