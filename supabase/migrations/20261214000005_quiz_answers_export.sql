-- =============================================================================
-- Tsahim Unaga — migration 14: every answer for the analysis Excel file
--
-- quiz_answers_export(): for each class the analysis page shows, the answers of
-- the attempt each student is counted by there (the best handed-in attempt,
-- else the one in progress). The Excel export prints what every student
-- answered to every question and the most common wrong answers.
-- Safe to run more than once.
-- =============================================================================

create or replace function quiz_answers_export(p_quiz_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not can_edit_quiz(p_quiz_id) then
    return null;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'assignment_id', qa.id, 'student_id', a.student_id, 'question_id', an.question_id,
             'response', an.response, 'is_correct', an.is_correct, 'points', an.points_awarded,
             'time_ms', an.time_ms))
      from quiz_assignments qa
      join lateral (
        select distinct on (x.student_id) x.id, x.student_id
          from attempts x
         where x.quiz_assignment_id = qa.id
         order by x.student_id, (x.status <> 'in_progress') desc, x.score desc nulls last, x.attempt_no desc) a on true
      join answers an on an.attempt_id = a.id
     where qa.quiz_id = p_quiz_id and teaches_class(qa.class_id) and assignment_listed(qa.id)), '[]'::jsonb);
end $$;

revoke all on function public.quiz_answers_export(uuid) from public, anon, authenticated;
grant execute on function public.quiz_answers_export(uuid) to service_role, authenticated;
