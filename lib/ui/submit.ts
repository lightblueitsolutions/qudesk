import { startTransition, type FormEvent } from "react";

/** Sends a form by hand. React empties a form after its action answers, also when the save was refused; this way what was typed stays. */
export const keepTyped = (run: (f: FormData) => void) => (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  const f = new FormData(e.currentTarget);
  startTransition(() => run(f));
};
