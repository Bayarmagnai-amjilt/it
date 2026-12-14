-- =============================================================================
-- Tsahim Unaga — migration 18: interactive lessons
--
-- The teacher makes a lesson out of files (video, pictures, Word, Excel,
-- PowerPoint, PDF, Scratch projects ...), YouTube videos, links and short
-- texts, and opens it for the classes she picks. Students see the lessons open
-- for their class on their home page.
-- * interactive_lessons, interactive_lesson_items, interactive_lesson_classes
--   (RLS on, no policies: everything goes through the functions below).
-- * Files live in the public 'lesson-files' bucket at
--   '<teacher id>/<lesson id>/<name>' (50 MB each, the free-plan limit). The
--   browser uploads them straight to Storage with a one-time signed URL made
--   by the server, so their size never passes through the web server.
-- * Teacher functions check the caller; student functions take the login
--   session and are for the server's secret key only.
-- Safe to run more than once.
-- =============================================================================

create table if not exists interactive_lessons (
  id               uuid primary key default gen_random_uuid(),
  owner_teacher_id uuid references teachers (id) on delete set null,
  title            text not null check (char_length(title) between 1 and 120),
  description      text check (char_length(description) <= 1000),
  grade            smallint check (grade between 1 and 5),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  archived_at      timestamptz
);

create table if not exists interactive_lesson_items (
  id          uuid primary key default gen_random_uuid(),
  lesson_id   uuid not null references interactive_lessons (id) on delete cascade,
  position    integer not null,
  kind        text not null check (kind in ('file', 'link', 'youtube', 'text')),
  title       text check (char_length(title) <= 200),
  file_path   text,                -- 'file': the object in the lesson-files bucket
  file_name   text,
  mime        text,
  size_bytes  bigint,
  url         text,                -- 'link' and 'youtube'
  body        text check (char_length(body) <= 5000),   -- 'text'
  created_at  timestamptz not null default now()
);
create index if not exists interactive_lesson_items_lesson on interactive_lesson_items (lesson_id, position);

-- opened_at null = given to the class but closed for now
create table if not exists interactive_lesson_classes (
  lesson_id  uuid not null references interactive_lessons (id) on delete cascade,
  class_id   uuid not null references classes (id) on delete cascade,
  opened_at  timestamptz,
  primary key (lesson_id, class_id)
);
create index if not exists interactive_lesson_classes_class on interactive_lesson_classes (class_id);

alter table interactive_lessons enable row level security;
alter table interactive_lesson_items enable row level security;
alter table interactive_lesson_classes enable row level security;

-- ----------------------------------------------------------------------------
-- Storage: public bucket, files at '<teacher id>/<lesson id>/<name>'
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('lesson-files', 'lesson-files', true, 52428800, array[
  'image/png', 'image/jpeg', 'image/gif', 'image/webp',
  'video/mp4', 'video/webm', 'video/quicktime',
  'audio/mpeg', 'audio/wav', 'audio/mp4', 'audio/ogg',
  'application/pdf', 'text/plain', 'text/csv',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.oasis.opendocument.text', 'application/vnd.oasis.opendocument.spreadsheet',
  'application/vnd.oasis.opendocument.presentation',
  'application/zip', 'application/octet-stream'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists lesson_files_select on storage.objects;
drop policy if exists lesson_files_insert on storage.objects;
drop policy if exists lesson_files_delete on storage.objects;
create policy lesson_files_select on storage.objects for select to authenticated
  using (bucket_id = 'lesson-files' and public.is_teacher() and (storage.foldername(name))[1] = auth.uid()::text);
create policy lesson_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'lesson-files' and public.is_teacher() and (storage.foldername(name))[1] = auth.uid()::text);
create policy lesson_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'lesson-files' and public.is_teacher() and (storage.foldername(name))[1] = auth.uid()::text);

-- ----------------------------------------------------------------------------
-- Teacher functions
-- ----------------------------------------------------------------------------
create or replace function can_edit_interactive_lesson(p_lesson_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from interactive_lessons l
                  where l.id = p_lesson_id and l.archived_at is null and is_teacher()
                    and (l.owner_teacher_id = auth.uid() or is_owner()))
$$;

create or replace function interactive_lesson_items_json(p_lesson_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', i.id, 'kind', i.kind, 'title', i.title, 'file_path', i.file_path, 'file_name', i.file_name,
           'mime', i.mime, 'size_bytes', i.size_bytes, 'url', i.url, 'body', i.body)
         order by i.position, i.created_at), '[]'::jsonb)
    from interactive_lesson_items i where i.lesson_id = p_lesson_id
$$;

