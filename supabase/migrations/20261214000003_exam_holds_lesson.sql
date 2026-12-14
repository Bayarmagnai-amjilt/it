-- =============================================================================
-- Tsahim Unaga — migration 12: a lesson does not end while its exam is going on
--
-- Migration 11 gave a lesson the time of each exam started in it. The teacher
-- asked for more: once an exam has started in a lesson, the lesson must not end
-- by itself until every student in it has finished.
-- * lesson_exam_running(): the class's exam was started that day, and a student
--   logged into the lesson has not finished it: still writing with time left,
--   or not started yet (or on an untimed quiz) and active in the last 15
--   minutes. Running out of time on a timed quiz counts as finished; a login
--   left behind (nothing for 15 minutes) does not hold the lesson.
-- * lesson_is_open(): open as before, or past its planned end while its exam is
--   running. open_lesson_id() and every login check (session_live) use it, so
--   the class keeps showing "lesson going on", nobody is logged out and
--   students can log back in. When everyone has finished, a lesson past its
--   planned end closes by itself as before.
-- * "End lesson" (close_lesson) still ends it at once.
-- Safe to run more than once.
-- =============================================================================

-- The class's open exam was started today and someone logged into the lesson
-- has not finished it.
create or replace function lesson_exam_running(p_lesson_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
      from lesson_sessions l
      join quiz_assignments qa on qa.class_id = l.class_id and qa.mode = 'self_paced'
      join quizzes q on q.id = qa.quiz_id
     where l.id = p_lesson_id and l.opened_at is not null
       and (qa.closes_at is null or qa.closes_at > now())
       -- the exam is under way: someone started it on the lesson's day
       and exists (select 1 from attempts a where a.quiz_assignment_id = qa.id
                      and (a.started_at at time zone 'Asia/Ulaanbaatar')::date = l.held_on)
       and exists (
         select 1 from student_sessions ss
          where ss.lesson_session_id = l.id and ss.ended_at is null
            -- not finished: not handed in, and not out of time on a timed quiz
            and not exists (
              select 1 from attempts a
               where a.quiz_assignment_id = qa.id and a.student_id = ss.student_id
                 and (a.status <> 'in_progress'
                      or (q.duration_min is not null
                          and now() >= a.started_at + make_interval(mins => q.duration_min))))
            and (
              -- writing a timed quiz that still has time
              (q.duration_min is not null
               and exists (select 1 from attempts a
                            where a.quiz_assignment_id = qa.id and a.student_id = ss.student_id
                              and a.status = 'in_progress'))
              -- not started yet (or an untimed quiz): only while still around, so
              -- a login left behind does not hold the lesson open
              or ss.last_seen_at > now() - interval '15 minutes'
              or exists (select 1 from attempts a join answers an on an.attempt_id = a.id
                          where a.quiz_assignment_id = qa.id and a.student_id = ss.student_id
                            and an.answered_at > now() - interval '15 minutes'))))
$$;

-- Today's lesson, started and not ended by the teacher, within its time or
-- kept open by its exam.
create or replace function lesson_is_open(p_lesson_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from lesson_sessions l
     where l.id = p_lesson_id and l.held_on = local_today()
       and l.opened_at is not null and l.closed_at is null
       and (now() < coalesce(l.ends_at, l.opened_at + interval '90 minutes') or lesson_exam_running(l.id)))
$$;

