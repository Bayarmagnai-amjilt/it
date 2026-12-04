-- =============================================================================
-- Tsahim Unaga — migration 8: whole-quiz time limit
--
-- A quiz can have a duration in minutes (quizzes.duration_min, null = no limit).
-- A self-paced attempt then ends that many minutes after the student started it:
-- the clock starts when the attempt is created, the server keeps it, and an
-- answer after the deadline is refused and the attempt is closed and scored.
-- Safe to run more than once.
-- =============================================================================

alter table quizzes add column if not exists duration_min smallint;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'quizzes_duration_min_check') then
    alter table quizzes add constraint quizzes_duration_min_check check (duration_min between 1 and 180);
  end if;
end $$;

-- Creates or replaces a quiz with its questions in one go (now with duration_min).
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
    -- an existing row is reused only when it already belonged to this quiz
    v_qid := case when (q ->> 'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                  then (q ->> 'id')::uuid end;
    if v_qid is not null and (v_qid = any(v_keep) or not (v_qid = any(v_old))) then
      v_qid := null;
    end if;
    if v_qid is null then
      insert into questions (owner_teacher_id, type, prompt, content, default_time_limit_sec, default_points,
                             shuffle_options, grade_from, grade_to)
      values (auth.uid(), (q ->> 'type')::question_type, coalesce(q -> 'prompt', '{}'), coalesce(q -> 'content', '{}'),
              v_limit, least(greatest(coalesce((q ->> 'points')::numeric, 1), 0), 100), false,
              coalesce(v_grade, 1), coalesce(v_grade, 5))
      returning id into v_qid;
    else
      update questions
         set type = (q ->> 'type')::question_type, prompt = coalesce(q -> 'prompt', '{}'),
             content = coalesce(q -> 'content', '{}'), default_time_limit_sec = v_limit,
             default_points = least(greatest(coalesce((q ->> 'points')::numeric, 1), 0), 100),
             grade_from = coalesce(v_grade, 1), grade_to = coalesce(v_grade, 5), updated_at = now()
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

-- Everything the editor and the quiz page need (now with duration_min).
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
         where qa.quiz_id = q.id and teaches_class(qa.class_id)), '[]'::jsonb))
      from quizzes q where q.id = p_quiz_id);
end $$;

-- What a student can do now (each quiz now says its duration).
create or replace function student_activities(p_session_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v record;
begin
  select * into v from session_student(p_session_id);
  if not found then
    return null;
  end if;
  return jsonb_build_object(
    'live', (
      select jsonb_build_object('id', ls.id, 'state', ls.state, 'title', q.title)
        from live_sessions ls
        join quiz_assignments qa on qa.id = ls.quiz_assignment_id
        join quizzes q on q.id = qa.quiz_id
       where qa.class_id = v.class_id and ls.state <> 'finished' and ls.started_at > now() - interval '6 hours'
       order by ls.started_at desc
       limit 1),
    'quizzes', coalesce((
      select jsonb_agg(jsonb_build_object(
               'assignment_id', qa.id, 'title', q.title, 'closes_at', qa.closes_at, 'max_attempts', qa.max_attempts,
               'questions', (select count(*) from quiz_questions qq where qq.quiz_id = q.id),
               'total_points', quiz_total_points(q.id),
               'duration_min', q.duration_min,
               'attempts', (select count(*) from attempts a where a.quiz_assignment_id = qa.id and a.student_id = v.student_id),
               'best', (select max(a.score) from attempts a
                         where a.quiz_assignment_id = qa.id and a.student_id = v.student_id and a.status <> 'in_progress'),
               'in_progress', exists (select 1 from attempts a
                                       where a.quiz_assignment_id = qa.id and a.student_id = v.student_id
                                         and a.status = 'in_progress'))
             order by qa.created_at desc)
        from quiz_assignments qa join quizzes q on q.id = qa.quiz_id
       where qa.class_id = v.class_id and qa.mode = 'self_paced' and q.archived_at is null
         and (qa.opens_at is null or qa.opens_at <= now())
         and (qa.closes_at is null or qa.closes_at > now())), '[]'::jsonb));
end $$;

-- The next question, or the summary at the end; closes the attempt when the time is up.
create or replace function attempt_next(p_session_id uuid, p_attempt_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v record;
  r record;
  v_next uuid;
  v_started timestamptz;
  v_q jsonb;
  v_limit integer;
  v_done integer;
  v_deadline timestamptz;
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

  -- a quiz with a duration ends that many minutes after the student started it
  v_deadline := case when r.duration_min is not null
                     then r.started_at + make_interval(mins => r.duration_min) end;
  if r.status = 'in_progress' then
    if (r.closes_at is null or r.closes_at > now()) and (v_deadline is null or v_deadline > now()) then
      select (e.value #>> '{}')::uuid into v_next
        from jsonb_array_elements(coalesce(r.question_order, '[]'::jsonb)) with ordinality as e(value, i)
       where exists (select 1 from quiz_questions qq
                      where qq.quiz_id = r.quiz_id and qq.question_id = (e.value #>> '{}')::uuid)
         and not exists (select 1 from answers an
                          where an.attempt_id = r.id and an.question_id = (e.value #>> '{}')::uuid)
       order by e.i
       limit 1;
      if v_next is not null then
        if r.current_question_id is distinct from v_next or r.current_started_at is null then
          update attempts set current_question_id = v_next, current_started_at = now() where id = r.id;
          v_started := now();
        else
          v_started := r.current_started_at;
        end if;
        v_q := quiz_question_json(r.quiz_id, v_next, false);
        v_limit := (v_q ->> 'time_limit')::integer;
        select count(*) into v_done from answers where attempt_id = r.id;
        return jsonb_build_object(
          'ok', true, 'done', false, 'title', r.title, 'index', v_done + 1,
          'total', (select count(*) from quiz_questions where quiz_id = r.quiz_id),
          'question', v_q,
          'remaining_ms', case when v_limit is not null
                               then greatest(0, round(v_limit * 1000 - extract(epoch from now() - v_started) * 1000)) end,
          'duration_min', r.duration_min,
          'exam_remaining_ms', case when v_deadline is not null
                                    then greatest(0, round(extract(epoch from v_deadline - now()) * 1000)) end);
      end if;
    end if;
    perform attempt_finalize(r.id);
  end if;

  return (
    select jsonb_build_object(
      'ok', true, 'done', true, 'title', r.title, 'score', a.score, 'max_score', a.max_score,
      'time_up', v_deadline is not null and a.submitted_at >= v_deadline,
      'correct', (select count(*) from answers where attempt_id = a.id and is_correct),
      'total', (select count(*) from quiz_questions where quiz_id = r.quiz_id),
      'review', case when r.show_correct in ('after_each', 'after_submit') then coalesce((
        select jsonb_agg(jsonb_build_object(
                 'question', quiz_question_json(r.quiz_id, an.question_id, true),
                 'response', an.response, 'correct', an.is_correct, 'points', an.points_awarded)
               order by qq.position)
          from answers an join quiz_questions qq on qq.quiz_id = r.quiz_id and qq.question_id = an.question_id
         where an.attempt_id = a.id), '[]'::jsonb) end)
      from attempts a where a.id = r.id);
end $$;

-- Grades one answer; refuses answers after the whole-quiz deadline.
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
    insert into answers (attempt_id, question_id, response, is_correct, points_awarded, time_ms, client_uuid)
    values (r.id, p_question_id, p_response, v_correct,
            case when v_correct then (q ->> 'points')::numeric else 0 end,
            least(v_elapsed, 2147483647)::integer, p_client_uuid)
    on conflict do nothing;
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
