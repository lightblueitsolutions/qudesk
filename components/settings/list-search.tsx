import Link from "next/link";

/** The "which ones" choice of a list whose records are put out of use, not deleted. */
export const ACTIVE_OR_NOT = [{ id: "", label: "Active" }, { id: "inactive", label: "Inactive" }];

/** Search and the "which ones" choice of a Settings list (v8.1 §8.10). A plain form: it works before the page's script is there. */
export function ListSearch({ path, q, show, label, options }: { path: string; q: string; show: string; label: string; options: { id: string; label: string }[] }) {
  return (
    <form action={path} className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3" role="search">
      <div className="min-w-48 flex-1 tablet:max-w-72"><input type="search" name="q" defaultValue={q} maxLength={60} placeholder={label} aria-label={label} className="qd-input" /></div>
      <div className="w-36 shrink-0">
        <select name="show" defaultValue={show} className="qd-select" aria-label="Show">
          {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      </div>
      <button type="submit" className="qd-btn qd-btn--secondary">Show</button>
      {q || show ? <Link href={path} className="qd-btn qd-btn--ghost">Clear</Link> : null}
    </form>
  );
}