-- The teacher's lessons with how much is in them and where they are open.
create or replace function my_interactive_lessons() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_teacher() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', l.id, 'title', l.title, 'description', l.description, 'grade', l.grade,
             'updated_at', l.updated_at,
             'items', (select count(*) from interactive_lesson_items i where i.lesson_id = l.id),
             'open_in', coalesce((
               select jsonb_agg(c.name order by c.grade, length(c.section), c.section)
                 from interactive_lesson_classes lc join classes c on c.id = lc.class_id
                where lc.lesson_id = l.id and lc.opened_at is not null and teaches_class(c.id)), '[]'::jsonb))
           order by l.grade nulls last, l.updated_at desc)
      from interactive_lessons l
     where l.archived_at is null and (l.owner_teacher_id = auth.uid() or is_owner())), '[]'::jsonb);
end $$;

-- One lesson for its edit page: items, and every class with whether it is open there.
create or replace function interactive_lesson_detail(p_lesson_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not can_edit_interactive_lesson(p_lesson_id) then
    return null;
  end if;
  return (
    select jsonb_build_object(
      'id', l.id, 'title', l.title, 'description', l.description, 'grade', l.grade, 'updated_at', l.updated_at,
      'items', interactive_lesson_items_json(l.id),
      'classes', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id', c.id, 'name', c.name, 'grade', c.grade,
                 'opened_at', (select lc.opened_at from interactive_lesson_classes lc
                                where lc.lesson_id = l.id and lc.class_id = c.id))
               order by c.grade, length(c.section), c.section)
          from classes c join school_years y on y.id = c.school_year_id and y.is_current
         where c.status = 'active' and teaches_class(c.id)), '[]'::jsonb))
      from interactive_lessons l where l.id = p_lesson_id);
end $$;

