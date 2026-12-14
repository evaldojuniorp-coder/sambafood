alter table public.lojas add column if not exists horario_auto boolean not null default false;
alter table public.lojas add column if not exists horario_abre text;
alter table public.lojas add column if not exists horario_fecha text;
