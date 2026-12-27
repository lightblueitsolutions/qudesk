/** Short messages over the page (v8.1 §25.8, D-0461). They never move what is under them. */
export interface Toast { id: number; text: string; tone: "ok" | "bad"; retry?: () => void }

let toasts: readonly Toast[] = [];
let next = 1;
const listeners = new Set<() => void>();
const set = (t: readonly Toast[]) => { toasts = t; listeners.forEach((l) => l()); };

export function toast(text: string, opts: { tone?: Toast["tone"]; retry?: () => void } = {}): number {
  const id = next++;
  set([...toasts, { id, text, tone: opts.tone ?? "ok", retry: opts.retry }].slice(-3));
  return id;
}
export const dismissToast = (id: number) => { if (toasts.some((t) => t.id === id)) set(toasts.filter((t) => t.id !== id)); };
export const readToasts = () => toasts;
export const watchToasts = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
