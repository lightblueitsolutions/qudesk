/** A {token} number made without internet, as private.token_text writes it: at least so many digits (D-0384). */
export function tokenText(prefix: string | null, n: number, digits = 3): string {
  return `${prefix ? `${prefix}-` : ""}${String(n).padStart(digits, "0")}`;
}

/** Whether what somebody typed means this {token}: "7", "007" and "L-007" all do. */
export function isToken(typed: string, token: { token: string; token_number: number }): boolean {
  const x = typed.trim().toUpperCase();
  return x === token.token.toUpperCase() || /^(?:[A-Z]+-?)?0*[1-9]\d*$/.test(x) && Number(x.replace(/^\D+/, "")) === token.token_number;
}
