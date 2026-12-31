-- Run once in the Supabase SQL Editor before registration writes are enabled.
-- Locking the parent event row serializes all seat claims for that event.
create or replace function public.register_for_event(p_event_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $function$
declare
  target_event public.events%rowtype;
  current_count bigint;
  created_registration public.registrations%rowtype;
begin
  select * into target_event
    from public.events
   where id = p_event_id
   for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'event_not_found', 'error', 'Event not found');
  end if;
  if coalesce(lower(target_event.status), 'open') not in ('open', 'active') then
    return jsonb_build_object('ok', false, 'code', 'event_closed', 'error', 'Registrations are closed for this event');
  end if;
  if exists (
    select 1 from public.registrations
     where event_id = p_event_id and user_id = p_user_id
  ) then
    return jsonb_build_object('ok', false, 'code', 'duplicate', 'error', 'You are already registered for this event');
  end if;

  select count(*) into current_count
    from public.registrations
   where event_id = p_event_id;
  if target_event.capacity is not null and current_count >= target_event.capacity then
    return jsonb_build_object('ok', false, 'code', 'full', 'error', 'This event is full');
  end if;

  insert into public.registrations (event_id, user_id)
  values (p_event_id, p_user_id)
  returning * into created_registration;

  return jsonb_build_object('ok', true, 'registration', to_jsonb(created_registration));
exception
  when unique_violation then
    return jsonb_build_object('ok', false, 'code', 'duplicate', 'error', 'You are already registered for this event');
end;
$function$;

grant execute on function public.register_for_event(uuid, uuid) to anon;
