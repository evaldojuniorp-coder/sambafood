-- v13: lojas favoritas do cliente (cada um só vê e mexe nas próprias)
create table if not exists public.favoritos (
  cliente_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  loja_id uuid not null references public.lojas(id) on delete cascade,
  criado_em timestamptz not null default now(),
  primary key (cliente_id, loja_id)
);
alter table public.favoritos enable row level security;
drop policy if exists favoritos_ver on public.favoritos;
drop policy if exists favoritos_criar on public.favoritos;
drop policy if exists favoritos_apagar on public.favoritos;
create policy favoritos_ver on public.favoritos for select to authenticated using (cliente_id = auth.uid());
create policy favoritos_criar on public.favoritos for insert to authenticated with check (cliente_id = auth.uid());
create policy favoritos_apagar on public.favoritos for delete to authenticated using (cliente_id = auth.uid());
revoke all on public.favoritos from anon;
grant select, insert, delete on public.favoritos to authenticated;
