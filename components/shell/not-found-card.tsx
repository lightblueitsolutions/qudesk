import Link from "next/link";

/** What stands in place of a page that does not exist (D-0312), with one way back. */
export function NotFoundCard() {
  return (
    <div data-testid="not-found">
      <h1 className="font-display text-h1 text-ink">This page does not exist</h1>
      <p className="mt-2 text-body text-ink-2">The address may be mistyped, or what it showed was removed.</p>
      <Link href="/" className="qd-btn qd-btn--secondary mt-4">Go to your start page</Link>
    </div>
  );
}
