-- v6 §13.3 cure C8 (rules A6, A13): indexes for the foreign keys the performance advisor
-- listed, only where the owner's rule allows: the table is likely to pass 10,000 rows (it
-- grows with every visit, booking, shift or message) or a real query filters or joins on the
-- column. The 42 foreign keys skipped are on configuration tables of tens of rows per
-- organisation, listed with the reason in docs/decision-log.md (D-0167).
--
-- Plain CREATE INDEX, not CONCURRENTLY: the migrate workflow applies each file inside one
-- transaction, where CONCURRENTLY is refused. The largest table here has about 10,000 rows
-- today, so each build takes milliseconds; the write lock is that long. Safe to re-run.

create index if not exists bookings_booking_link_id_fk_idx on public.bookings (booking_link_id);
create index if not exists bookings_location_id_fk_idx on public.bookings (location_id);
create index if not exists bookings_moved_from_booking_id_fk_idx on public.bookings (moved_from_booking_id);
create index if not exists bookings_moved_to_booking_id_fk_idx on public.bookings (moved_to_booking_id);
create index if not exists bookings_provider_id_fk_idx on public.bookings (provider_id);
create index if not exists bookings_source_counter_id_fk_idx on public.bookings (source_counter_id);
create index if not exists events_location_id_fk_idx on public.events (location_id);
create index if not exists visits_first_provider_id_fk_idx on public.visits (first_provider_id);
create index if not exists visits_hall_id_fk_idx on public.visits (hall_id);
create index if not exists visits_source_counter_id_fk_idx on public.visits (source_counter_id);
create index if not exists queue_entries_called_by_counter_id_fk_idx on public.queue_entries (called_by_counter_id);
create index if not exists queue_entries_location_id_fk_idx on public.queue_entries (location_id);
create index if not exists queue_entries_provider_id_fk_idx on public.queue_entries (provider_id);
create index if not exists queue_entries_shift_id_fk_idx on public.queue_entries (shift_id);
create index if not exists pipeline_orders_entry_counter_id_fk_idx on public.pipeline_orders (entry_counter_id);
create index if not exists pipeline_orders_location_id_fk_idx on public.pipeline_orders (location_id);
create index if not exists pipeline_orders_pipeline_id_fk_idx on public.pipeline_orders (pipeline_id);
create index if not exists pipeline_orders_pipeline_version_id_fk_idx on public.pipeline_orders (pipeline_version_id);
create index if not exists outbox_booking_id_fk_idx on public.outbox (booking_id);
create index if not exists outbox_contact_id_fk_idx on public.outbox (contact_id);
create index if not exists outbox_location_id_fk_idx on public.outbox (location_id);
create index if not exists outbox_order_id_fk_idx on public.outbox (order_id);
create index if not exists outbox_user_id_fk_idx on public.outbox (user_id);
create index if not exists outbox_visit_id_fk_idx on public.outbox (visit_id);
create index if not exists report_facts_location_id_fk_idx on public.report_facts (location_id);
create index if not exists consents_contact_id_fk_idx on public.consents (contact_id);
create index if not exists consents_location_id_fk_idx on public.consents (location_id);
create index if not exists shifts_hall_id_fk_idx on public.shifts (hall_id);
create index if not exists shifts_location_id_fk_idx on public.shifts (location_id);
create index if not exists shifts_queue_id_fk_idx on public.shifts (queue_id);
create index if not exists visit_tags_tag_id_fk_idx on public.visit_tags (tag_id);
create index if not exists bracket_forecasts_location_id_fk_idx on public.bracket_forecasts (location_id);
create index if not exists bracket_forecasts_provider_id_fk_idx on public.bracket_forecasts (provider_id);
create index if not exists shift_call_list_location_id_fk_idx on public.shift_call_list (location_id);
create index if not exists shift_call_list_shift_id_fk_idx on public.shift_call_list (shift_id);
