/** Shapes returned by counter_view and hall_desk_view (supabase/migrations/…_calling.sql). */
import type { EntryState, TypicalSource } from "@/lib/derivations/calling";

export interface QueueRow {
  id: string; visit_id: string; token_number: number; token_series: "main" | "D" | "P"; token: string;
  person_name: string | null; phone: string | null; label: "returning" | "transferred" | "direct" | null; state: EntryState;
  recall_count: number; moveback_cycles: number; entered_at: string; origin_checkin_at: string; last_called_at: string | null;
  headcount: number; tags: { name: string; colour: string }[];
}
export interface ServedRow extends QueueRow {
  served_at: string; service_seconds: number | null; waited_seconds: number | null; called_at: string | null; low_confidence: boolean;
  went_to?: string[];
}
export interface QueueRules { recall_limit: number; moveback_places: number; moveback_cycles: number; returning_places: number; grace_minutes: number }

export interface CounterView {
  counter: { id: string; name: string; number: number; call_by: "provider" | "operator" | "both"; location_id: string };
  rules: QueueRules;
  shift: {
    id: string; provider_id: string; provider_name: string; starts_at: string; ends_at: string; overrun_minutes: number | null;
    hall_id: string; hall_name: string | null; queue_id: string;
  } | null;
  current: QueueRow | null;
  waiting: QueueRow[];
  missed: QueueRow[];
  served: ServedRow[];
  stats: { median_today: number | null; median_30: number | null; typical_minutes: number | null; typical_source: TypicalSource | null; target: number | null; served_today: number };
  hall: { seats: number | null; occupied: number; waiting: number; mine: number } | null;
  last_pressure_at: string | null;
  can_out_of_order: boolean;
  show_occupancy: boolean;
  can_message: boolean;
  others: { provider_name: string; waiting: number }[] | null;
}

export interface HallColumn {
  shift_id: string; queue_id: string; provider_id: string; provider_name: string; counter_id: string; counter_name: string; call_by: "provider" | "operator" | "both";
  starts_at: string; ends_at: string; overrun_minutes: number | null; median_minutes: number; typical_source: TypicalSource;
  /** Two shifts may follow each other at one counter; only one of them has it now. */
  calls_now: boolean; /** Missed visitors of a shift still open can be called, also while the other one has the counter. */
  missed_now: boolean;
  current: QueueRow | null; waiting: QueueRow[]; missed: QueueRow[];
}
export interface HallView {
  hall: { id: string; name: string | null; seats: number | null; occupied: number; location_id: string };
  rules: QueueRules;
  wait_gap_minutes: number;
  overrun_enabled: boolean;
  columns: HallColumn[];
  returning_soon: { visit_id: string; token: string; person_name: string | null; provider_id: string }[];
  return_from: { id: string; name: string; type: "touchpoint" | "pipeline" }[];
  messages: { id: string; body: string; created_at: string; provider_name: string | null }[];
  last_prompt_at: Record<string, string> | null;
}
