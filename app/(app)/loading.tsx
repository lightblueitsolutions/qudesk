/** Shown the moment a link is clicked, while the next page's data loads (07 §4.4). Calm placeholders, no shimmer. */
export default function Loading() {
  return (
    <div className="flex h-dvh min-w-0 flex-col" aria-busy="true">
      <div className="h-top shrink-0 border-b border-line bg-surface" />
      <div className="flex flex-1 flex-col gap-4 p-6">
        <div className="h-24 rounded-panel border border-line bg-surface" />
        <div className="flex-1 rounded-panel border border-line bg-surface" />
      </div>
    </div>
  );
}
