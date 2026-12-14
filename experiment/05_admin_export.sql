-- ============================================================
-- TrajPG 主观实验 · 研究者自助导出（05）
-- 用法：Supabase SQL Editor 全选执行；页面上输入导出码即可下载 CSV。
-- 导出码哈希（当前）：9eea9785f15725786524ee16e934bab9a61c5bed812e4b2e5487822b8e1c3937
-- 需要换码：重新生成一个随机码，替换下面 value 里的 token_sha256 后重跑本文件。
-- ============================================================

-- 1) issues 视图补上「发生时间」
create or replace view public.external_subjective_export_issues as
select
  i.participant_id, p.assignment_id, p.template_id,
  s.session_key as session_id, s.session_id as session_assignment_id, s.session_index,
  (select value->>'protocol_version' from public.external_subjective_config where key = 'version') as protocol_version,
  (select value->>'manifest_version' from public.external_subjective_config where key = 'version') as manifest_version,
  (select value->>'assignment_version' from public.external_subjective_config where key = 'version') as assignment_version,
  (select value->>'app_commit' from public.external_subjective_config where key = 'version') as app_commit,
  (select value->>'identity_policy_version' from public.external_subjective_config where key = 'version') as identity_policy_version,
  null::text as person_group_id,
  i.trial_instance_id, i.trial_id, t.display_order, t.trial_type,
  t.included_in_primary_analysis, t.repeat_of_trial_id,
  i.issue_id, i.error_type, i.browser, i.status, i.events,
  i.created_at as created_at_utc
from public.external_subjective_issues i
join public.external_subjective_participants p on p.participant_id = i.participant_id
join public.external_subjective_sessions s on s.session_id = i.session_id
left join public.external_subjective_trials t on t.trial_instance_id = i.trial_instance_id
order by i.created_at;

-- 2) 写入导出码哈希（替换为新码的哈希即可换码）
insert into public.external_subjective_config(key, value)
values ('admin_export', '{"token_sha256":"9eea9785f15725786524ee16e934bab9a61c5bed812e4b2e5487822b8e1c3937"}'::jsonb)
on conflict (key) do update set value = excluded.value;

-- 3) 导出 RPC：校验导出码，返回指定数据集
create or replace function public.external_subjective_admin_export(p_token text, p_dataset text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hash text;
  v_rows jsonb;
  v_dataset text := lower(coalesce(p_dataset, ''));
begin
  select value->>'token_sha256' into v_hash
  from public.external_subjective_config where key = 'admin_export';
  if v_hash is null
     or encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex') <> v_hash then
    raise exception '导出码无效。';
  end if;

  if v_dataset = 'ratings' then
    select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) into v_rows from public.external_subjective_export_ratings r;
  elsif v_dataset in ('sessions', 'participant_sessions') then
    v_dataset := 'participant_sessions';
    select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) into v_rows from public.external_subjective_export_sessions r;
  elsif v_dataset = 'events' then
    select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) into v_rows from public.external_subjective_export_events r;
  elsif v_dataset = 'issues' then
    select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) into v_rows from public.external_subjective_export_issues r;
  else
    raise exception '数据集无效。';
  end if;

  return jsonb_build_object(
    'dataset', v_dataset,
    'count', jsonb_array_length(v_rows),
    'exported_at', now(),
    'rows', v_rows
  );
end $$;

revoke all on function public.external_subjective_admin_export(text, text) from public;
grant execute on function public.external_subjective_admin_export(text, text) to anon, authenticated;
