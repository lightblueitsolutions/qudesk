/** The settings edited on the form of one record (05), by level. lib/setup/record-settings reads and writes them. */
export const RECORD_KEYS = {
  counter: ["touchpoint.can_book", "counters.reprint_allowed", "counters.auto_print", "pipeline.entry_sees_trail", "pipeline.entry_sees_last_visits"],
  pipeline: ["pipeline.ready_on_tv_minutes", "print.slip_template", "print.slip_shows_stage_durations", "print.slip_instructions"],
  provider: ["provider.show_other_waiting"],
  display: ["display.pipelines_share_tv"],
  user: ["calls.provider_out_of_order"],
} as const;

export type RecordLevel = keyof typeof RECORD_KEYS;
