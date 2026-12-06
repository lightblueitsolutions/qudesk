/** A location's own number for print, grouped for reading ("+91 98470 12345"); other countries as stored. */
export function phoneText(e164: string): string {
  const m = /^\+(91)(\d{5})(\d{5})$/.exec(e164);
  return m ? `+${m[1]} ${m[2]} ${m[3]}` : e164;
}
