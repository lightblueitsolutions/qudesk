"use client";

import { createContext, useContext, type ReactNode } from "react";

/** Whether one letter alone may do something for this person (My profile, D-0471). Control, arrow and Enter keys always work. */
const SingleKeys = createContext(true);
export function SingleKeysProvider({ on, children }: { on: boolean; children: ReactNode }) {
  return <SingleKeys.Provider value={on}>{children}</SingleKeys.Provider>;
}
export const useSingleKeys = () => useContext(SingleKeys);
