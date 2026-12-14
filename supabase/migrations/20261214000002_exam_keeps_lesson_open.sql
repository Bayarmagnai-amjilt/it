-- =============================================================================
-- Tsahim Unaga — migration 11: an exam keeps its lesson open
--
-- On 2026-12-14 the 2-1 lesson had been opened at 10:32 (by a live game), so it
-- ended by itself at 11:12, forty minutes later. The class had started the exam
-- at 11:08: every student was logged out in the middle of it and the class
-- showed "lesson not started".
-- Now, when a student starts an exam (or joins a live game), the lesson they
-- are in lasts at least until the quiz's time is up (its duration, 40 minutes
-- when it has none, plus 5 minutes), and so do the logins of that lesson. The
-- teacher's "End lesson" still ends it at once.
-- Safe to run more than once.
-- =============================================================================

create or replace function extend_lesson_for_exam() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_until timestamptz;
  v_lesson uuid;
begin
  select new.started_at + make_interval(mins => coalesce(q.duration_min, 40) + 5) into v_until
    from quiz_assignments qa join quizzes q on q.id = qa.quiz_id
   where qa.id = new.quiz_assignment_id;
  if v_until is null then
    return new;
  end if;
  -- the student's own login lasts until then (at home too); one login per student
  select lesson_session_id into v_lesson from student_sessions
   where student_id = new.student_id and ended_at is null;
  update student_sessions set expires_at = v_until
   where student_id = new.student_id and ended_at is null and expires_at < v_until;
  -- and so does the lesson they are in, with every login of it
  if v_lesson is not null then
    update lesson_sessions set ends_at = v_until
     where id = v_lesson and closed_at is null and ends_at < v_until;
    update student_sessions set expires_at = v_until
     where lesson_session_id = v_lesson and ended_at is null and expires_at < v_until;
  end if;
  return new;
end $$;

revoke all on function public.extend_lesson_for_exam() from public, anon, authenticated;

drop trigger if exists attempts_extend_lesson on attempts;
create trigger attempts_extend_lesson after insert on attempts
  for each row execute function extend_lesson_for_exam();
