-- Live updates were not reaching staff screens: Realtime checks private channels with the
-- policy qudesk_topics_read on realtime.messages, which calls private.my_realtime_topics()
-- as the signed-in user, but `authenticated` had no EXECUTE on it, so every private
-- channel join was refused ("Unauthorized") and screens fell back to the safety re-read.
-- The function returns only the caller's own topics (their organisation, locations,
-- queues, waiting areas, counters and pipelines), so it joins the other policy helpers.
grant execute on function private.my_realtime_topics() to authenticated;
