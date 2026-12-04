-- =============================================================================
-- Tsahim Unaga — migration 9: question navigator and quiz analysis
--
-- 1. Questions can say which blueprint row (topic) and which thinking level
--    (remember … create) they test; the editor and the analysis use them.
-- 2. A self-paced quiz can be answered in any order: attempt_state() moves to
--    any question and lists what is answered; an untimed answer can be changed
--    until the student hands the quiz in with attempt_submit() (or the time is up).
-- 3. quiz_analysis(): every class the quiz was given to, each student's best
--    attempt and which questions they got right, for the teacher's analysis page.
-- Safe to run more than once.
-- =============================================================================

alter table questions add column if not exists blueprint_row text;
alter table questions add column if not exists bloom_level text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'questions_blueprint_row_check') then
    alter table questions add constraint questions_blueprint_row_check check (char_length(blueprint_row) <= 40);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'questions_bloom_level_check') then
    alter table questions add constraint questions_bloom_level_check check (bloom_level in ('remember', 'understand', 'apply', 'analyze', 'evaluate', 'create'));
  end if;
end $$;

-- One question as JSON; the teacher's copy (with the key) also has topic and level.
create or replace function quiz_question_json(p_quiz_id uuid, p_question_id uuid, p_with_key boolean default false)
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
           'id', q.id, 'type', q.type, 'position', qq.position,
           'prompt', q.prompt, 'content', q.content,
           'time_limit', coalesce(qq.time_limit_override, q.default_time_limit_sec),
           'points', coalesce(qq.points_override, q.default_points))
         || case when p_with_key
                 then jsonb_build_object('answer_key', k.answer_key, 'explanation', k.explanation,
                                         'blueprint_row', q.blueprint_row, 'level', q.bloom_level)
                 else '{}'::jsonb end
    from quiz_questions qq
    join questions q on q.id = qq.question_id
    left join question_answer_keys k on k.question_id = q.id
   where qq.quiz_id = p_quiz_id and qq.question_id = p_question_id
$$;

