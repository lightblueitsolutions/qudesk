-- Bookings screen: the bracket-fill inputs of every shift of the day in one round trip
-- (v6.1 §13.3 A8, A9, "no queries inside loops" §13.4). The page used to call
-- bracket_inputs once per shift, so its round trips grew with the number of shifts that day
-- and the CI speed gate failed on busy demo days. This runs as the caller and calls the same
-- checked bracket_inputs for each id, in the order given, so access and answers are unchanged.
create or replace function public.bracket_inputs_many(p_shift_ids uuid[])
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if coalesce(cardinality(p_shift_ids), 0) > 200 then perform private.fail('invalid_shift'); end if;
  return coalesce((select jsonb_agg(public.bracket_inputs(s.id) order by s.n)
                   from unnest(coalesce(p_shift_ids, '{}'::uuid[])) with ordinality as s(id, n)), '[]'::jsonb);
end;
$$;
revoke all on function public.bracket_inputs_many(uuid[]) from public, anon;
grant execute on function public.bracket_inputs_many(uuid[]) to authenticated;
