import { initials } from "@/lib/shifts/board";

/** A person's photo in a circle, or the first letters of their name. `className` sets the size. */
export function Avatar({ url, name, className }: { url: string | null; name: string; className: string }) {
  return url ? (
    // eslint-disable-next-line @next/next/no-img-element -- already small, and only its owner may read it
    <img src={url} alt="" data-testid="avatar-photo" className={`shrink-0 rounded-full border border-line-strong object-cover ${className}`} />
  ) : (
    <span className={`flex shrink-0 items-center justify-center rounded-full bg-brand-subtle font-semibold text-brand-text ${className}`} aria-hidden>{initials(name)}</span>
  );
}
