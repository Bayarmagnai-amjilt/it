-- =============================================================================
-- Tsahim Unaga — migration 17: editing a quiz grades its answers again
--
-- The teacher edits questions after students have taken the exam (a wrong
-- right-answer, a typo in an option, other points). Until now the stored
-- answers kept the old marks. Now, when save_quiz() has written the quiz, every
-- self-paced answer to each of its questions is graded again with the current
-- right answer, points and time limit, and the totals of handed-in attempts
-- are added up again. Live games keep their speed points and are left alone.
-- save_quiz() rewrites all quiz_questions rows, so the work is done by a
-- deferred trigger on them: it runs once the whole quiz is in place.
-- Safe to run more than once.
-- =============================================================================

create or replace function regrade_quiz_question(p_quiz_id uuid, p_question_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update answers an
     set is_correct = g.correct,
         points_awarded = case when g.correct then g.points else 0 end
    from (
      select x.id,
             -- an answer given after the question's own time limit never counts
             not (lim.sec is not null and coalesce(x.time_ms, 0) > lim.sec * 1000 + 2000)
               and coalesce(grade_response(s.type, k.answer_key, x.response), false) as correct,
             coalesce(qq.points_override, s.default_points) as points
        from answers x
        join attempts a on a.id = x.attempt_id
        join quiz_assignments qa on qa.id = a.quiz_assignment_id
        join quiz_questions qq on qq.quiz_id = qa.quiz_id and qq.question_id = x.question_id
        join questions s on s.id = x.question_id
        join question_answer_keys k on k.question_id = s.id
        cross join lateral (select coalesce(qq.time_limit_override, s.default_time_limit_sec) as sec) lim
       where x.question_id = p_question_id and qa.quiz_id = p_quiz_id and qa.mode = 'self_paced') g
   where an.id = g.id
     and (an.is_correct is distinct from g.correct
          or an.points_awarded is distinct from (case when g.correct then g.points else 0 end));

  -- handed-in attempts: points of the questions still in the quiz, out of its total now
  update attempts a
     set score = (select coalesce(sum(an.points_awarded), 0)
                    from answers an
                    join quiz_questions qq on qq.quiz_id = p_quiz_id and qq.question_id = an.question_id
                   where an.attempt_id = a.id),
         max_score = quiz_total_points(p_quiz_id)
    from quiz_assignments qa
   where qa.id = a.quiz_assignment_id and qa.quiz_id = p_quiz_id and qa.mode = 'self_paced'
     and a.status <> 'in_progress'
     and exists (select 1 from answers an where an.attempt_id = a.id and an.question_id = p_question_id);
end $$;

create or replace function regrade_after_quiz_save() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- the row may be gone again by commit time (the quiz saved twice in one go)
  if exists (select 1 from quiz_questions where quiz_id = new.quiz_id and question_id = new.question_id) then
    perform regrade_quiz_question(new.quiz_id, new.question_id);
  end if;
  return null;
end $$;

drop trigger if exists quiz_questions_regrade on quiz_questions;
create constraint trigger quiz_questions_regrade
  after insert on quiz_questions
  deferrable initially deferred
  for each row execute function regrade_after_quiz_save();

revoke all on function public.regrade_quiz_question(uuid, uuid) from public, anon, authenticated;
revoke all on function public.regrade_after_quiz_save() from public, anon, authenticated;
grant execute on function public.regrade_quiz_question(uuid, uuid) to service_role;
