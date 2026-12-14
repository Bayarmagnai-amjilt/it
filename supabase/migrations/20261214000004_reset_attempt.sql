-- =============================================================================
-- Tsahim Unaga — migration 13: let a student take an exam again
--
-- From the analysis page the teacher can wipe one student's attempt at an open
-- exam (a mistake, a crash, a retake): the attempt and its answers are deleted
-- and the student starts the exam afresh from their home page. Live games and
-- closed exams cannot be retaken.
-- Safe to run more than once.
-- =============================================================================

create or replace function reset_attempt(p_assignment_id uuid, p_student_id uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v record;
  n integer;
begin
  select qa.class_id, qa.quiz_id, qa.mode into v from quiz_assignments qa where qa.id = p_assignment_id;
  if not found or not can_edit_quiz(v.quiz_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  perform assert_teaches(v.class_id);
  if v.mode <> 'self_paced' or not assignment_open(p_assignment_id) then
    raise exception 'exam_closed' using errcode = 'P0001';
  end if;
  delete from attempts where quiz_assignment_id = p_assignment_id and student_id = p_student_id;
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.reset_attempt(uuid, uuid) from public, anon, authenticated;
grant execute on function public.reset_attempt(uuid, uuid) to service_role, authenticated;
