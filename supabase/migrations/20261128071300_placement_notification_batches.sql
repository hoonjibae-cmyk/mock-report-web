begin;
create table public.placement_notification_batches (
 id uuid primary key default gen_random_uuid(), exam_id uuid not null references public.exams(id),
 requested_by text not null, report_ids uuid[] not null check(cardinality(report_ids) between 10 and 1000),
 state text not null default 'pending' check(state in ('pending','sending','sent','blocked','error','uncertain','skipped')),
 result_fingerprints jsonb not null default '{}'::jsonb, claim uuid, created_at timestamptz not null default now(), notification_at timestamptz, reason text
);
alter table public.placement_notification_batches enable row level security;
revoke all on public.placement_notification_batches from public,anon,authenticated;
grant all on public.placement_notification_batches to service_role;
alter table public.placement_requests add column notification_batch_id uuid references public.placement_notification_batches(id);
create index placement_notification_batch_members on public.placement_requests(notification_batch_id) where notification_batch_id is not null;
create function public.placement_create_notification_batch(p_report_ids uuid[],p_actor text) returns uuid
language plpgsql security invoker set search_path=public as $$
declare ids uuid[]; exam uuid; batch uuid;
begin
 -- Row locks serialize competing retries before any row can join a second batch.
 perform report_id from placement_requests where report_id=any(p_report_ids) order by report_id for update;
 select array_agg(report_id order by report_id) into ids from placement_requests where report_id=any(p_report_ids) and requested_by=p_actor and notification_batch_id is null and notification_state in ('pending','error','blocked');
 if coalesce(cardinality(ids),0)<10 or cardinality(ids)>1000 then return null; end if;
 if (select count(distinct exam_id) from placement_requests where report_id=any(ids))<>1 then raise exception 'mixed_exam_batch'; end if;
 select exam_id into exam from placement_requests where report_id=ids[1];
 insert into placement_notification_batches(exam_id,requested_by,report_ids) values(exam,p_actor,ids) returning id into batch;
 update placement_requests set notification_batch_id=batch where report_id=any(ids);
 return batch;
end;$$;
revoke all on function public.placement_create_notification_batch(uuid[],text) from public,anon,authenticated;
grant execute on function public.placement_create_notification_batch(uuid[],text) to service_role;
commit;
