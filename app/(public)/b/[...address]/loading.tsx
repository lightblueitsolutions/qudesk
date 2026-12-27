/** Shown at once on a slow phone line, until the page itself is there. */
export default function Loading() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 p-6" aria-busy="true">
      <p role="status" className="text-body text-ink-3">Loading…</p>
      {["w-2/3", "w-full", "w-full"].map((w, i) => <span key={i} className={`h-12 rounded-md bg-sunken ${w}`} aria-hidden />)}
    </main>
  );
}
