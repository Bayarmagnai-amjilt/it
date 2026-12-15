-- =============================================================================
-- Tsahim Unaga — migration 15: start and stop a class's exam
--
-- The quiz list gets a start / stop button per class. "Stop" is the existing
-- close_assignment() (students still writing hand in at once). "Start" opens
-- the class's latest exam again instead of making a new one, so its results
-- stay together: who handed in stays done, the others can take it.
-- * class_last_exam(): the class's latest self-paced exam (open or not).
-- * reopen_assignment(): opens a closed exam again; refused while the class
--   has another exam open (one class, one open exam).
-- * my_quizzes(): every class also carries 'closed', its latest closed exam,
--   when no exam is open.
-- * assign_missing_exams() skips a class that already had the quiz it would
--   get: that one is started again, not given a second copy.
-- Safe to run more than once.
-- =============================================================================

create or replace function class_last_exam(p_class_id uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select qa.id from quiz_assignments qa join quizzes q on q.id = qa.quiz_id
   where qa.class_id = p_class_id and qa.mode = 'self_paced' and q.archived_at is null
   order by qa.created_at desc
   limit 1
$$;

create or replace function reopen_assignment(p_assignment_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v record;
  v_open uuid;
begin
  select qa.class_id, qa.quiz_id, qa.mode into v from quiz_assignments qa where qa.id = p_assignment_id;
  if not found or not can_edit_quiz(v.quiz_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  perform assert_teaches(v.class_id);
  if v.mode <> 'self_paced' then
    raise exception 'invalid' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('class_exam:' || v.class_id, 0));
  v_open := class_open_exam(v.class_id);
  if v_open = p_assignment_id then
    return;
  elsif v_open is not null then
    raise exception 'class_has_open_exam' using errcode = 'P0001';
  end if;
  update quiz_assignments set closes_at = null where id = p_assignment_id;
end $$;

-- Every class without an open exam gets the newest quiz of its grade, unless it
-- already had that quiz (then "start" opens it again). Returns how many classes got one.
create or replace function assign_missing_exams() returns integer
language plpgsql security definer set search_path = public as $
declare
  v_n integer := 0;
  r record;
begin
  if not is_teacher() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  for r in select c.id, class_quiz(c.id) as quiz_id
             from classes c join school_years y on y.id = c.school_year_id and y.is_current
            where c.status = 'active' and teaches_class(c.id) and class_open_exam(c.id) is null
            order by c.grade, length(c.section), c.section loop
    continue when r.quiz_id is null;
    continue when exists (select 1 from quiz_assignments qa
                           where qa.class_id = r.id and qa.quiz_id = r.quiz_id and qa.mode = 'self_paced');
    perform assign_quiz(r.quiz_id, r.id, null, 1, 'after_submit');
    v_n := v_n + 1;
  end loop;
  return v_n;
end $;

-- The teacher's quizzes (with the classes each is open in), every class with its
-- open exam (or its latest closed one), live game and the quiz it would get,
-- and the latest assignments.
create or replace function my_quizzes() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_teacher() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'quizzes', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', q.id, 'title', q.title, 'grade', q.grade, 'created_at', q.created_at,
               'questions', (select count(*) from quiz_questions qq where qq.quiz_id = q.id),
               'open_in', coalesce((
                 select jsonb_agg(c.name order by c.grade, length(c.section), c.section)
                   from quiz_assignments qa join classes c on c.id = qa.class_id
                  where qa.quiz_id = q.id and qa.mode = 'self_paced'
                    and (qa.closes_at is null or qa.closes_at > now()) and teaches_class(c.id)), '[]'::jsonb))
             order by q.grade nulls last, q.created_at desc)
        from quizzes q
       where q.archived_at is null and (q.owner_teacher_id = auth.uid() or is_owner())), '[]'::jsonb),
    'classes', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', c.id, 'name', c.name, 'grade', c.grade,
               'students', (select count(*) from enrollments e join students s on s.id = e.student_id
                             where e.class_id = c.id and e.ended_on is null and s.status = 'active'),
               'exam', (select jsonb_build_object(
                                 'id', qa.id, 'quiz_id', q.id, 'quiz_title', q.title,
                                 'submitted', (select count(distinct a.student_id) from attempts a
                                                where a.quiz_assignment_id = qa.id and a.status <> 'in_progress'))
                          from quiz_assignments qa join quizzes q on q.id = qa.quiz_id
                         where qa.id = class_open_exam(c.id)),
               'live', (select jsonb_build_object('id', ls.id, 'quiz_title', q.title)
                          from live_sessions ls
                          join quiz_assignments qa on qa.id = ls.quiz_assignment_id
                          join quizzes q on q.id = qa.quiz_id
                         where qa.class_id = c.id and ls.state <> 'finished'
                         order by ls.started_at desc
                         limit 1),
               'suggested', (select jsonb_build_object('id', q.id, 'title', q.title)
                               from quizzes q where q.id = class_quiz(c.id)),
               -- no exam open: the class's latest one, which "start" opens again
               'closed', (select jsonb_build_object(
                                   'id', qa.id, 'quiz_id', q.id, 'quiz_title', q.title, 'closes_at', qa.closes_at,
                                   'submitted', (select count(distinct a.student_id) from attempts a
                                                  where a.quiz_assignment_id = qa.id and a.status <> 'in_progress'))
                            from quiz_assignments qa join quizzes q on q.id = qa.quiz_id
                           where qa.id = class_last_exam(c.id) and class_open_exam(c.id) is null))
             order by c.grade, length(c.section), c.section)
        from classes c join school_years y on y.id = c.school_year_id and y.is_current
       where c.status = 'active' and teaches_class(c.id)), '[]'::jsonb),
    'assignments', coalesce((
      select jsonb_agg(s.x order by s.created_at desc) from (
        select qa.created_at,
               jsonb_build_object(
                 'id', qa.id, 'quiz_id', qa.quiz_id, 'quiz_title', q.title, 'mode', qa.mode,
                 'class_name', c.name, 'created_at', qa.created_at, 'closes_at', qa.closes_at,
                 'live_id', ls.id, 'live_state', ls.state,
                 'players', (select count(distinct a.student_id) from attempts a where a.quiz_assignment_id = qa.id)) as x
          from quiz_assignments qa
          join quizzes q on q.id = qa.quiz_id
          join classes c on c.id = qa.class_id
          join school_years y on y.id = c.school_year_id and y.is_current
          left join live_sessions ls on ls.quiz_assignment_id = qa.id
         where teaches_class(qa.class_id) and assignment_listed(qa.id)
         order by qa.created_at desc
         limit 30) s), '[]'::jsonb));
end $$;

do $$
declare
  f text;
begin
  foreach f in array array['class_last_exam(uuid)', 'reopen_assignment(uuid)', 'assign_missing_exams()', 'my_quizzes()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  foreach f in array array['reopen_assignment(uuid)', 'assign_missing_exams()', 'my_quizzes()'] loop
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
