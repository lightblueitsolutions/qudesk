/**
 * AI connector (v8.1 §22): plain-words formatting shared by the connect page, the AI
 * Assistant page in the profile and the AI Assistant rule screen. Pure, no server calls.
 */

/**
 * §22.2 item 6: every refusal in plain words. Never names another organisation or any data. `tenant_off` is only in old
 * lines of AI Activity: there is no switch for a whole organisation any more (D-0420).
 */
export const AI_REFUSALS = {
  tenant_off: "AI assistant access was switched off for the whole organisation.",
  not_open: "AI assistant access is not open for your company yet.",
  plan: "Your company's plan doesn't include AI assistant access.",
  role_off: "Your role doesn't include AI assistant access. Ask whoever manages roles.",
  user_off: "Switch on AI access on your AI Assistant page first.",
  inactive: "This account is not active. Ask your administrator.",
  unknown_app: "This AI app is not registered any more. Start connecting again from the AI app.",
  rate_limited: "Too many tries in a short time. Wait 10 minutes and try again.",
} as const;

/** Why a call of an app that was connected got nothing (§22.7), for AI Activity only. */
const CALL_REFUSALS: Record<string, string> = {
  ended: "The connection had ended.", sign_in_again: "The AI app has to connect again.", too_many_calls: "The AI app asked too often.",
};

export const refusalText = (r: string | null | undefined): string | null =>
  r ? (AI_REFUSALS[r as keyof typeof AI_REFUSALS] ?? AI_REFUSALS.inactive) : null;

/** The product's MCP endpoint, the one link a user pastes into their AI app (§22.1). */
export const CONNECT_PATH = "/connect-ai";

export interface ActivityFilterValues { ai_app?: string; from?: string; to?: string; kind?: string; user?: string; role?: string }

export interface AiConnectionRow {
  id: string; ai_app: string; connected_at: string; last_used_at: string | null;
  actions_7d?: number; user_id?: string; user_name?: string | null; role_name?: string | null;
}

export interface AiActivityRow {
  id: number; at: string; user_id: string | null; user_name: string | null; role_name: string | null; ai_app: string | null;
  kind: "ai.tool_called" | "ai.connected" | "ai.disconnected" | "ai.refused" | string;
  tool: string | null; action: string | null; changed: boolean; result: "done" | "refused" | string; reason: string | null;
  record_type: string | null; record_id: string | null; link: string | null;
}

const ENDED: Record<string, string> = {
  own: "Disconnected", own_all: "Disconnected (Disconnect all)", own_switch: "Disconnected (My AI access switched off)",
  admin: "Disconnected by an administrator", admin_all: "Disconnected by an administrator (Disconnect all)",
  tenant_off: "Disconnected: AI assistant access switched off for the organisation", role_off: "Disconnected: role no longer allows AI assistant access",
  user_off: "Disconnected: account switched off", two_factor_reset: "Disconnected: two-factor sign-in was reset",
  password_changed: "Disconnected: new password",
};

/** The action of one AI Activity row in plain words (§22.6 item 5). */
export function activityText(r: AiActivityRow): string {
  if (r.kind === "ai.connected") return "Connected";
  if (r.kind === "ai.disconnected") return ENDED[r.reason ?? ""] ?? "Disconnected";
  if (r.kind === "ai.refused") return `Refused: ${CALL_REFUSALS[r.reason ?? ""] ?? refusalText(r.reason) ?? "not allowed"}`;
  return r.action ?? r.tool ?? "Used a tool";
}

/** "No AI connected" or "Connected: Claude, ChatGPT" (§22.6 item 1). */
export function statusLine(rows: readonly Pick<AiConnectionRow, "ai_app">[]): string {
  const names = [...new Set(rows.map((r) => r.ai_app))];
  return names.length ? `Connected: ${names.join(", ")}` : "No AI connected";
}