-- A login is good until it expires, or for as long as its lesson stays open.
create or replace function session_live(p_expires_at timestamptz, p_lesson_session_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p_expires_at > now() or (p_lesson_session_id is not null and lesson_is_open(p_lesson_session_id))
$$;

-- The lesson of this class that is open right now (teacher pressed "start"), if any.
create or replace function open_lesson_id(p_class_id uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select id from lesson_sessions
  where class_id = p_class_id
    and held_on = local_today()
    and opened_at is not null
    and closed_at is null
    and lesson_is_open(id)
  order by opened_at desc
  limit 1
$$;

-- The functions below are unchanged except that a login counts as live while
-- its lesson is open (session_live) instead of only until expires_at.

create or replace function class_roster(p_class_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v jsonb;
begin
  perform assert_teaches(p_class_id);
  select coalesce(jsonb_agg(jsonb_build_object(
           'student_id', s.id, 'first_name', s.first_name, 'family_initial', s.family_initial,
           'gender', s.gender,
           'has_picture_password', s.picture_password_hash is not null,
           'online', exists (select 1 from student_sessions ss
                             where ss.student_id = s.id and ss.ended_at is null and session_live(ss.expires_at, ss.lesson_session_id))
         )), '[]'::jsonb)
    into v
  from enrollments e
  join students s on s.id = e.student_id
  where e.class_id = p_class_id and e.ended_on is null and s.status = 'active';
  return v;
end $$;

create or replace function dashboard_summary() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v jsonb;
begin
  if not is_teacher() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  with my as (
    select c.* from classes c join school_years y on y.id = c.school_year_id
    where y.is_current and c.status = 'active' and teaches_class(c.id)
  ),
  att as (
    select ls.held_on,
           case a.status
             when 'present' then 1::numeric
             when 'late' then c.late_coefficient
             when 'absent' then 0::numeric
             else case when c.excused_policy = 'count_present' then 1::numeric end
           end as val
    from attendance a
    join lesson_sessions ls on ls.id = a.lesson_session_id
    join my c on c.id = ls.class_id
    where ls.held_on > local_today() - 14
  ),
  sched as (
    select c.id as class_id, c.name, c.color, c.animal_icon, sl.starts_at, sl.ends_at,
           open_lesson_id(c.id) as open_lesson_id,
           exists (select 1 from attendance a join lesson_sessions ls on ls.id = a.lesson_session_id
                    where ls.class_id = c.id and ls.held_on = local_today()) as attendance_done
    from my c
    join class_schedule_slots sl on sl.class_id = c.id
    where sl.weekday = extract(isodow from local_today())::integer
  )
  select jsonb_build_object(
    'today', local_today(),
    'classes', (select count(*) from my),
    'students', (select count(*) from enrollments e join my c on c.id = e.class_id
                   join students s on s.id = e.student_id
                  where e.ended_on is null and s.status = 'active'),
    'online', (select count(*) from student_sessions ss join my c on c.id = ss.class_id
                where ss.ended_at is null and session_live(ss.expires_at, ss.lesson_session_id)),
    'today_attendance', (select round(avg(val) * 100, 1) from att where held_on = local_today()),
    'week_attendance', (select round(avg(val) * 100, 1) from att where held_on > local_today() - 7),
    'prev_week_attendance', (select round(avg(val) * 100, 1) from att where held_on <= local_today() - 7),
    'schedule', coalesce((select jsonb_agg(to_jsonb(s) order by s.starts_at, s.name) from sched s), '[]'::jsonb)
  ) into v;
  return v;
end $$;

create or replace function student_login(
  p_class_id uuid, p_student_id uuid,
  p_picture_hash text default null, p_class_code text default null,
  p_ip_hash text default null, p_device text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  c classes%rowtype;
  s students%rowtype;
  v_lesson uuid;
  v_mode text;
  v_failed integer;
  v_session uuid;
  v_expires timestamptz;
begin
  select * into c from classes where id = p_class_id and status = 'active';
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  select st.* into s
    from students st
    join enrollments e on e.student_id = st.id and e.ended_on is null
   where st.id = p_student_id and e.class_id = p_class_id and st.status = 'active';
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  v_lesson := open_lesson_id(c.id);
  if v_lesson is not null then
    v_mode := 'lesson';
  elsif c.home_practice_enabled and p_class_code is not null and lower(trim(p_class_code)) = c.class_code then
    v_mode := 'home';
  else
    return jsonb_build_object('ok', false, 'error', 'locked');
  end if;

  if c.picture_password_enabled then
    select count(*) into v_failed from login_attempts
     where student_id = s.id and not succeeded and created_at > now() - interval '10 minutes';
    if v_failed >= 5 then
      return jsonb_build_object('ok', false, 'error', 'too_many_attempts');
    end if;
    if s.picture_password_hash is null then
      -- first login: the student chooses the pictures, but only inside a lesson
      if v_mode = 'home' then
        return jsonb_build_object('ok', false, 'error', 'setup_in_class');
      end if;
      if nullif(p_picture_hash, '') is null then
        return jsonb_build_object('ok', false, 'error', 'picture_required', 'setup', true);
      end if;
      update students set picture_password_hash = p_picture_hash, picture_password_set_at = now()
       where id = s.id;
    else
      if nullif(p_picture_hash, '') is null then
        return jsonb_build_object('ok', false, 'error', 'picture_required', 'setup', false);
      end if;
      if p_picture_hash <> s.picture_password_hash then
        insert into login_attempts (student_id, class_id, ip_hash, succeeded)
        values (s.id, c.id, p_ip_hash, false);
        return jsonb_build_object('ok', false, 'error', 'wrong_picture', 'attempts_left', greatest(4 - v_failed, 0));
      end if;
    end if;
  end if;

  -- one device per student: the earlier session is closed
  update student_sessions set ended_at = now(), end_reason = 'replaced'
   where student_id = s.id and ended_at is null;

  if v_mode = 'lesson' then
    -- a lesson kept open by its exam may be past its planned end
    select case when coalesce(ends_at, opened_at + interval '90 minutes') > now()
                then coalesce(ends_at, opened_at + interval '90 minutes')
                else now() + interval '15 minutes' end into v_expires
      from lesson_sessions where id = v_lesson;
  else
    v_expires := now() + interval '60 minutes';
  end if;

  insert into student_sessions (student_id, class_id, lesson_session_id, device_label, expires_at)
  values (s.id, c.id, v_lesson, left(coalesce(p_device, ''), 120), v_expires)
  returning id into v_session;
  insert into login_attempts (student_id, class_id, ip_hash, succeeded) values (s.id, c.id, p_ip_hash, true);

  return jsonb_build_object('ok', true, 'session_id', v_session, 'expires_at', v_expires, 'mode', v_mode);
end $$;

create or replace function student_session(p_session_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r record;
begin
  select ss.id, ss.student_id, ss.class_id, ss.lesson_session_id, ss.expires_at, ss.ended_at, ss.last_seen_at,
         st.first_name, st.family_initial, st.avatar,
         c.name as class_name, c.grade, c.color, c.animal_icon
    into r
    from student_sessions ss
    join students st on st.id = ss.student_id
    join classes c on c.id = ss.class_id
   where ss.id = p_session_id;
  if not found or r.ended_at is not null then
    return null;
  end if;
  if not session_live(r.expires_at, r.lesson_session_id) then
    update student_sessions set ended_at = now(), end_reason = 'expired' where id = p_session_id;
    return null;
  end if;
  if r.last_seen_at < now() - interval '1 minute' then
    update student_sessions set last_seen_at = now() where id = p_session_id;
  end if;
  return jsonb_build_object(
    'session_id', r.id, 'student_id', r.student_id, 'class_id', r.class_id,
    'first_name', r.first_name, 'family_initial', r.family_initial, 'avatar', r.avatar,
    'class_name', r.class_name, 'grade', r.grade, 'color', r.color, 'animal_icon', r.animal_icon,
    'in_lesson', r.lesson_session_id is not null, 'expires_at', r.expires_at);
end $$;

create or replace function session_student(p_session_id uuid)
returns table (student_id uuid, class_id uuid, in_lesson boolean)
language sql stable security definer set search_path = public as $$
  select ss.student_id, ss.class_id, ss.lesson_session_id is not null
    from student_sessions ss
   where ss.id = p_session_id and ss.ended_at is null and session_live(ss.expires_at, ss.lesson_session_id)
$$;

do $$
declare
  f text;
begin
  foreach f in array array['lesson_exam_running(uuid)', 'lesson_is_open(uuid)', 'session_live(timestamptz, uuid)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
