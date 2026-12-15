-- Jarig database. Wordt bij elke start uitgevoerd; alles is idempotent.

create table if not exists profiles (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  whatsapp_number text,
  whatsapp_verified_at timestamptz,
  whatsapp_opt_in_at timestamptz,
  timezone text not null default 'Europe/Amsterdam',
  notify_time text not null default '09:00',          -- HH:MM, stappen van 15 min
  reminder_offsets int[] not null default '{0}',      -- 0 = dag zelf, 1, 7
  channel_whatsapp boolean not null default false,       -- pas aan na WhatsApp-verificatie
  channel_email boolean not null default true,
  default_tone text not null default 'warm',          -- luchtig | warm | grappig
  default_language text not null default 'nl',        -- nl | en
  onboarded boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists contacts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id) on delete cascade,
  name text not null,
  birth_day smallint not null check (birth_day between 1 and 31),
  birth_month smallint not null check (birth_month between 1 and 12),
  birth_year smallint,
  relation text not null default 'vriend',
  phone text,
  language text,
  tone text,
  notes text,
  reminders_enabled boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists contacts_user_idx on contacts(user_id);
create index if not exists contacts_date_idx on contacts(birth_month, birth_day);

create table if not exists suggestions (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references contacts(id) on delete cascade,
  year smallint not null,
  text text not null,
  source text not null,                               -- ai | template | user
  unique (contact_id, year)
);

create table if not exists reminder_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id) on delete cascade,
  contact_id uuid not null references contacts(id) on delete cascade,
  birthday_date date not null,
  offset_days smallint not null,
  channel text not null,                              -- whatsapp | email
  status text not null,                               -- sent | failed
  attempts smallint not null default 1,
  provider_message_id text,
  error text,
  sent_at timestamptz not null default now(),
  unique (contact_id, birthday_date, offset_days, channel)
);

create table if not exists reminder_links (
  token text primary key,
  user_id uuid not null references profiles(id) on delete cascade,
  contact_id uuid not null references contacts(id) on delete cascade,
  birthday_date date not null,
  expires_at timestamptz not null
);

create table if not exists magic_links (
  token_hash text primary key,
  email text not null,
  expires_at timestamptz not null,
  used_at timestamptz
);

create table if not exists sessions (
  token_hash text primary key,
  user_id uuid not null references profiles(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

alter table profiles alter column channel_whatsapp set default false;

-- Native app (Birthdays, iOS): inloggen met een 6-cijferige code uit dezelfde mail, i.p.v. een webcookie.
alter table magic_links add column if not exists code_hash text;
alter table magic_links add column if not exists attempts smallint not null default 0;
create index if not exists magic_links_email_idx on magic_links(email);

-- AI-suggesties: per gebruiker tellen voor een dagelijkse limiet (kosten in de bèta beheersen, geen betaalmuur).
create table if not exists ai_usage (
  user_id uuid not null references profiles(id) on delete cascade,
  day date not null,
  count int not null default 0,
  primary key (user_id, day)
);
