begin;
create schema if not exists arcade_private;
revoke all on schema arcade_private from public, anon, authenticated;

create table if not exists arcade_private.members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('owner', 'player')),
  hearts integer not null default 5 check (hearts between 0 and 5),
  best jsonb not null default '{}',
  unlocked boolean not null default false
);
create table if not exists arcade_private.questions (
  id bigint generated always as identity primary key,
  prompt text not null check (char_length(prompt) between 1 and 500)
);
create table if not exists arcade_private.answers (
  request_id uuid primary key,
  user_id uuid not null references arcade_private.members on delete cascade,
  question_id bigint not null references arcade_private.questions,
  answer text not null check (char_length(answer) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists arcade_answers_rotation on arcade_private.answers (user_id, question_id, created_at desc);
create table if not exists arcade_private.logins (
  session_id uuid primary key,
  user_id uuid not null references arcade_private.members on delete cascade,
  created_at timestamptz not null default now()
);
create table if not exists arcade_private.rounds (
  id uuid primary key,
  user_id uuid not null references arcade_private.members on delete cascade,
  game text not null,
  score integer,
  won boolean,
  created_at timestamptz not null default now()
);
create unique index if not exists arcade_one_round on arcade_private.rounds (user_id) where won is null;

create or replace function public.arcade(action text, payload jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  member arcade_private.members%rowtype;
  next_question arcade_private.questions%rowtype;
  round arcade_private.rounds%rowtype;
  request_id uuid;
  game_name text;
  points integer;
  victory boolean;
  response text;
begin
  select * into member from arcade_private.members where user_id = auth.uid() for update;
  if not found then raise exception 'บัญชีนี้ไม่มีสิทธิ์เข้าเว็บ'; end if;

  if action = 'login' then
    insert into arcade_private.logins(session_id, user_id)
      values ((auth.jwt()->>'session_id')::uuid, member.user_id)
      on conflict do nothing;
  end if;

  if member.role = 'owner' then
    if action = 'add_question' then
      insert into arcade_private.questions(prompt) values (trim(payload->>'prompt'));
    elsif action not in ('login', 'state', 'dashboard') then
      raise exception 'ใช้บัญชีคนเล่นสำหรับคำสั่งนี้';
    end if;
    return jsonb_build_object('role', 'owner',
      'questions', (select coalesce(jsonb_agg(to_jsonb(q) order by q.id desc), '[]')
        from arcade_private.questions q),
      'answers', (select coalesce(jsonb_agg(to_jsonb(a) order by a.created_at desc), '[]')
        from (select q.prompt, a.answer, a.created_at from arcade_private.answers a
          join arcade_private.questions q on q.id = a.question_id
          order by a.created_at desc limit 100 offset least(1000000, greatest(0, coalesce((payload->>'offset')::integer, 0)))) a),
      'logins', (select coalesce(jsonb_agg(to_jsonb(l) order by l.created_at desc), '[]')
        from (select m.role, l.created_at from arcade_private.logins l
          join arcade_private.members m on m.user_id = l.user_id
          order by l.created_at desc limit 100 offset least(1000000, greatest(0, coalesce((payload->>'offset')::integer, 0)))) l));
  end if;

  if action in ('add_question', 'dashboard') then
    raise exception 'ต้องใช้บัญชีเจ้าของ';
  end if;

  if action = 'start' then
    request_id := (payload->>'id')::uuid;
    game_name := payload->>'game';
    if game_name is null or game_name not in ('match','quiz','tap','sequence','math') then
      raise exception 'เกมนี้ไม่มีอยู่';
    end if;
    select * into round from arcade_private.rounds where id = request_id and user_id = member.user_id;
    if found and round.won is not null then raise exception 'รอบนี้จบแล้ว'; end if;
    if not found then
      update arcade_private.rounds set won = false, score = 0
        where user_id = member.user_id and won is null;
      if found then
        update arcade_private.members set hearts = greatest(0, hearts - 1)
          where user_id = member.user_id returning * into member;
      end if;
      if member.hearts > 0 then
        insert into arcade_private.rounds(id, user_id, game)
          values (request_id, member.user_id, game_name);
      end if;
    end if;
  elsif action = 'finish' then
    request_id := (payload->>'id')::uuid;
    select * into round from arcade_private.rounds where id = request_id and user_id = member.user_id;
    if not found then raise exception 'หารอบนี้ไม่พบ'; end if;
    if round.won is null then
      points := least(10000, greatest(0, coalesce((payload->>'score')::integer, 0)));
      victory := points >= case round.game
        when 'match' then 60 when 'quiz' then 30 when 'tap' then 12
        when 'sequence' then 4 when 'math' then 8 end;
      update arcade_private.rounds set won = victory, score = points where id = request_id;
      update arcade_private.members set
        hearts = greatest(0, hearts - case when victory then 0 else 1 end),
        best = jsonb_set(best, array[round.game],
          to_jsonb(greatest(coalesce((best->>round.game)::integer, 0), points))),
        unlocked = unlocked or (round.game = 'match' and victory)
        where user_id = member.user_id returning * into member;
    end if;
  elsif action not in ('login', 'state', 'question', 'answer') then
    raise exception 'คำสั่งไม่ถูกต้อง';
  end if;

  if action in ('question', 'answer') then
    select q.* into next_question from arcade_private.questions q
    left join lateral (select max(a.created_at) as answered_at from arcade_private.answers a
      where a.question_id = q.id and a.user_id = member.user_id) history on true
    order by history.answered_at nulls first, q.id limit 1;
  end if;
  if action = 'answer' then
    request_id := (payload->>'id')::uuid;
    if not exists (select 1 from arcade_private.answers a
      where a.request_id = (payload->>'id')::uuid and a.user_id = member.user_id) then
      response := trim(payload->>'answer');
      if member.hearts >= 5 then raise exception 'หัวใจเต็มแล้ว'; end if;
      if next_question.id is null or next_question.id is distinct from (payload->>'question')::bigint then
        raise exception 'คำถามเปลี่ยนแล้ว กรุณาเปิดหน้าเติมหัวใจใหม่';
      end if;
      insert into arcade_private.answers(request_id, user_id, question_id, answer)
        values (request_id, member.user_id, next_question.id, response);
      update arcade_private.members set hearts = hearts + 1
        where user_id = member.user_id returning * into member;
    end if;
  end if;

  return jsonb_build_object('role', 'player', 'hearts', member.hearts, 'best', member.best,
    'won', case when action = 'finish' then (select r.won from arcade_private.rounds r where r.id = request_id) end,
    'unlocked', member.unlocked, 'question', case when action = 'question' and next_question.id is not null
      then to_jsonb(next_question) end, 'active', exists (select 1 from arcade_private.rounds
      where user_id = member.user_id and won is null));
end;
$$;
revoke all on function public.arcade(text, jsonb) from public, anon;
grant execute on function public.arcade(text, jsonb) to authenticated;
commit;
