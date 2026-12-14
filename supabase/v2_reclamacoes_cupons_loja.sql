-- =====================================================================
-- SambaFood v2: perfil automático, cupons do lojista, reclamações,
-- e nova regra da entrega (taxa do MP sobre a entrega sai do lojista)
-- =====================================================================

-- 1) Perfil criado automaticamente quando a conta é criada
--    (corrige o erro "pedidos_cliente_id_fkey" de quem ficou sem perfil)
create or replace function public.criar_perfil_novo_usuario()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  insert into perfis (id, nome, telefone, tipo)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'nome', split_part(new.email, '@', 1)),
    new.raw_user_meta_data->>'telefone',
    case when new.raw_user_meta_data->>'tipo' in ('cliente','lojista') then new.raw_user_meta_data->>'tipo' else 'cliente' end
  )
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists ao_criar_usuario on auth.users;
create trigger ao_criar_usuario after insert on auth.users
for each row execute function public.criar_perfil_novo_usuario();

-- Contas antigas que ficaram sem perfil
insert into perfis (id, nome, tipo)
select u.id, split_part(u.email, '@', 1), 'cliente'
from auth.users u left join perfis p on p.id = u.id
where p.id is null;

-- 2) Cupons do lojista (loja_id vazio = cupom do SambaFood)
alter table cupons add column if not exists loja_id uuid references lojas(id) on delete cascade;
alter table cupons add column if not exists criado_em timestamptz default now();

drop policy if exists cupom_lojista on cupons;
create policy cupom_lojista on cupons for all to authenticated
  using (loja_id is not null and eh_dono_loja(loja_id))
  with check (loja_id is not null and eh_dono_loja(loja_id));

-- Quem paga o cupom do pedido: 'app' (SambaFood) ou 'loja'
alter table pedidos add column if not exists cupom_pago_por text;

create or replace function public.validar_cupom_pedido()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare c record;
begin
  if new.cupom_codigo is null or coalesce(new.desconto_cupom,0) = 0 then
    new.cupom_codigo := null; new.desconto_cupom := 0; new.cupom_pago_por := null;
    return new;
  end if;
  select * into c from cupons where codigo = upper(new.cupom_codigo);
  if not found or not c.ativo then raise exception 'Cupom inválido ou encerrado'; end if;
  if c.loja_id is not null and c.loja_id <> new.loja_id then raise exception 'Este cupom é de outra loja'; end if;
  if new.subtotal_produtos < c.pedido_minimo then raise exception 'Pedido abaixo do mínimo do cupom'; end if;
  new.desconto_cupom := least(new.desconto_cupom, c.valor_desconto);
  new.cupom_pago_por := case when c.loja_id is null then 'app' else 'loja' end;
  return new;
end $$;

drop trigger if exists validar_cupom on pedidos;
create trigger validar_cupom before insert on pedidos
for each row execute function public.validar_cupom_pedido();

-- 3) Carteira (positivo = SambaFood deve ao lojista; negativo = lojista deve ao SambaFood)
--    Regras: 5% só dos produtos. R$ 1 do cartão é do app.
--    Cupom do SambaFood sai da parte do app; cupom da loja sai da parte da loja.
--    Taxa do Mercado Pago: a parte sobre a ENTREGA fica com o lojista; o resto, com o app.
create or replace function public.processar_financeiro_pedido()
 returns trigger language plpgsql security definer set search_path to 'public'
as $function$
declare
  v_cupom_app numeric := case when new.cupom_pago_por = 'loja' then 0 else coalesce(new.desconto_cupom,0) end;
  v_perc numeric;
  v_taxa_mp numeric;
  v_parte_app numeric;
