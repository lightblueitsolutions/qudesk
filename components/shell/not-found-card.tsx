import Link from "next/link";

/** What stands in place of a page that does not exist (D-0312), with one way back. */
export function NotFoundCard() {
  return (
    <div data-testid="not-found">
      <h1>This page does not exist</h1>
      <p className="mt-2 text-ink-3">The address may be mistyped, or what it showed was removed.</p>
      <Link href="/" className="qd-btn qd-btn--primary qd-btn--lg mt-4 w-full">Go to your start page</Link>
    </div>
  );
}
