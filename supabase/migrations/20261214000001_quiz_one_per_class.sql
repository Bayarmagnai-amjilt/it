-- =============================================================================
-- Tsahim Unaga — migration 10: one open exam per class, of the class's grade
--
-- On 2026-12-14 some classes had the same quiz opened several times and a few
-- live games nobody joined, while other classes had no exam at all.
-- 1. assign_quiz() refuses a quiz made for another grade and a class that
--    already has an open exam: one class, one open exam. Opening an exam also
--    ends a live lobby in that class that nobody has joined, so students are
--    not sent to a game instead of the exam.
-- 2. assign_quiz_to_grade(): the quiz goes to every class of its grade that has
--    no open exam. assign_missing_exams(): every class without an open exam
--    gets the newest quiz of its grade.
-- 3. live_start() refuses another grade's quiz and, when the same game is
--    already open in the class, returns it instead of starting a second copy.
-- 4. The teacher's lists leave out what is over and empty (a finished live game
--    nobody joined, a closed exam nobody took). my_quizzes() also gives every
--    class with its open exam and live game, and where each quiz is open.
-- Safe to run more than once.
-- =============================================================================

-- Still running: a live game not finished, an exam not closed.
create or replace function assignment_open(p_assignment_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select case when qa.mode = 'live'
                then exists (select 1 from live_sessions ls where ls.quiz_assignment_id = qa.id and ls.state <> 'finished')
                else qa.closes_at is null or qa.closes_at > now() end
      from quiz_assignments qa where qa.id = p_assignment_id), false)
$$;

