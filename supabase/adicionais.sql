-- Adicionais por produto (ex.: + carne R$ 5) e observação do cliente por item.
create table if not exists public.produto_adicionais (
  id uuid primary key default gen_random_uuid(),
  produto_id uuid not null references public.produtos(id) on delete cascade,
  loja_id uuid not null references public.lojas(id) on delete cascade,
  nome text not null,
  preco numeric(10,2) not null default 0 check (preco >= 0),
  ativo boolean not null default true,
  criado_em timestamptz not null default now()
);
alter table public.produto_adicionais enable row level security;
drop policy if exists adicional_ler on public.produto_adicionais;
create policy adicional_ler on public.produto_adicionais for select using (true);
drop policy if exists adicional_gerir on public.produto_adicionais;
create policy adicional_gerir on public.produto_adicionais for all
  using (eh_dono_loja(loja_id) or eh_admin())
  with check (eh_dono_loja(loja_id) or eh_admin());
create index if not exists produto_adicionais_produto on public.produto_adicionais(produto_id);

alter table public.pedido_itens add column if not exists observacao text;
alter table public.pedido_itens add column if not exists adicionais jsonb not null default '[]'::jsonb;
