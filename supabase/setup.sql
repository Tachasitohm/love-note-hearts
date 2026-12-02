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
create table if not exists arcade_private.allowed_accounts (
  email text primary key check (email = lower(email)),
  role text not null unique check (role in ('owner', 'player'))
);
alter table arcade_private.allowed_accounts add column if not exists member_id uuid
  references arcade_private.members(user_id) on delete set null;

create or replace function public.arcade_player_email_allowed(address text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from arcade_private.allowed_accounts a
    where a.role = 'player' and a.email = lower(trim(address)));
$$;
revoke all on function public.arcade_player_email_allowed(text) from public;
grant execute on function public.arcade_player_email_allowed(text) to anon, authenticated;

create table if not exists arcade_private.questions (
  id bigint generated always as identity primary key,
  prompt text not null check (char_length(prompt) between 1 and 500)
);
create table if not exists arcade_private.encouragements (
  id bigint generated always as identity primary key,
  body text not null check (char_length(body) between 1 and 1000)
);
alter table arcade_private.encouragements add column if not exists image_url text
  check (char_length(image_url) <= 682700 and image_url ~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$');
create table if not exists arcade_private.encouragement_settings (
  singleton boolean primary key default true check (singleton),
  repeat_messages boolean not null default true
);
insert into arcade_private.encouragement_settings default values on conflict do nothing;

create sequence if not exists arcade_private.encouragement_view_order;
create table if not exists arcade_private.encouragement_views (
  user_id uuid not null references arcade_private.members on delete cascade,
  encouragement_id bigint not null references arcade_private.encouragements on delete cascade,
  view_order bigint not null,
  primary key (user_id, encouragement_id)
);
alter table arcade_private.encouragement_views add column if not exists consecutive_views integer
  not null default 2 check (consecutive_views between 1 and 2);
create table if not exists arcade_private.answers (
  request_id uuid primary key,
  user_id uuid not null references arcade_private.members on delete cascade,
  question_id bigint not null references arcade_private.questions,
  answer text not null check (char_length(answer) between 1 and 1000),
  created_at timestamptz not null default now()
);
alter table arcade_private.answers add column if not exists question_prompt text;
update arcade_private.answers a set question_prompt = q.prompt
  from arcade_private.questions q where a.question_id = q.id and a.question_prompt is null;
alter table arcade_private.answers alter column question_prompt set not null;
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
alter table arcade_private.members add column if not exists levels jsonb not null default '{}';
alter table arcade_private.rounds add column if not exists level integer check (level between 1 and 10);
create unique index if not exists arcade_one_round on arcade_private.rounds (user_id) where won is null;

alter table arcade_private.members add column if not exists heart_refill_due_at timestamptz;
create index if not exists arcade_answers_question on arcade_private.answers (question_id);

create or replace function public.arcade(action text, payload jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  member arcade_private.members%rowtype;
  allowed_role text;
  player_account arcade_private.allowed_accounts%rowtype;
  acting_member_id uuid;
  next_question arcade_private.questions%rowtype;
  next_encouragement arcade_private.encouragements%rowtype;
  last_encouragement_id bigint;
  last_encouragement_count integer;
  repeat_messages boolean;
  round arcade_private.rounds%rowtype;
  request_id uuid;
  game_name text;
  current_level integer;
  points integer;
  victory boolean;
  response text;
  hearts_before integer;
  pending_questions jsonb;
  player_hearts integer;
  next_midnight timestamptz := (date_trunc('day', now() at time zone 'Asia/Bangkok')
    + interval '1 day') at time zone 'Asia/Bangkok';
begin
  if auth.uid() is null then raise exception 'กรุณาเข้าสู่ระบบใหม่'; end if;
  if auth.jwt()->>'is_anonymous' = 'true' then
    select * into player_account from arcade_private.allowed_accounts a
      where a.role = 'player' and a.email = lower(auth.jwt()->'user_metadata'->>'arcade_email')
      for update;
    if not found then raise exception 'อีเมลนี้ไม่มีสิทธิ์เข้าเล่น'; end if;
    allowed_role := 'player';
    acting_member_id := player_account.member_id;
    if acting_member_id is null and action = 'login' then
      acting_member_id := auth.uid();
      insert into arcade_private.members(user_id, role) values (acting_member_id, 'player')
        on conflict (user_id) do nothing;
      update arcade_private.allowed_accounts set member_id = auth.uid() where email = player_account.email;
    end if;
  else
    select a.role into allowed_role from arcade_private.allowed_accounts a
      join auth.users u on a.email = lower(u.email)
      where a.role = 'owner' and u.id = auth.uid() and u.email_confirmed_at is not null
        and auth.jwt()->'amr' @> '[{"method":"password"}]'::jsonb;
    if not found then raise exception 'บัญชีนี้ไม่มีสิทธิ์ Admin'; end if;
    acting_member_id := auth.uid();
    if action = 'login' then
      insert into arcade_private.members(user_id, role) values (acting_member_id, allowed_role)
        on conflict (user_id) do update set role = excluded.role;
    end if;
  end if;
  select * into member from arcade_private.members
    where user_id = acting_member_id and role = allowed_role for update;
  if not found then raise exception 'กรุณาเข้าสู่ระบบใหม่'; end if;

  if action = 'login' then
    insert into arcade_private.logins(session_id, user_id)
      values ((auth.jwt()->>'session_id')::uuid, member.user_id)
      on conflict do nothing;
  end if;

  if member.role = 'owner' then
    if action = 'reset_player_hearts' then
      update arcade_private.members m
        set hearts = 5, heart_refill_due_at = null
        from arcade_private.allowed_accounts a
        where a.role = 'player' and m.role = 'player' and m.user_id = a.member_id;
      if not found then raise exception 'ให้เบบี๋เข้าเกมครั้งแรกก่อนเติมหัวใจ'; end if;
    elsif action = 'add_question' then
      insert into arcade_private.questions(prompt) values (trim(payload->>'prompt'));
    elsif action = 'add_encouragement' then
      insert into arcade_private.encouragements(body, image_url)
        values (trim(payload->>'body'), payload->>'imageUrl');
    elsif action = 'delete_encouragement' then
      delete from arcade_private.encouragements where id = (payload->>'id')::bigint;
    elsif action = 'set_encouragement_repeat' then
      update arcade_private.encouragement_settings
        set repeat_messages = (payload->>'repeat')::boolean where singleton;
    elsif action = 'edit_question' then
      perform 1 from arcade_private.questions
        where id = (payload->>'question')::bigint for update;
      if not found then raise exception 'ไม่พบคำถาม'; end if;
      if exists (select 1 from arcade_private.answers a where a.question_id = (payload->>'question')::bigint) then
        raise exception 'คำถามนี้ถูกตอบแล้ว';
      end if;
      update arcade_private.questions set prompt = trim(payload->>'prompt')
        where id = (payload->>'question')::bigint;
    elsif action not in ('login', 'state', 'dashboard', 'pending_questions') then
      raise exception 'ใช้บัญชีคนเล่นสำหรับคำสั่งนี้';
    end if;
    select coalesce(jsonb_agg(to_jsonb(q) order by q.id desc), '[]')
      into pending_questions from arcade_private.questions q
      where not exists (select 1 from arcade_private.answers a where a.question_id = q.id);
    select case when m.heart_refill_due_at <= now() then 5 else m.hearts end
      into player_hearts
      from arcade_private.allowed_accounts a
      join arcade_private.members m on m.user_id = a.member_id
      where a.role = 'player' and m.role = 'player';
    if action = 'pending_questions' then
      return jsonb_build_object('questions', pending_questions, 'playerHearts', player_hearts);
    end if;
    return jsonb_build_object('role', 'owner',
      'encouragementRepeat', (select config.repeat_messages from arcade_private.encouragement_settings config where config.singleton),
      'encouragements', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'body', e.body, 'image_url', case when e.image_url is not null then 'attached' end) order by e.id desc), '[]')
        from arcade_private.encouragements e),
      'questions', pending_questions,
      'playerHearts', player_hearts,
      'answers', (select coalesce(jsonb_agg(to_jsonb(a) order by a.created_at desc), '[]')
        from (select a.question_prompt as prompt, a.answer, a.created_at from arcade_private.answers a
          order by a.created_at desc limit 100 offset least(1000000, greatest(0, coalesce((payload->>'offset')::integer, 0)))) a),
      'logins', (select coalesce(jsonb_agg(to_jsonb(l) order by l.created_at desc), '[]')
        from (select m.role, l.created_at from arcade_private.logins l
          join arcade_private.members m on m.user_id = l.user_id
          order by l.created_at desc limit 100 offset least(1000000, greatest(0, coalesce((payload->>'offset')::integer, 0)))) l));
  end if;

  if action in ('reset_player_hearts', 'add_question', 'edit_question', 'add_encouragement', 'delete_encouragement', 'set_encouragement_repeat', 'dashboard', 'pending_questions') then
    raise exception 'ต้องใช้บัญชีเจ้าของ';
  end if;

  if member.heart_refill_due_at <= now() then
    update arcade_private.members set hearts = 5, heart_refill_due_at = null
      where user_id = member.user_id returning * into member;
  end if;

  hearts_before := member.hearts;

  if action = 'start' then
    request_id := (payload->>'id')::uuid;
    game_name := payload->>'game';
    if game_name is null or game_name not in ('match','tap','sequence','math','brick') then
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
        current_level := coalesce((member.levels->>game_name)::integer, 1);
        insert into arcade_private.rounds(id, user_id, game, level)
          values (request_id, member.user_id, game_name, current_level);
      end if;
    else
      current_level := coalesce(round.level, 1);
    end if;
  elsif action = 'finish' then
    request_id := (payload->>'id')::uuid;
    select * into round from arcade_private.rounds where id = request_id and user_id = member.user_id;
    if not found then raise exception 'หารอบนี้ไม่พบ'; end if;
    if round.won is null then
      points := least(10000, greatest(0, coalesce((payload->>'score')::integer, 0)));
      victory := points >= case round.game
        when 'match' then case when round.level is null then 60 else 10 * least(8, 4 + (round.level - 1) / 2) end
        when 'quiz' then 30
        when 'tap' then coalesce(9 + round.level * 2, 12)
        when 'sequence' then coalesce(2 + round.level, 4)
        when 'math' then coalesce(4 + round.level, 8)
        when 'brick' then 180
        end;
      update arcade_private.rounds set won = victory, score = points where id = request_id;
      update arcade_private.members set
        hearts = greatest(0, hearts - case when victory then 0 else 1 end),
        best = jsonb_set(best, array[round.game],
          to_jsonb(greatest(coalesce((best->>round.game)::integer, 0), points))),
        levels = case when victory and round.level is not null
          then jsonb_set(levels, array[round.game], to_jsonb(least(10, round.level + 1)))
          else levels end,
        unlocked = unlocked or (round.game = 'match' and victory)
        where user_id = member.user_id returning * into member;
    end if;
  elsif action not in ('login', 'state', 'question', 'answer', 'encouragement') then
    raise exception 'คำสั่งไม่ถูกต้อง';
  end if;

  if action in ('question', 'answer') and member.hearts < 5 then
    select q.* into next_question from arcade_private.questions q
    where not exists (
      select 1 from arcade_private.answers a
      where a.question_id = q.id and a.user_id = member.user_id
    )
    order by q.id limit 1 for update of q;
  end if;
  if action = 'answer' then
    request_id := (payload->>'id')::uuid;
    if not exists (select 1 from arcade_private.answers a
      where a.request_id = (payload->>'id')::uuid and a.user_id = member.user_id) then
      response := trim(payload->>'answer');
      if member.hearts >= 5 then raise exception 'หัวใจเต็มแล้ว'; end if;
      if next_question.id is null or next_question.id is distinct from (payload->>'question')::bigint
        or (payload ? 'questionPrompt' and next_question.prompt is distinct from (payload->>'questionPrompt')) then
        raise exception 'คำถามเปลี่ยนแล้ว กรุณาเปิดหน้าเติมหัวใจใหม่';
      end if;
      insert into arcade_private.answers(request_id, user_id, question_id, answer, question_prompt)
        values (request_id, member.user_id, next_question.id, response, next_question.prompt);
      update arcade_private.members set hearts = hearts + 1
        where user_id = member.user_id returning * into member;
    end if;
  end if;

  if action = 'encouragement' then
    select config.repeat_messages into repeat_messages
      from arcade_private.encouragement_settings config where config.singleton;
    select v.encouragement_id, v.consecutive_views
      into last_encouragement_id, last_encouragement_count
      from arcade_private.encouragement_views v
      where v.user_id = member.user_id
      order by v.view_order desc limit 1;

    if last_encouragement_count = 1 then
      select e.* into next_encouragement from arcade_private.encouragements e
        where e.id = last_encouragement_id for key share;
    end if;
    if next_encouragement.id is null then
      select e.* into next_encouragement from arcade_private.encouragements e
        left join arcade_private.encouragement_views v
          on v.encouragement_id = e.id and v.user_id = member.user_id
        where e.id is distinct from last_encouragement_id and (v.view_order is null or repeat_messages)
        order by v.view_order nulls first, e.id
        limit 1 for key share of e;
    end if;
    if next_encouragement.id is not null then
      insert into arcade_private.encouragement_views (user_id, encouragement_id, view_order, consecutive_views)
        values (member.user_id, next_encouragement.id, nextval('arcade_private.encouragement_view_order'::regclass),
          case when next_encouragement.id = last_encouragement_id then 2 else 1 end)
        on conflict (user_id, encouragement_id) do update
          set view_order = excluded.view_order, consecutive_views = excluded.consecutive_views;
    end if;
  end if;

  if member.hearts = 0 and (hearts_before > 0 or member.heart_refill_due_at is null) then
    update arcade_private.members
      set heart_refill_due_at = least(heart_refill_due_at, next_midnight, now() + interval '6 hours')
      where user_id = member.user_id returning * into member;
  elsif member.hearts < 5 and member.heart_refill_due_at is null then
    update arcade_private.members set heart_refill_due_at = next_midnight
      where user_id = member.user_id returning * into member;
  elsif member.hearts = 5 and member.heart_refill_due_at is not null then
    update arcade_private.members set heart_refill_due_at = null
      where user_id = member.user_id returning * into member;
  end if;

  return jsonb_build_object('role', 'player',
    'refillInMs', case when member.heart_refill_due_at is not null
      then greatest(0, extract(epoch from (member.heart_refill_due_at - now())) * 1000) end, 'hearts', member.hearts, 'best', member.best,
    'levels', member.levels, 'level', current_level,
    'encouragement', case when next_encouragement.id is not null then to_jsonb(next_encouragement) end,
    'won', case when action = 'finish' then (select r.won from arcade_private.rounds r where r.id = request_id) end,
    'unlocked', member.unlocked, 'question', case when action = 'question' and next_question.id is not null
      then to_jsonb(next_question) end, 'active', exists (select 1 from arcade_private.rounds
      where user_id = member.user_id and won is null));
end;
$$;
revoke all on function public.arcade(text, jsonb) from public, anon;
grant execute on function public.arcade(text, jsonb) to authenticated;
commit;
