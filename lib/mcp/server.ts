import "server-only";

import { captureMessage } from "@sentry/nextjs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createT, GENERIC_LABELS } from "@/lib/labels/format";
import { labelsFrom } from "@/lib/context/shell";
import { supabaseAnon, supabaseAs } from "@/lib/supabase/server";
import { messageFor } from "@/lib/server/errors";
import { sessionIdOf } from "@/lib/auth/session-check";
import { textResult, type Server } from "./protocol";
import { runTool, toolDescriptors, Refused, type ToolContext } from "./tools";

const TRY_AGAIN = "QuDesk could not answer that just now. Try again.";
const ENDED = new Set(["ai_access_ended", "not_signed_in", "session_ended"]);
const codeOf = (error: { message?: string }) => /^QD:([a-z_]+)/.exec(error.message ?? "")?.[1] ?? "unexpected";

/** Something that should not happen, for Sentry. Never a token, an argument or an answer. */
export function report(what: string) {
  console.error(`[connect-ai] ${what}`);
  captureMessage(`connect-ai: ${what}`, "error");
}

/** §22.7: a refused call leaves a line too. The database finds out whose it was and why, and keeps it to one in ten minutes. */
export async function recordRefusal(token: string) {
  const { error } = await supabaseAs(token).rpc("ai_refused");
  // PGRST3xx: the token is a forgery or has run out, so there is nobody to record it for.
  if (error && !/^PGRST3/.test(error.code ?? "")) report(`ai_refused: ${error.code ?? "?"}`);
}

/** One request against the limits of the person and the organisation. Text when it is one too many. */
async function countOne(db: SupabaseClient, token: string): Promise<string | null> {
  const { error } = await db.rpc("ai_tool_begin");
  if (!error) return null;
  const code = codeOf(error);
  if (ENDED.has(code) || /^PGRST3/.test(error.code ?? "")) throw new NeedsSignIn();
  if (code !== "ai_rate_limited") throw new Error(`ai_tool_begin: ${error.code || "no answer"}`);
  await recordRefusal(token);
  return messageFor(code);
}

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
  // No answer from the sign-in service is trouble, not a sign-out (D-0288): the app tries again and stays connected.
  if (error && (!error.status || error.status >= 500 || error.status === 429)) throw new Error(`sign-in service: ${error.status ?? "no answer"}`);
  if (error || !data.user || claims.sub !== data.user.id || !claims.client_id || !sessionIdOf(token)) throw new NeedsSignIn();
  const db = supabaseAs(token);
  // Every request counts once, before anything is looked up, so an app in a loop costs next to nothing.
  const over = await countOne(db, token);
  if (over) return { name: "QuDesk", version, instructions: INSTRUCTIONS, begin: async () => over,
    listTools: async () => toolDescriptors(createT(GENERIC_LABELS)), callTool: async () => textResult(over, undefined, true) };
  const { data: shell, error: shellError } = await db.rpc("app_shell_context", { p_location_id: null });
  const s = shell as { kind?: string; labels?: Record<string, [string, string]>; entity?: { location_word: string; location_word_plural: string };
    locations?: { id: string; code: string; name: string; time_zone: string; day_start_hour: number }[]; location_id?: string | null } | null;
  if (shellError && !ENDED.has(codeOf(shellError)) && !/^PGRST3/.test(shellError.code ?? "")) throw new Error(`app_shell_context: ${shellError.code ?? "?"}`);
  if (shellError || !s || s.kind !== "tenant") throw new NeedsSignIn();
  const labels = labelsFrom(s.labels, s.labels?.location || !s.entity ? undefined : [s.entity.location_word, s.entity.location_word_plural]);
  const t = createT(labels);
  const ctx: ToolContext = { db, t, locations: s.locations ?? [], currentLocationId: s.location_id ?? null };

  let first = true;
  return {
    name: "QuDesk", version, instructions: INSTRUCTIONS,
    // The first message is the request that was counted above; the others of an older app's batch count on their own.
    begin: async () => {
      if (first) { first = false; return null; }
      try {
        return await countOne(db, token);
      } catch (e) {
        if (e instanceof NeedsSignIn) throw e;
        report(e instanceof Error ? e.message : "failed");
        return TRY_AGAIN; // the messages before this one have been done, so their answers must arrive
      }
    },
    listTools: async () => toolDescriptors(t),
    callTool: async (name, args) => {
      let out;
      try {
        out = await runTool(ctx, name, args);
      } catch (e) {
        if (e instanceof Refused) throw new NeedsSignIn();
        throw e;
      }
      if (out.fault) report(`tool ${name}: ${out.fault}`);
      const { error } = await db.rpc("ai_tool_log", {
        p_tool: name, p_action: out.action.slice(0, 200), p_changed: out.changed, p_result: out.refused ? "refused" : "done",
        p_record_type: out.recordType ?? null, p_record_id: out.recordId ?? null, p_link: out.link ?? null,
      });
      if (error) {
        // What an AI app reads always leaves a line. Without the line it gets nothing; a change is in the audit log by itself.
        report(`ai_tool_log: ${error.code ?? "?"}`);
        if (!out.changed) return textResult(TRY_AGAIN, undefined, true);
      }
      return out.result;
    },
  };
}
