import "server-only";

import { createT } from "@/lib/labels/format";
import { labelsFrom } from "@/lib/context/shell";
import { supabaseAnon, supabaseAs } from "@/lib/supabase/server";
import { messageFor } from "@/lib/server/errors";
import { sessionIdOf } from "@/lib/auth/session-check";
import { textResult, type Server } from "./protocol";
import { runTool, toolDescriptors, Refused, type ToolContext } from "./tools";

/** The token is not (or no longer) good: the AI app must sign in again (HTTP 401). */
export class NeedsSignIn extends Error {}

const INSTRUCTIONS = "QuDesk runs the flow of people through walk-in branches. Tools act as the signed-in user, " +
  "with exactly their role's permissions; everything is recorded under their name. Names and mobile numbers of the " +
  "people being served are never shared: refer to them by token number or booking reference. Call my_access first.";

function claimsOf(token: string): { sub?: string; client_id?: string } {
  try {
    return JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as { sub?: string; client_id?: string };
  } catch {
    return {};
  }
}

/**
 * Builds the MCP server for one request, from the AI app's bearer token. The token must be
 * valid (checked by Supabase Auth) and issued to an AI app (`client_id`); a normal browser
 * session token is refused here. The database's AI gate decides the rest (D-0212).
 */
export async function serverFor(token: string, version: string): Promise<Server> {
  const { data, error } = await supabaseAnon().auth.getUser(token);
  const claims = claimsOf(token);
  if (error || !data.user || claims.sub !== data.user.id || !claims.client_id || !sessionIdOf(token)) throw new NeedsSignIn();
  const db = supabaseAs(token);
  const { data: shell, error: shellError } = await db.rpc("app_shell_context", { p_location_id: null });
  const s = shell as { kind?: string; labels?: Record<string, [string, string]>; entity?: { location_word: string; location_word_plural: string };
    locations?: { id: string; code: string; name: string; time_zone: string; day_start_hour: number }[]; location_id?: string | null } | null;
  if (shellError || !s || s.kind !== "tenant") throw new NeedsSignIn();
  const labels = labelsFrom(s.labels, s.labels?.location || !s.entity ? undefined : [s.entity.location_word, s.entity.location_word_plural]);
  const t = createT(labels);
  const ctx: ToolContext = { db, t, locations: s.locations ?? [], currentLocationId: s.location_id ?? null };

  return {
    name: "QuDesk", version, instructions: INSTRUCTIONS,
    listTools: async () => toolDescriptors(t),
    callTool: async (name, args) => {
      const begin = await db.rpc("ai_tool_begin");
      if (begin.error) {
        const code = /^QD:([a-z_]+)/.exec(begin.error.message ?? "")?.[1] ?? "unexpected";
        if (code === "ai_access_ended" || code === "not_signed_in" || code === "session_ended") throw new NeedsSignIn();
        return textResult(t(messageFor(code)), undefined, true);
      }
      let out;
      try {
        out = await runTool(ctx, name, args);
      } catch (e) {
        if (e instanceof Refused) throw new NeedsSignIn();
        throw e;
      }
      await db.rpc("ai_tool_log", {
        p_tool: name, p_action: out.action.slice(0, 200), p_changed: out.changed, p_result: out.refused ? "refused" : "done",
        p_record_type: out.recordType ?? null, p_record_id: out.recordId ?? null, p_link: out.link ?? null,
      });
      return out.result;
    },
  };
}
