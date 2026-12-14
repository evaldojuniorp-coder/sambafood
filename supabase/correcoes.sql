-- Rode no Supabase: SQL Editor > New query > cole tudo > Run

-- 1) Coluna para a foto do produto
alter table public.produtos add column if not exists imagem_url text;

-- 2) Pasta (bucket) pública para as fotos dos produtos
insert into storage.buckets (id, name, public)
values ('produtos', 'produtos', true)
on conflict (id) do nothing;

-- 3) Qualquer pessoa pode ver as fotos; só usuário logado pode enviar/apagar
drop policy if exists "fotos produtos leitura" on storage.objects;
create policy "fotos produtos leitura" on storage.objects
  for select using (bucket_id = 'produtos');

drop policy if exists "fotos produtos envio" on storage.objects;
create policy "fotos produtos envio" on storage.objects
  for insert to authenticated with check (bucket_id = 'produtos');

drop policy if exists "fotos produtos apagar" on storage.objects;
create policy "fotos produtos apagar" on storage.objects
  for delete to authenticated using (bucket_id = 'produtos');

-- 4) Novos status de pedido: 'aguardando_pagamento' e 'cancelado'.
-- Se a coluna pedidos.status tiver uma regra (check) limitando os valores,
-- veja o nome dela em Table Editor > pedidos e inclua os dois novos valores.
