"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { failWith } from "@/lib/server/fail";
import { rpc } from "@/lib/server/rpc";
import type { ActionState } from "./admin";

/**
 * Mark inactive, reactivate and delete for good (LBIT v4.1 §12.2, D-0147). "Mark inactive" is
 * each master's existing delete action; these cover the usage count, reactivation and the
 * permanent delete that is allowed only when no record names the master.
 */
const KINDS = ["hall", "counter", "provider", "tag", "pipeline", "role"] as const;
export type MasterKind = (typeof KINDS)[number];
const PATHS: Record<MasterKind, string> = {
  hall: "/settings/halls", counter: "/settings/counters", provider: "/settings/providers",
  tag: "/settings/tags", pipeline: "/settings/pipelines", role: "/settings/roles",
};
const kindOk = z.enum(KINDS);
const uuid = z.uuid();
const cidOf = (f: FormData) => {
  const v = uuid.safeParse(f.get("cid"));
  return v.success ? v.data : randomUUID();
};

export async function masterUsageAction(kind: MasterKind, id: string): Promise<{ records: number; active: boolean } | null> {
  if (!kindOk.safeParse(kind).success || !uuid.safeParse(id).success) return null;
  const r = await rpc<{ records: number; active: boolean }>("master_usage", { p_kind: kind, p_id: id });
  return r.ok ? { records: Number(r.data.records), active: r.data.active } : null;
}

async function run(fn: "delete_master" | "reactivate_master", kind: MasterKind, f: FormData): Promise<ActionState> {
  const id = String(f.get("id") ?? "");
  if (!kindOk.safeParse(kind).success || !uuid.safeParse(id).success) return failWith("not_found");
  const r = await rpc(fn, { p_client_event_id: cidOf(f), p_kind: kind, p_id: id });
  if (!r.ok) return failWith(r.code);
  revalidatePath(PATHS[kind]);
  return { ok: true, at: Date.now() };
}

export async function deleteMasterAction(kind: MasterKind, _: ActionState, f: FormData): Promise<ActionState> {
  return run("delete_master", kind, f);
}

export async function reactivateMasterAction(kind: MasterKind, _: ActionState, f: FormData): Promise<ActionState> {
  return run("reactivate_master", kind, f);
}
