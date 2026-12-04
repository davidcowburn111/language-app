-- Each language's word bank: which of the app's built-in English prompts its teachers or maintainers
-- are asked to answer. They pick a starting size when creating the language (none, starter, everyday,
-- extended or comprehensive), optionally only some categories, and can hide single prompts that have
-- no equivalent in the language. Everything can be changed or restored later. Answered prompts are
-- entries and are never affected.

alter table public.languages
  -- 0 none, 1 starter, 2 everyday (the original library, so existing spaces keep it), 3 extended, 4 comprehensive
  add column prompt_level smallint not null default 2
    constraint languages_prompt_level_check check (prompt_level between 0 and 4),
  -- Empty = every category.
  add column prompt_categories text[] not null default '{}'
    constraint languages_prompt_categories_check check (
      cardinality(prompt_categories) <= 60 and array_to_string(prompt_categories, ',') ~ '^[a-z,]*$'
    ),
  add column skipped_prompts text[] not null default '{}'
    constraint languages_skipped_prompts_check check (
      cardinality(skipped_prompts) <= 5000 and array_to_string(skipped_prompts, ',') ~ '^[a-z0-9._,-]*$'
    );

-- Through the existing policies: anyone creating a language; its teachers and maintainers afterwards.
grant insert (prompt_level, prompt_categories), update (prompt_level, prompt_categories, skipped_prompts)
  on public.languages to authenticated;

-- Hide (skip = true) or restore (skip = false) prompts in one atomic update. Runs as the caller, so the
-- update policy decides: it returns null when the caller can't manage the space.
create function public.skip_prompts(space_id uuid, prompt_ids text[], skip boolean)
returns text[]
language sql
security invoker
set search_path = ''
as $$
  update public.languages l
  set skipped_prompts = case
    when skip then coalesce((select array_agg(distinct x order by x) from unnest(l.skipped_prompts || coalesce(prompt_ids, '{}')) x), '{}')
    else coalesce((select array_agg(x order by x) from unnest(l.skipped_prompts) x where not (x = any (coalesce(prompt_ids, '{}')))), '{}')
  end
  where l.id = space_id
  returning l.skipped_prompts;
$$;

revoke execute on function public.skip_prompts(uuid, text[], boolean) from public, anon;
grant execute on function public.skip_prompts(uuid, text[], boolean) to authenticated;