-- Worth showing the teacher: still running, or somebody took part.
create or replace function assignment_listed(p_assignment_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select assignment_open(p_assignment_id)
      or exists (select 1 from attempts a where a.quiz_assignment_id = p_assignment_id)
$$;

-- The class's open (self-paced) exam, if it has one.
create or replace function class_open_exam(p_class_id uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select qa.id from quiz_assignments qa
   where qa.class_id = p_class_id and qa.mode = 'self_paced'
     and (qa.closes_at is null or qa.closes_at > now())
   order by qa.created_at desc
   limit 1
$$;

-- The quiz a class would get: the caller's newest quiz made for the class's grade.
create or replace function class_quiz(p_class_id uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select q.id from quizzes q join classes c on c.id = p_class_id
   where q.grade = c.grade and q.archived_at is null
     and (q.owner_teacher_id = auth.uid() or is_owner())
   order by q.created_at desc
   limit 1
$$;

create or replace function assert_quiz_fits_class(p_quiz_id uuid, p_class_id uuid) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if exists (select 1 from quizzes q join classes c on c.id = p_class_id
              where q.id = p_quiz_id and q.grade is not null and q.grade <> c.grade) then
    raise exception 'quiz_wrong_grade' using errcode = 'P0001';
  end if;
end $$;

-- Gives a quiz to a class to take at their own pace (in class or at home).
create or replace function assign_quiz(
  p_quiz_id uuid, p_class_id uuid, p_closes_at timestamptz default null,
  p_max_attempts integer default null, p_show_correct text default 'after_submit'
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_term uuid;
  v_open uuid;
  v_id uuid;
  r record;
begin
  if not can_edit_quiz(p_quiz_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  perform assert_teaches(p_class_id);
  perform assert_quiz_fits_class(p_quiz_id, p_class_id);
  v_term := current_term_id(local_today());
  if v_term is null then
    raise exception 'no_terms' using errcode = 'P0001';
  end if;
  if p_closes_at is not null and p_closes_at <= now() then
    raise exception 'invalid' using errcode = 'P0001';
  end if;
  -- a double click must not open the exam twice
  perform pg_advisory_xact_lock(hashtextextended('class_exam:' || p_class_id, 0));
  v_open := class_open_exam(p_class_id);
  if v_open is not null then
    if (select quiz_id from quiz_assignments where id = v_open) = p_quiz_id then
      raise exception 'quiz_already_open' using errcode = 'P0001';
    end if;
    raise exception 'class_has_open_exam' using errcode = 'P0001';
  end if;
  -- a live lobby nobody joined would put "join the game" in front of the exam
  for r in select ls.id from live_sessions ls join quiz_assignments qa on qa.id = ls.quiz_assignment_id
            where qa.class_id = p_class_id and ls.state <> 'finished'
              and not exists (select 1 from attempts a where a.quiz_assignment_id = qa.id) loop
    perform live_finalize(r.id);
  end loop;
  insert into quiz_assignments (quiz_id, class_id, term_id, mode, opens_at, closes_at, max_attempts,
                                show_correct, leaderboard_enabled, counts_toward_grade, created_by)
  values (p_quiz_id, p_class_id, v_term, 'self_paced', now(), p_closes_at,
          case when p_max_attempts > 0 then least(p_max_attempts, 20) end,
          (case when p_show_correct in ('after_each', 'after_submit', 'never') then p_show_correct
                else 'after_submit' end)::show_correct_policy,
          false, false, auth.uid())
  returning id into v_id;
  return v_id;
end $$;

-- The quiz goes to every class of its grade that has no open exam yet.
-- Returns how many classes got it.
create or replace function assign_quiz_to_grade(
  p_quiz_id uuid, p_closes_at timestamptz default null,
  p_max_attempts integer default null, p_show_correct text default 'after_submit'
) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_grade smallint;
  v_n integer := 0;
  r record;
begin
  if not can_edit_quiz(p_quiz_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  select grade into v_grade from quizzes where id = p_quiz_id;
  if v_grade is null then
    raise exception 'quiz_no_grade' using errcode = 'P0001';
  end if;
  for r in select c.id from classes c join school_years y on y.id = c.school_year_id and y.is_current
            where c.grade = v_grade and c.status = 'active' and teaches_class(c.id)
              and class_open_exam(c.id) is null
            order by length(c.section), c.section loop
    perform assign_quiz(p_quiz_id, r.id, p_closes_at, p_max_attempts, p_show_correct);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- Every class without an open exam gets the newest quiz of its grade (one
-- attempt, answers shown after the exam). Returns how many classes got one.
create or replace function assign_missing_exams() returns integer
language plpgsql security definer set search_path = public as $$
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
    perform assign_quiz(r.quiz_id, r.id, null, 1, 'after_submit');
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- Starts a live game for a class: the lobby opens, and so does the class login.
-- The same game already open in the class is returned instead of a second copy.
create or replace function live_start(p_quiz_id uuid, p_class_id uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_term uuid;
  v_assignment uuid;
  v_live uuid;
  r record;
begin
  if not can_edit_quiz(p_quiz_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  perform assert_teaches(p_class_id);
  perform assert_quiz_fits_class(p_quiz_id, p_class_id);
  v_term := current_term_id(local_today());
  if v_term is null then
    raise exception 'no_terms' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('class_live:' || p_class_id, 0));
  -- students only see a game started in the last 6 hours (student_activities)
  select ls.id into v_live
    from live_sessions ls join quiz_assignments qa on qa.id = ls.quiz_assignment_id
   where qa.class_id = p_class_id and qa.quiz_id = p_quiz_id and ls.state <> 'finished'
     and ls.started_at > now() - interval '6 hours'
   order by ls.started_at desc
   limit 1;
  if v_live is not null then
    perform open_lesson(p_class_id);
    return v_live;
  end if;
  -- one live game per class at a time
  for r in select ls.id from live_sessions ls join quiz_assignments qa on qa.id = ls.quiz_assignment_id
            where qa.class_id = p_class_id and ls.state <> 'finished' loop
    perform live_finalize(r.id);
  end loop;
  insert into quiz_assignments (quiz_id, class_id, term_id, mode, opens_at, max_attempts, show_correct,
                                leaderboard_enabled, counts_toward_grade, created_by)
  values (p_quiz_id, p_class_id, v_term, 'live', now(), 1, 'after_each', true, false, auth.uid())
  returning id into v_assignment;
  insert into live_sessions (quiz_assignment_id, state, started_by)
  values (v_assignment, 'lobby', auth.uid())
  returning id into v_live;
  perform open_lesson(p_class_id);
  return v_live;
end $$;

-- The teacher's quizzes (with the classes each is open in), every class with its
-- open exam, live game and the quiz it would get, and the latest assignments.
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
                               from quizzes q where q.id = class_quiz(c.id)))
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

-- Everything the editor and the quiz page need; the open exam of every class
-- ('class_exams') tells the page which classes can still get this quiz.
create or replace function quiz_detail(p_quiz_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not can_edit_quiz(p_quiz_id) then
    return null;
  end if;
  return (
    select jsonb_build_object(
      'id', q.id, 'title', q.title, 'description', q.description, 'grade', q.grade, 'created_at', q.created_at,
      'duration_min', q.duration_min,
      'questions', coalesce((
        select jsonb_agg(quiz_question_json(q.id, qq.question_id, true) order by qq.position)
          from quiz_questions qq where qq.quiz_id = q.id), '[]'::jsonb),
      'assignments', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id', qa.id, 'mode', qa.mode, 'class_id', qa.class_id, 'class_name', c.name,
                 'created_at', qa.created_at, 'closes_at', qa.closes_at, 'max_attempts', qa.max_attempts,
                 'show_correct', qa.show_correct,
                 'live_id', ls.id, 'live_state', ls.state,
                 'players', (select count(distinct a.student_id) from attempts a where a.quiz_assignment_id = qa.id))
               order by qa.created_at desc)
          from quiz_assignments qa
          join classes c on c.id = qa.class_id
          left join live_sessions ls on ls.quiz_assignment_id = qa.id
         where qa.quiz_id = q.id and teaches_class(qa.class_id) and assignment_listed(qa.id)), '[]'::jsonb),
      'class_exams', coalesce((
        select jsonb_agg(jsonb_build_object('class_id', qa.class_id, 'quiz_id', qa.quiz_id, 'quiz_title', oq.title))
          from classes c
          join school_years y on y.id = c.school_year_id and y.is_current
          join quiz_assignments qa on qa.id = class_open_exam(c.id)
          join quizzes oq on oq.id = qa.quiz_id
         where teaches_class(c.id)), '[]'::jsonb))
      from quizzes q where q.id = p_quiz_id);
end $$;

-- Everything the teacher's analysis page needs, class by class (finished live
-- games nobody joined and closed exams nobody took are left out).
create or replace function quiz_analysis(p_quiz_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not can_edit_quiz(p_quiz_id) then
    return null;
  end if;
  return jsonb_build_object(
    'quiz', (select jsonb_build_object('id', q.id, 'title', q.title, 'grade', q.grade, 'duration_min', q.duration_min,
                                       'total_points', quiz_total_points(q.id))
               from quizzes q where q.id = p_quiz_id),
    'questions', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', s.id, 'position', qq.position, 'type', s.type, 'text', s.prompt ->> 'text',
               'points', coalesce(qq.points_override, s.default_points),
               'blueprint_row', s.blueprint_row, 'level', s.bloom_level)
             order by qq.position)
        from quiz_questions qq join questions s on s.id = qq.question_id
       where qq.quiz_id = p_quiz_id), '[]'::jsonb),
    'classes', coalesce((
      select jsonb_agg(jsonb_build_object(
               'assignment_id', qa.id, 'class_id', c.id, 'class_name', c.name, 'mode', qa.mode,
               'created_at', qa.created_at, 'closes_at', qa.closes_at,
               'students', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'student_id', st.id,
                          'name', coalesce(st.family_initial || '. ', '') || st.first_name,
                          'attempts', (select count(*) from attempts x where x.quiz_assignment_id = qa.id and x.student_id = st.id),
                          'status', a.status, 'score', a.score, 'max_score', a.max_score,
                          'started_at', a.started_at, 'submitted_at', a.submitted_at,
                          'answers', coalesce((select jsonb_object_agg(an.question_id, an.is_correct)
                                                 from answers an where an.attempt_id = a.id), '{}'::jsonb))
                        order by st.first_name, st.family_initial)
                   from students st
                   -- the best handed-in attempt, else the one in progress
                   left join lateral (
                     select * from attempts x
                      where x.quiz_assignment_id = qa.id and x.student_id = st.id
                      order by (x.status <> 'in_progress') desc, x.score desc nulls last, x.attempt_no desc
                      limit 1) a on true
                  where exists (select 1 from enrollments e
                                 where e.student_id = st.id and e.class_id = c.id and e.ended_on is null)
                     or exists (select 1 from attempts x where x.quiz_assignment_id = qa.id and x.student_id = st.id)),
                 '[]'::jsonb))
             order by c.name, qa.created_at desc)
        from quiz_assignments qa join classes c on c.id = qa.class_id
       where qa.quiz_id = p_quiz_id and teaches_class(qa.class_id) and assignment_listed(qa.id)), '[]'::jsonb));
end $$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'assignment_open(uuid)', 'assignment_listed(uuid)', 'class_open_exam(uuid)', 'class_quiz(uuid)',
    'assert_quiz_fits_class(uuid, uuid)', 'assign_quiz(uuid, uuid, timestamptz, integer, text)',
    'assign_quiz_to_grade(uuid, timestamptz, integer, text)', 'assign_missing_exams()',
    'live_start(uuid, uuid)', 'my_quizzes()', 'quiz_detail(uuid)', 'quiz_analysis(uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  -- teacher functions: each one checks the caller itself
  foreach f in array array[
    'assign_quiz(uuid, uuid, timestamptz, integer, text)', 'assign_quiz_to_grade(uuid, timestamptz, integer, text)',
    'assign_missing_exams()', 'live_start(uuid, uuid)', 'my_quizzes()', 'quiz_detail(uuid)', 'quiz_analysis(uuid)'
  ] loop
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
