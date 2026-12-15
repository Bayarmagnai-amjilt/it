-- =============================================================================
-- Tsahim Unaga — migration 16: the teacher ends the lesson
--
-- The teacher asked that a started lesson no longer close by itself when its
-- planned time (lesson_minutes) is up. A lesson now stays open, and its
-- students logged in, until the teacher presses "End lesson" (close_lesson),
-- or until the day is over. lesson_minutes still sets the planned end time.
-- lesson_is_open() is the one check open_lesson_id(), student_login() and every
-- login check (session_live) use, so only it changes. (lesson_exam_running()
-- from migration 12 is no longer needed by it; it is left in place.)
-- Safe to run more than once.
-- =============================================================================

create or replace function lesson_is_open(p_lesson_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from lesson_sessions l
     where l.id = p_lesson_id and l.held_on = local_today()
       and l.opened_at is not null and l.closed_at is null)
$$;

revoke all on function public.lesson_is_open(uuid) from public, anon, authenticated;
grant execute on function public.lesson_is_open(uuid) to service_role;
