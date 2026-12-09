-- FAMESA Ready: who may call what. Nothing is callable unless listed here.
revoke execute on all functions in schema public from public, anon, authenticated;
alter default privileges in schema public revoke execute on functions from public;
-- Functions added later are also private until granted here (Supabase would otherwise open them by default).
alter default privileges in schema public revoke execute on functions from anon, authenticated;

-- Anyone visiting the site
grant execute on function
  get_site(), get_checkout_context(), get_menu(), get_dish(uuid), get_guides(),
  join_waitlist(jsonb), create_checkout(jsonb), get_checkout(uuid), my_account()
to anon, authenticated;

-- Signed-in customers (each function checks the caller owns the record)
grant execute on function
  save_picks(uuid, jsonb), repeat_last_week(uuid), rate_dish(uuid, uuid, int),
  request_guarantee(uuid, uuid, text), update_my_details(jsonb), is_staff()
to authenticated;

-- Staff (each function starts with require_staff())
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p
           join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'admin\_%' loop
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;

-- Payment gateway, email sender and scheduler run with the service role.
grant execute on all functions in schema public to service_role;

-- Dish photos (Supabase Storage). Skipped where storage is not installed.
do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'storage' and table_name = 'buckets') then
    insert into storage.buckets(id, name, public) values ('dish-photos', 'dish-photos', true)
      on conflict (id) do nothing;
    execute $p$create policy "staff manage dish photos" on storage.objects for all to authenticated
      using (bucket_id = 'dish-photos' and public.is_staff())
      with check (bucket_id = 'dish-photos' and public.is_staff())$p$;
  end if;
end $$;
