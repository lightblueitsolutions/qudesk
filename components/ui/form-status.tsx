import type { ActionState } from "@/app/actions/admin";

/** One line under a form: the error, or "Saved" after a successful save. */
export function FormStatus({ state, savedText = "Saved." }: { state: ActionState; savedText?: string }) {
  if (state.error) return <p className="text-small text-bad" role="alert">{state.error}</p>;
  if (state.ok) return <p className="text-small text-ok" role="status">{savedText}</p>;
  return null;
}
