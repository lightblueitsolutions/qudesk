import "server-only";

import { cache } from "react";
import type { DeskLists } from "@/components/onward/desk-extras";
import type { DeskView } from "@/components/arrival/front-desk";
import type { CounterView, HallView } from "@/components/calling/types";
import type { PipelineView } from "@/components/onward/pipeline-screen";
import type { TouchpointView } from "@/components/onward/touchpoint-screen";
import type { DisplayHealthRow } from "@/components/tv/health-chip";
import { rpc, type RpcResult } from "@/lib/server/rpc";
import type { MyCounter } from "@/lib/calling/data";

type Part<T> = { ok: true; data: T } | { ok: false; code: string };

export interface Workspace {
  counter: MyCounter | null;
  health?: Part<{ displays: DisplayHealthRow[] }>;
  halls?: { id: string; name: string | null }[];
  hall_view?: Part<HallView>;
  view?: Part<DeskView | CounterView | TouchpointView | PipelineView>;
  lists?: Part<DeskLists>;
  pipes?: Part<PipelineView>;
}

/**
 * Everything one counter workspace shows, in one call (`workspace_view`, v6 §13.3 C5): the
 * page then reads in two waves (the shell, then this). Cached per request, so the page
 * title and the page share the call.
 */
export const loadWorkspace = cache(async (locationId: string, counterId: string, hallId: string | null): Promise<RpcResult<Workspace>> =>
  rpc<Workspace>("workspace_view", { p_location_id: locationId, p_counter_id: counterId, p_hall_id: hallId }));
