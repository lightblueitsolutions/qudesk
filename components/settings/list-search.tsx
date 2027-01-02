import { Search } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

/** The "which ones" choice of a list whose records are put out of use, not deleted. */
export const ACTIVE_OR_NOT = [{ id: "", label: "Active" }, { id: "inactive", label: "Inactive" }];

/**
 * Search and the "which ones" choice of a Settings list (v8.1 §8.10), in one line over the list, with what adds to it at
 * the end. A plain form and plain links: they work before the page's script is there.
 */
export function ListSearch({ path, q, show, label, options, add }: { path: string; q: string; show: string; label: string; options: { id: string; label: string }[]; add?: ReactNode }) {
  const href = (id: string) => { const p = new URLSearchParams({ ...(q ? { q } : {}), ...(id ? { show: id } : {}) }).toString(); return p ? `${path}?${p}` : path; };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <form action={path} className="flex min-w-60 flex-1 items-center gap-2 tablet:max-w-96" role="search">
        {show ? <input type="hidden" name="show" value={show} /> : null}
        <span className="qd-find flex-1"><Search size={16} aria-hidden /><input type="search" name="q" defaultValue={q} maxLength={60} placeholder={label} aria-label={label} className="qd-input" /></span>
        <button type="submit" className="qd-btn qd-btn--secondary">Search</button>
      </form>
      <nav className="qd-seg" aria-label="Show">
        {options.map((o) => <Link key={o.id} href={href(o.id)} aria-current={o.id === show ? "page" : undefined}>{o.label}</Link>)}
      </nav>
      {q ? <Link href={path} className="qd-btn qd-btn--ghost">Clear</Link> : null}
      {add ? <div className="ml-auto">{add}</div> : null}
    </div>
  );
}