begin
  if not (new.status = 'entregue' and old.status <> 'entregue') then
    return new;
  end if;

  if new.metodo_pagamento = 'entrega' then
    update lojas set saldo_carteira = saldo_carteira - (new.comissao_app - v_cupom_app) where id = new.loja_id;

  elsif new.metodo_pagamento in ('pix_online','cartao_online') then
    select case when new.metodo_pagamento = 'pix_online' then coalesce(taxa_mp_pix_percent,0.99)
                else coalesce(taxa_mp_cartao_percent,4.98) end
      into v_perc from config_app where id = 1;
    v_taxa_mp := round(greatest(new.total_cliente - coalesce(new.valor_entrega,0), 0) * coalesce(v_perc,0) / 100, 2);
    v_parte_app := new.comissao_app + coalesce(new.taxa_conveniencia,0) - v_cupom_app - v_taxa_mp;
    if v_parte_app < 0 then
      update lojas set saldo_carteira = saldo_carteira + (-v_parte_app) where id = new.loja_id;
    end if;
  end if;
  return new;
end $function$;

-- 4) Reclamações (cliente fala com a loja; se não resolver, vai pro admin)
create table if not exists reclamacoes (
  id uuid primary key default gen_random_uuid(),
  pedido_id uuid not null references pedidos(id) on delete cascade,
  cliente_id uuid not null references perfis(id),
  loja_id uuid not null references lojas(id) on delete cascade,
  status text not null default 'aberta' check (status in ('aberta','resolvida','com_admin')),
  criado_em timestamptz default now(),
  atualizado_em timestamptz default now(),
  unique (pedido_id)
);
create table if not exists mensagens_reclamacao (
  id uuid primary key default gen_random_uuid(),
  reclamacao_id uuid not null references reclamacoes(id) on delete cascade,
  autor_id uuid not null,
  autor_tipo text not null check (autor_tipo in ('cliente','loja','admin')),
  texto text not null,
  criado_em timestamptz default now()
);
alter table reclamacoes enable row level security;
alter table mensagens_reclamacao enable row level security;

create or replace function public.pode_ver_reclamacao(p_id uuid)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from reclamacoes r where r.id = p_id
    and (r.cliente_id = auth.uid() or eh_dono_loja(r.loja_id) or eh_admin()));
$$;

drop policy if exists recl_ler on reclamacoes;
drop policy if exists recl_criar on reclamacoes;
drop policy if exists recl_editar on reclamacoes;
create policy recl_ler on reclamacoes for select to authenticated
  using (cliente_id = auth.uid() or eh_dono_loja(loja_id) or eh_admin());
create policy recl_criar on reclamacoes for insert to authenticated
  with check (cliente_id = auth.uid() and exists (select 1 from pedidos p where p.id = pedido_id and p.cliente_id = auth.uid() and p.loja_id = reclamacoes.loja_id));
create policy recl_editar on reclamacoes for update to authenticated
  using (cliente_id = auth.uid() or eh_admin())
  with check (cliente_id = auth.uid() or eh_admin());

drop policy if exists msg_ler on mensagens_reclamacao;
drop policy if exists msg_criar on mensagens_reclamacao;
create policy msg_ler on mensagens_reclamacao for select to authenticated
  using (pode_ver_reclamacao(reclamacao_id));
create policy msg_criar on mensagens_reclamacao for insert to authenticated
  with check (autor_id = auth.uid() and pode_ver_reclamacao(reclamacao_id));

-- Quem escreveu é decidido pelo banco (ninguém se passa por outro)
create or replace function public.definir_autor_mensagem()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare r record;
begin
  select * into r from reclamacoes where id = new.reclamacao_id;
  new.autor_tipo := case when eh_admin() then 'admin'
                         when r.cliente_id = auth.uid() then 'cliente'
                         else 'loja' end;
  update reclamacoes set atualizado_em = now() where id = new.reclamacao_id;
  return new;
end $$;
drop trigger if exists autor_mensagem on mensagens_reclamacao;
create trigger autor_mensagem before insert on mensagens_reclamacao
for each row execute function public.definir_autor_mensagem();

-- Tempo real
do $$ begin
  begin alter publication supabase_realtime add table public.reclamacoes; exception when others then null; end;
  begin alter publication supabase_realtime add table public.mensagens_reclamacao; exception when others then null; end;
end $$;
