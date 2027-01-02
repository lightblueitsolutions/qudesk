"use client";

/** The "which ones" choice of a list, sent with the whole form as soon as it changes. Without script the form's own button sends it. */
export function ShowChoice({ show, options }: { show: string; options: { id: string; label: string }[] }) {
  return (
    <span className="qd-seg" role="radiogroup" aria-label="Show">
      {options.map((o) => (
        <label key={o.id}><input type="radio" name="show" value={o.id} defaultChecked={o.id === show} className="sr-only" onChange={(e) => e.currentTarget.form?.requestSubmit()} />{o.label}</label>
      ))}
    </span>
  );
}
