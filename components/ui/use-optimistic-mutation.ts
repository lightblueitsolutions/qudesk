"use client";

import { useState, useTransition } from "react";
import { runOptimistic, type Answer, type OptimisticKind } from "@/lib/ui/optimistic";
import { toast } from "@/lib/ui/toast";

/** A small change shown at once and taken back if the server says no (v8.1 §25.5, D-0461). `server` is what the page last read. */
export function useOptimisticMutation<S>(kind: OptimisticKind, server: S) {
  const [own, setOwn] = useState<{ on: S; value: S } | null>(null); // forgotten as soon as the page brings newer data
  const [pending, start] = useTransition();
  const value = own && Object.is(own.on, server) ? own.value : server;
  const change = (after: S, send: () => Promise<Answer<S>>) => {
    const before = value;
    start(() => runOptimistic({ kind, before, after, set: (v) => setOwn({ on: server, value: v }), send,
      failed: (error) => toast(error, { tone: "bad", retry: () => change(after, send) }) }).then(() => {}));
  };
  return { value, pending, change };
}