-- Creates or replaces a quiz with its questions (now with blueprint row and level).
create or replace function save_quiz(p_quiz_id uuid, p_quiz jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_quiz uuid := p_quiz_id;
  v_grade smallint;
  v_old uuid[] := '{}';
  v_keep uuid[] := '{}';
  v_qid uuid;
  v_pos integer := 0;
  v_limit integer;
  v_duration smallint;
  v_row text;
  v_level text;
  q jsonb;
begin
  if not is_teacher() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if nullif(trim(p_quiz ->> 'title'), '') is null then
    raise exception 'title_required' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_quiz -> 'questions') is distinct from 'array' or jsonb_array_length(p_quiz -> 'questions') = 0 then
    raise exception 'questions_required' using errcode = 'P0001';
  end if;
  v_grade := case when (p_quiz ->> 'grade') ~ '^[1-5]$' then (p_quiz ->> 'grade')::smallint end;
  v_duration := case when (p_quiz ->> 'duration_min') ~ '^\d{1,3}$'
                      and (p_quiz ->> 'duration_min')::integer between 1 and 180
                     then (p_quiz ->> 'duration_min')::smallint end;

  if v_quiz is null then
    insert into quizzes (owner_teacher_id, title, description, grade, duration_min)
    values (auth.uid(), left(trim(p_quiz ->> 'title'), 120), nullif(left(trim(p_quiz ->> 'description'), 500), ''), v_grade, v_duration)
    returning id into v_quiz;
  else
    if not can_edit_quiz(v_quiz) then
      raise exception 'not_allowed' using errcode = '42501';
    end if;
    update quizzes
       set title = left(trim(p_quiz ->> 'title'), 120),
           description = nullif(left(trim(p_quiz ->> 'description'), 500), ''),
           grade = v_grade,
           duration_min = v_duration
     where id = v_quiz;
    v_old := array(select question_id from quiz_questions where quiz_id = v_quiz);
    delete from quiz_questions where quiz_id = v_quiz;
  end if;

  for q in select * from jsonb_array_elements(p_quiz -> 'questions') loop
    if (q ->> 'type') is null
       or (q ->> 'type') not in ('single_choice', 'multi_choice', 'true_false', 'short_answer', 'ordering', 'matching') then
      raise exception 'invalid' using errcode = 'P0001';
    end if;
    v_pos := v_pos + 1;
    v_limit := case when (q ->> 'time_limit') ~ '^\d{1,3}$' and (q ->> 'time_limit')::integer between 5 and 120
                    then (q ->> 'time_limit')::integer end;
    v_row := nullif(left(trim(coalesce(q ->> 'blueprint_row', '')), 40), '');
    v_level := case when (q ->> 'level') in ('remember', 'understand', 'apply', 'analyze', 'evaluate', 'create') then q ->> 'level' end;
    -- an existing row is reused only when it already belonged to this quiz
    v_qid := case when (q ->> 'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                  then (q ->> 'id')::uuid end;
    if v_qid is not null and (v_qid = any(v_keep) or not (v_qid = any(v_old))) then
      v_qid := null;
    end if;
    if v_qid is null then
      insert into questions (owner_teacher_id, type, prompt, content, default_time_limit_sec, default_points,
                             shuffle_options, grade_from, grade_to, blueprint_row, bloom_level)
      values (auth.uid(), (q ->> 'type')::question_type, coalesce(q -> 'prompt', '{}'), coalesce(q -> 'content', '{}'),
              v_limit, least(greatest(coalesce((q ->> 'points')::numeric, 1), 0), 100), false,
              coalesce(v_grade, 1), coalesce(v_grade, 5), v_row, v_level)
      returning id into v_qid;
    else
      update questions
         set type = (q ->> 'type')::question_type, prompt = coalesce(q -> 'prompt', '{}'),
             content = coalesce(q -> 'content', '{}'), default_time_limit_sec = v_limit,
             default_points = least(greatest(coalesce((q ->> 'points')::numeric, 1), 0), 100),
             grade_from = coalesce(v_grade, 1), grade_to = coalesce(v_grade, 5),
             blueprint_row = v_row, bloom_level = v_level, updated_at = now()
       where id = v_qid;
    end if;
    insert into question_answer_keys (question_id, answer_key, explanation)
    values (v_qid, coalesce(q -> 'answer_key', '{}'), nullif(left(trim(q ->> 'explanation'), 1000), ''))
    on conflict (question_id) do update set answer_key = excluded.answer_key, explanation = excluded.explanation;
    insert into quiz_questions (quiz_id, question_id, position) values (v_quiz, v_qid, v_pos);
    v_keep := v_keep || v_qid;
  end loop;

  -- questions taken out of the quiz go away unless a student already answered them
  delete from questions qs
   where qs.id = any(v_old) and not (qs.id = any(v_keep))
     and not exists (select 1 from answers an where an.question_id = qs.id)
     and not exists (select 1 from quiz_questions qq where qq.question_id = qs.id);
  return v_quiz;
end $$;

-- Grades one answer; an untimed answer can be changed until the quiz is handed in.
create or replace function attempt_answer(
  p_session_id uuid, p_attempt_id uuid, p_question_id uuid, p_response jsonb, p_client_uuid uuid
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v record;
  r record;
  q jsonb;
  v_saved answers%rowtype;
  v_limit integer;
  v_elapsed numeric;
  v_late boolean;
  v_correct boolean;
  v_deadline timestamptz;
begin
  select * into v from session_student(p_session_id);
  if not found then
    return jsonb_build_object('ok', false, 'error', 'no_session');
  end if;
  if p_client_uuid is null or p_response is null or length(p_response::text) > 4000 then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  select a.*, qa.quiz_id, qa.show_correct, qa.closes_at, qz.duration_min into r
    from attempts a join quiz_assignments qa on qa.id = a.quiz_assignment_id
    join quizzes qz on qz.id = qa.quiz_id
   where a.id = p_attempt_id and a.student_id = v.student_id and qa.mode = 'self_paced'
     for update of a;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  if not exists (select 1 from answers where attempt_id = r.id and client_uuid = p_client_uuid) then
    if r.status <> 'in_progress' or (r.closes_at is not null and r.closes_at <= now()) then
      return jsonb_build_object('ok', false, 'error', 'closed');
    end if;
    -- the whole-quiz clock (2 s for the network): time is up, the attempt is closed
    v_deadline := case when r.duration_min is not null
                       then r.started_at + make_interval(mins => r.duration_min) end;
    if v_deadline is not null and now() > v_deadline + interval '2 seconds' then
      perform attempt_finalize(r.id);
      return jsonb_build_object('ok', false, 'error', 'time_up');
    end if;
    if r.current_question_id is distinct from p_question_id then
      return jsonb_build_object('ok', false, 'error', 'stale');
    end if;
    q := quiz_question_json(r.quiz_id, p_question_id, true);
    if q is null then
      return jsonb_build_object('ok', false, 'error', 'stale');
    end if;
    v_limit := (q ->> 'time_limit')::integer;
    v_elapsed := extract(epoch from now() - coalesce(r.current_started_at, now())) * 1000;
    v_late := v_limit is not null and v_elapsed > v_limit * 1000 + 2000;
    v_correct := not v_late and grade_response((q ->> 'type')::question_type, q -> 'answer_key', p_response);
    if exists (select 1 from answers where attempt_id = r.id and question_id = p_question_id) then
      -- a second answer replaces the first, unless the question is timed or the
      -- right answer was already shown to the student
      if v_limit is null and r.show_correct <> 'after_each' then
        update answers
           set response = p_response, is_correct = v_correct,
               points_awarded = case when v_correct then (q ->> 'points')::numeric else 0 end,
               time_ms = least(v_elapsed, 2147483647)::integer, answered_at = now(), client_uuid = p_client_uuid
         where attempt_id = r.id and question_id = p_question_id;
      end if;
    else
      insert into answers (attempt_id, question_id, response, is_correct, points_awarded, time_ms, client_uuid)
      values (r.id, p_question_id, p_response, v_correct,
              case when v_correct then (q ->> 'points')::numeric else 0 end,
              least(v_elapsed, 2147483647)::integer, p_client_uuid)
      on conflict do nothing;
    end if;
  end if;

  select * into v_saved from answers where attempt_id = r.id and question_id = p_question_id;
  if not found then
    select * into v_saved from answers where attempt_id = r.id and client_uuid = p_client_uuid;
  end if;
  q := quiz_question_json(r.quiz_id, v_saved.question_id, true);
  v_limit := (q ->> 'time_limit')::integer;
  return jsonb_build_object(
           'ok', true, 'correct', coalesce(v_saved.is_correct, false), 'points', v_saved.points_awarded,
           'late', not coalesce(v_saved.is_correct, false) and v_limit is not null and v_saved.time_ms > v_limit * 1000 + 2000)
         || case when r.show_correct = 'after_each'
                 then jsonb_build_object('answer_key', q -> 'answer_key', 'explanation', q -> 'explanation')
                 else '{}'::jsonb end;
end $$;

-- Where the student is in a self-paced quiz: the question asked for, the open one,
-- or the next open one; and the numbered list of all questions with what is answered.
create or replace function attempt_state(p_session_id uuid, p_attempt_id uuid, p_question_id uuid default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v record;
  r record;
  v_deadline timestamptz;
  v_nav jsonb;
  v_cur_n integer;
  v_target uuid;
  v_n integer;
  v_q jsonb;
  v_limit integer;
  v_started timestamptz;
  v_mine jsonb;
begin
  select * into v from session_student(p_session_id);
  if not found then
    return jsonb_build_object('ok', false, 'error', 'no_session');
  end if;
  select a.*, qa.quiz_id, qa.show_correct, qa.closes_at, qz.title, qz.duration_min into r
    from attempts a
    join quiz_assignments qa on qa.id = a.quiz_assignment_id
    join quizzes qz on qz.id = qa.quiz_id
   where a.id = p_attempt_id and a.student_id = v.student_id and qa.mode = 'self_paced';
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  v_deadline := case when r.duration_min is not null
                     then r.started_at + make_interval(mins => r.duration_min) end;
  -- handed in, closed or out of time: attempt_next closes it and gives the summary
  if r.status <> 'in_progress' or (r.closes_at is not null and r.closes_at <= now())
     or (v_deadline is not null and v_deadline <= now()) then
    return attempt_next(p_session_id, p_attempt_id);
  end if;

  -- the questions in this student's order, numbered, with what is answered
  select jsonb_agg(jsonb_build_object('id', s.qid, 'n', s.n, 'answered', s.answered) order by s.n) into v_nav
    from (select o.qid, row_number() over (order by o.i)::integer as n,
                 exists (select 1 from answers an where an.attempt_id = r.id and an.question_id = o.qid) as answered
            from (select (e.value #>> '{}')::uuid as qid, e.i
                    from jsonb_array_elements(coalesce(r.question_order, '[]'::jsonb)) with ordinality as e(value, i)
                   where exists (select 1 from quiz_questions qq
                                  where qq.quiz_id = r.quiz_id and qq.question_id = (e.value #>> '{}')::uuid)) o) s;
  v_nav := coalesce(v_nav, '[]'::jsonb);

  select (x ->> 'n')::integer into v_cur_n from jsonb_array_elements(v_nav) x
   where (x ->> 'id')::uuid = r.current_question_id;
  if p_question_id is not null and exists (select 1 from jsonb_array_elements(v_nav) x where (x ->> 'id')::uuid = p_question_id) then
    v_target := p_question_id;                                  -- the student picked it
  elsif v_cur_n is not null and exists (select 1 from jsonb_array_elements(v_nav) x
                                         where (x ->> 'id')::uuid = r.current_question_id and not (x ->> 'answered')::boolean) then
    v_target := r.current_question_id;                          -- still on an open question
  else
    select (x ->> 'id')::uuid into v_target from jsonb_array_elements(v_nav) x   -- the next open one
     where not (x ->> 'answered')::boolean
     order by ((x ->> 'n')::integer <= coalesce(v_cur_n, 0)), (x ->> 'n')::integer
     limit 1;
  end if;

  if v_target is not null then
    if r.current_question_id is distinct from v_target or r.current_started_at is null then
      update attempts set current_question_id = v_target, current_started_at = now() where id = r.id;
      v_started := now();
    else
      v_started := r.current_started_at;
    end if;
    v_q := quiz_question_json(r.quiz_id, v_target, false);
    v_limit := (v_q ->> 'time_limit')::integer;
    select (x ->> 'n')::integer into v_n from jsonb_array_elements(v_nav) x where (x ->> 'id')::uuid = v_target;
    select response into v_mine from answers where attempt_id = r.id and question_id = v_target;
  end if;

  return jsonb_build_object(
    'ok', true, 'done', false, 'title', r.title,
    'index', v_n, 'total', jsonb_array_length(v_nav),
    'answered', (select count(*) from jsonb_array_elements(v_nav) x where (x ->> 'answered')::boolean),
    'nav', v_nav,
    'question', v_q,
    'my_response', v_mine,
    'can_change', v_q is not null and (v_mine is null or (v_limit is null and r.show_correct <> 'after_each')),
    'remaining_ms', case when v_limit is not null and v_mine is null
                         then greatest(0, round(v_limit * 1000 - extract(epoch from now() - v_started) * 1000)) end,
    'duration_min', r.duration_min,
    'exam_remaining_ms', case when v_deadline is not null
                              then greatest(0, round(extract(epoch from v_deadline - now()) * 1000)) end);
end $$;

-- The student hands the quiz in.
create or replace function attempt_submit(p_session_id uuid, p_attempt_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v record;
begin
  select * into v from session_student(p_session_id);
  if not found then
    return jsonb_build_object('ok', false, 'error', 'no_session');
  end if;
  if not exists (select 1 from attempts a join quiz_assignments qa on qa.id = a.quiz_assignment_id
                  where a.id = p_attempt_id and a.student_id = v.student_id and qa.mode = 'self_paced') then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  perform attempt_finalize(p_attempt_id);
  return attempt_next(p_session_id, p_attempt_id);
end $$;

-- Everything the teacher's analysis page needs, class by class.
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
       where qa.quiz_id = p_quiz_id and teaches_class(qa.class_id)), '[]'::jsonb));
end $$;

do $$
declare
  f text;
begin
  foreach f in array array['attempt_state(uuid, uuid, uuid)', 'attempt_submit(uuid, uuid)', 'quiz_analysis(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  -- teacher function: checks the caller itself
  execute 'grant execute on function public.quiz_analysis(uuid) to authenticated';
end $$;
