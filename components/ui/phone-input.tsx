/**
 * Phone field (07 §3.10, D-0013): the country code is always shown and saved; the number
 * is stored in E.164. Pre-filled from the organisation's country code.
 */
export function PhoneInput({ defaultValue, defaultCode }: { defaultValue?: string | null; defaultCode: string }) {
  const m = defaultValue ? /^(\+\d{1,3})(\d{6,14})$/.exec(defaultValue) : null;
  // Split known codes by the organisation default first; otherwise keep the whole number.
  const code = defaultValue?.startsWith(defaultCode) ? defaultCode : m?.[1] ?? defaultCode;
  const rest = defaultValue ? defaultValue.slice(code.length) : "";
  return (
    <span className="flex gap-2">
      <input name="phone_cc" defaultValue={code} className="qd-input figures w-20" aria-label="Country code" pattern="\+[0-9]{1,4}" />
      <input name="phone" defaultValue={rest} className="qd-input figures" inputMode="tel" aria-label="Number" maxLength={15} />
    </span>
  );
}