-- Creates (p_lesson_id null) or renames a lesson. Returns its id.
create or replace function save_interactive_lesson(
  p_lesson_id uuid, p_title text, p_description text default null, p_grade integer default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := p_lesson_id;
  v_title text := left(trim(coalesce(p_title, '')), 120);
  v_grade smallint := case when p_grade between 1 and 5 then p_grade end;
begin
  if not is_teacher() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if v_title = '' then
    raise exception 'title_required' using errcode = 'P0001';
  end if;
  if v_id is null then
    insert into interactive_lessons (owner_teacher_id, title, description, grade)
    values (auth.uid(), v_title, nullif(left(trim(coalesce(p_description, '')), 1000), ''), v_grade)
    returning id into v_id;
  else
    if not can_edit_interactive_lesson(v_id) then
      raise exception 'not_allowed' using errcode = '42501';
    end if;
    update interactive_lessons
       set title = v_title, description = nullif(left(trim(coalesce(p_description, '')), 1000), ''),
           grade = v_grade, updated_at = now()
     where id = v_id;
  end if;
  return v_id;
end $$;

-- "Delete": the lesson leaves every list; its files stay until the teacher removes them.
create or replace function archive_interactive_lesson(p_lesson_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not can_edit_interactive_lesson(p_lesson_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  update interactive_lessons set archived_at = now() where id = p_lesson_id;
  update interactive_lesson_classes set opened_at = null where lesson_id = p_lesson_id;
end $$;

-- p_item: {"kind": "file", "title", "file_path", "file_name", "mime", "size_bytes"}
--       | {"kind": "link" | "youtube", "title", "url"} | {"kind": "text", "title", "body"}
create or replace function add_interactive_lesson_item(p_lesson_id uuid, p_item jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_kind text := p_item ->> 'kind';
  v_title text := nullif(left(trim(coalesce(p_item ->> 'title', '')), 200), '');
  v_id uuid;
  v_pos integer;
begin
  if not can_edit_interactive_lesson(p_lesson_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if v_kind = 'file' then
    -- only a file the teacher put into this lesson's own folder
    if coalesce(p_item ->> 'file_path', '') not like auth.uid()::text || '/' || p_lesson_id::text || '/%'
       or (p_item ->> 'file_path') like '%..%' then
      raise exception 'invalid' using errcode = 'P0001';
    end if;
  elsif v_kind in ('link', 'youtube') then
    if coalesce(p_item ->> 'url', '') !~ '^https://[^\s]+$' or char_length(p_item ->> 'url') > 1000 then
      raise exception 'invalid' using errcode = 'P0001';
    end if;
  elsif v_kind = 'text' then
    if nullif(trim(coalesce(p_item ->> 'body', '')), '') is null then
      raise exception 'invalid' using errcode = 'P0001';
    end if;
  else
    raise exception 'invalid' using errcode = 'P0001';
  end if;
  select coalesce(max(position), 0) + 1 into v_pos from interactive_lesson_items where lesson_id = p_lesson_id;
  insert into interactive_lesson_items (lesson_id, position, kind, title, file_path, file_name, mime, size_bytes, url, body)
  values (p_lesson_id, v_pos, v_kind, v_title,
          case when v_kind = 'file' then p_item ->> 'file_path' end,
          case when v_kind = 'file' then left(p_item ->> 'file_name', 200) end,
          case when v_kind = 'file' then left(p_item ->> 'mime', 120) end,
          case when v_kind = 'file' and (p_item ->> 'size_bytes') ~ '^\d{1,12}$' then (p_item ->> 'size_bytes')::bigint end,
          case when v_kind in ('link', 'youtube') then p_item ->> 'url' end,
          case when v_kind = 'text' then left(trim(p_item ->> 'body'), 5000) end)
  returning id into v_id;
  update interactive_lessons set updated_at = now() where id = p_lesson_id;
  return v_id;
end $$;

-- Removes an item; returns its file path (if any) so the server can delete the file.
create or replace function delete_interactive_lesson_item(p_item_id uuid) returns text
language plpgsql security definer set search_path = public as $$
declare
  v record;
begin
  select lesson_id, file_path into v from interactive_lesson_items where id = p_item_id;
  if not found or not can_edit_interactive_lesson(v.lesson_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  delete from interactive_lesson_items where id = p_item_id;
  update interactive_lessons set updated_at = now() where id = v.lesson_id;
  return v.file_path;
end $$;

-- Moves an item one place up (p_step -1) or down (p_step 1).
create or replace function move_interactive_lesson_item(p_item_id uuid, p_step integer) returns void
language plpgsql security definer set search_path = public as $$
declare
  v record;
  v_other record;
begin
  select id, lesson_id, position into v from interactive_lesson_items where id = p_item_id;
  if not found or not can_edit_interactive_lesson(v.lesson_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  select id, position into v_other from interactive_lesson_items
   where lesson_id = v.lesson_id
     and case when p_step < 0 then position < v.position else position > v.position end
   order by case when p_step < 0 then -position else position end
   limit 1;
  if not found then
    return;
  end if;
  update interactive_lesson_items set position = v_other.position where id = v.id;
  update interactive_lesson_items set position = v.position where id = v_other.id;
end $$;

-- Opens (p_open) or closes the lesson for one class.
create or replace function set_interactive_lesson_class(p_lesson_id uuid, p_class_id uuid, p_open boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not can_edit_interactive_lesson(p_lesson_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  perform assert_teaches(p_class_id);
  insert into interactive_lesson_classes (lesson_id, class_id, opened_at)
  values (p_lesson_id, p_class_id, case when p_open then now() end)
  on conflict (lesson_id, class_id) do update
    set opened_at = case when p_open then coalesce(interactive_lesson_classes.opened_at, now()) end;
end $$;

-- ----------------------------------------------------------------------------
-- Student functions (secret key only)
-- ----------------------------------------------------------------------------
create or replace function student_interactive_lessons(p_session_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v record;
begin
  select * into v from session_student(p_session_id);
  if not found then
    return null;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', l.id, 'title', l.title, 'description', l.description,
             'items', (select count(*) from interactive_lesson_items i where i.lesson_id = l.id))
           order by lc.opened_at desc)
      from interactive_lesson_classes lc join interactive_lessons l on l.id = lc.lesson_id
     where lc.class_id = v.class_id and lc.opened_at is not null and l.archived_at is null), '[]'::jsonb);
end $$;

create or replace function student_interactive_lesson(p_session_id uuid, p_lesson_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v record;
begin
  select * into v from session_student(p_session_id);
  if not found then
    return null;
  end if;
  return (
    select jsonb_build_object('id', l.id, 'title', l.title, 'description', l.description,
                              'items', interactive_lesson_items_json(l.id))
      from interactive_lesson_classes lc join interactive_lessons l on l.id = lc.lesson_id
     where lc.lesson_id = p_lesson_id and lc.class_id = v.class_id and lc.opened_at is not null
       and l.archived_at is null);
end $$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'can_edit_interactive_lesson(uuid)', 'interactive_lesson_items_json(uuid)', 'my_interactive_lessons()',
    'interactive_lesson_detail(uuid)', 'save_interactive_lesson(uuid, text, text, integer)',
    'archive_interactive_lesson(uuid)', 'add_interactive_lesson_item(uuid, jsonb)',
    'delete_interactive_lesson_item(uuid)', 'move_interactive_lesson_item(uuid, integer)',
    'set_interactive_lesson_class(uuid, uuid, boolean)',
    'student_interactive_lessons(uuid)', 'student_interactive_lesson(uuid, uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  -- teacher functions: each one checks the caller itself
  foreach f in array array[
    'my_interactive_lessons()', 'interactive_lesson_detail(uuid)', 'save_interactive_lesson(uuid, text, text, integer)',
    'archive_interactive_lesson(uuid)', 'add_interactive_lesson_item(uuid, jsonb)',
    'delete_interactive_lesson_item(uuid)', 'move_interactive_lesson_item(uuid, integer)',
    'set_interactive_lesson_class(uuid, uuid, boolean)'
  ] loop
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
