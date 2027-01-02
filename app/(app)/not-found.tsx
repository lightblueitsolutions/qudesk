import { NotFoundCard } from "@/components/shell/not-found-card";

/** A record or report that does not exist: the menu stays beside it. */
export default function NotFound() {
  return (
    <main className="flex h-dvh min-w-0 flex-col items-center justify-center bg-page p-6">
      <div className="w-full max-w-100 rounded-dialog border border-line bg-surface p-6"><NotFoundCard /></div>
    </main>
  );
}
