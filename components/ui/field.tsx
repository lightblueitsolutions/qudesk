import type { InputHTMLAttributes, ReactNode } from "react";

/** Design-system form field: label, control, help or error line. */
export function Field({ label, help, error, children }: { label: string; help?: ReactNode; error?: string; children: ReactNode }) {
  return (
    <label className={`qd-field${error ? " qd-field--error" : ""}`}>
      <span className="qd-label">{label}</span>
      {children}
      {error ? <span className="qd-help" role="alert">{error}</span> : help ? <span className="qd-help">{help}</span> : null}
    </label>
  );
}

export function TextInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`qd-input ${props.className ?? ""}`} />;
}
