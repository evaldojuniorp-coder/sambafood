-- Loja escolhe até 3 categorias (lista fixa estilo iFood).
alter table public.lojas add column if not exists categorias text[] not null default '{}';
grant select (categorias) on public.lojas to anon, authenticated;
