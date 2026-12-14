-- SambaFood: regras de segurança (RLS), status de pagamento, fotos e Mercado Pago
-- Para desfazer: supabase/seguranca_desfazer.sql
begin;

-- ===== Funções auxiliares =====
create or replace function public.eh_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from perfis where id = auth.uid() and tipo = 'admin');
$$;

create or replace function public.eh_dono_loja(p_loja uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from lojas where id = p_loja and dono_id = auth.uid());
$$;

create or replace function public.pode_ver_pedido(p_pedido uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from pedidos pe join lojas l on l.id = pe.loja_id
    where pe.id = p_pedido and (pe.cliente_id = auth.uid() or l.dono_id = auth.uid())
  ) or eh_admin();
$$;

-- ===== Novo status: aguardando pagamento =====
alter table public.pedidos drop constraint if exists pedidos_status_check;
alter table public.pedidos add constraint pedidos_status_check
  check (status = any (array['aguardando_pagamento','pendente','preparo','saiu_entrega','entregue','cancelado']));

-- ===== Tokens do Mercado Pago fora da tabela pública =====
alter table public.lojas add column if not exists mp_conectado boolean not null default false;

create table if not exists public.lojas_mp (
  loja_id uuid primary key references public.lojas(id) on delete cascade,
  access_token text not null,
  refresh_token text,
  mp_user_id text,
  atualizado_em timestamptz not null default now()
);
alter table public.lojas_mp enable row level security; -- sem políticas: só as funções do servidor acessam

insert into public.lojas_mp (loja_id, access_token, mp_user_id)
  select id, mp_access_token, mp_user_id from public.lojas where mp_access_token is not null
  on conflict (loja_id) do nothing;
update public.lojas set mp_conectado = true where mp_access_token is not null;
update public.lojas set mp_access_token = null;

create table if not exists public.mp_oauth_estados (
  estado text primary key,
  loja_id uuid not null references public.lojas(id) on delete cascade,
  criado_em timestamptz not null default now()
);
alter table public.mp_oauth_estados enable row level security;

-- O app chama isso antes de abrir o login do Mercado Pago (evita alguém ligar a conta dele na loja de outro)
create or replace function public.gerar_estado_mp() returns text
language plpgsql security definer set search_path = public as $$
declare v_loja uuid; v_estado text;
begin
  select id into v_loja from lojas where dono_id = auth.uid();
  if v_loja is null then raise exception 'Loja não encontrada'; end if;
  v_estado := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  delete from mp_oauth_estados where loja_id = v_loja or criado_em < now() - interval '1 hour';
  insert into mp_oauth_estados (estado, loja_id) values (v_estado, v_loja);
  return v_estado;
end $$;

-- ===== Entregador: atualiza só o GPS, via função =====
create or replace function public.atualizar_gps_entregador(p_token uuid, p_lat double precision, p_lng double precision)
returns void language sql security definer set search_path = public as $$
  update pedidos set entregador_lat = p_lat, entregador_lng = p_lng
  where token_entregador = p_token and status = 'saiu_entrega';
$$;

-- ===== Cupom: consumo da verba pelo servidor =====
create or replace function public.consumir_cupom(p_codigo text, p_valor numeric) returns void
language sql security definer set search_path = public as $$
  update cupons set verba_utilizada = verba_utilizada + least(p_valor, valor_desconto)
  where codigo = upper(p_codigo) and verba_utilizada + least(p_valor, valor_desconto) <= limite_verba;
$$;

-- ===== Carteira: só conta comissões de vendas na entrega =====
create or replace function public.processar_financeiro_pedido() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'entregue' and old.status <> 'entregue' and new.metodo_pagamento = 'entrega' then
    update lojas set saldo_carteira = saldo_carteira - new.comissao_app where id = new.loja_id;
  elsif new.status = 'entregue' and old.status <> 'entregue' and new.metodo_pagamento in ('pix_online','cartao_online')
        and coalesce(new.desconto_cupom,0) > new.comissao_app + coalesce(new.taxa_conveniencia,0) then
    -- Cupom maior que a comissão: o split não cobre, o app deve a diferença ao lojista
    update lojas set saldo_carteira = saldo_carteira
      + (new.desconto_cupom - new.comissao_app - coalesce(new.taxa_conveniencia,0)) where id = new.loja_id;
  end if;
  return new;
end $$;

-- ===== Travas: ninguém vira admin nem mexe no próprio saldo =====
create or replace function public.travar_campos_perfil() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.tipo not in ('cliente','lojista') and not eh_admin() and auth.uid() is not null then
      new.tipo := 'cliente';
    end if;
  elsif new.tipo is distinct from old.tipo and not eh_admin() and auth.uid() is not null then
    new.tipo := old.tipo;
  end if;
  return new;
end $$;
drop trigger if exists trava_perfil on public.perfis;
create trigger trava_perfil before insert or update on public.perfis
  for each row execute function public.travar_campos_perfil();

create or replace function public.travar_campos_loja() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not eh_admin() and pg_trigger_depth() <= 1 then
    if tg_op = 'INSERT' then
      new.saldo_carteira := 0; new.mp_conectado := false; new.mp_access_token := null;
    else
      new.saldo_carteira := old.saldo_carteira;
      new.mp_conectado := old.mp_conectado;
      new.mp_access_token := old.mp_access_token;
      new.dono_id := old.dono_id;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trava_loja on public.lojas;
create trigger trava_loja before insert or update on public.lojas
  for each row execute function public.travar_campos_loja();

-- Cliente não muda status/valores do pedido; loja só avança status (não marca como pago)
create or replace function public.travar_campos_pedido() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or eh_admin() then return new; end if;
  if tg_op = 'INSERT' then
    new.pago_online := false;
    new.status := case when new.metodo_pagamento = 'entrega' then 'pendente' else 'aguardando_pagamento' end;
    return new;
  end if;
  if new.pago_online is distinct from old.pago_online
     or new.total_cliente is distinct from old.total_cliente
     or new.comissao_app is distinct from old.comissao_app
     or new.repasse_lojista is distinct from old.repasse_lojista
     or new.cliente_id is distinct from old.cliente_id
     or new.loja_id is distinct from old.loja_id then
    raise exception 'Alteração não permitida';
  end if;
  if old.status = 'aguardando_pagamento' and new.status not in ('aguardando_pagamento','cancelado') then
    raise exception 'Pedido aguardando pagamento';
  end if;
  return new;
end $$;
drop trigger if exists trava_pedido on public.pedidos;
create trigger trava_pedido before insert or update on public.pedidos
  for each row execute function public.travar_campos_pedido();

-- ===== Ligar RLS =====
alter table public.config_app enable row level security;
alter table public.perfis enable row level security;
alter table public.lojas enable row level security;
alter table public.produtos enable row level security;
alter table public.cupons enable row level security;
alter table public.pedidos enable row level security;
alter table public.pedido_itens enable row level security;

-- config_app
drop policy if exists config_ler on public.config_app;
create policy config_ler on public.config_app for select using (true);
drop policy if exists config_admin on public.config_app;
create policy config_admin on public.config_app for all to authenticated using (eh_admin()) with check (eh_admin());

-- perfis
drop policy if exists perfil_ler on public.perfis;
create policy perfil_ler on public.perfis for select to authenticated using (
  id = auth.uid() or eh_admin()
  or exists (select 1 from pedidos pe join lojas l on l.id = pe.loja_id where pe.cliente_id = perfis.id and l.dono_id = auth.uid())
);
drop policy if exists perfil_criar on public.perfis;
create policy perfil_criar on public.perfis for insert to authenticated with check (id = auth.uid());
drop policy if exists perfil_editar on public.perfis;
create policy perfil_editar on public.perfis for update to authenticated using (id = auth.uid() or eh_admin()) with check (id = auth.uid() or eh_admin());

-- lojas
drop policy if exists loja_ler on public.lojas;
create policy loja_ler on public.lojas for select using (true);
drop policy if exists loja_criar on public.lojas;
create policy loja_criar on public.lojas for insert to authenticated with check (dono_id = auth.uid());
drop policy if exists loja_editar on public.lojas;
create policy loja_editar on public.lojas for update to authenticated using (dono_id = auth.uid() or eh_admin()) with check (dono_id = auth.uid() or eh_admin());
drop policy if exists loja_apagar on public.lojas;
create policy loja_apagar on public.lojas for delete to authenticated using (eh_admin());

-- produtos
drop policy if exists produto_ler on public.produtos;
create policy produto_ler on public.produtos for select using (true);
drop policy if exists produto_gerir on public.produtos;
create policy produto_gerir on public.produtos for all to authenticated using (eh_dono_loja(loja_id) or eh_admin()) with check (eh_dono_loja(loja_id) or eh_admin());

-- cupons
drop policy if exists cupom_ler on public.cupons;
create policy cupom_ler on public.cupons for select to authenticated using (true);
drop policy if exists cupom_admin on public.cupons;
create policy cupom_admin on public.cupons for all to authenticated using (eh_admin()) with check (eh_admin());

-- pedidos
drop policy if exists pedido_ler on public.pedidos;
create policy pedido_ler on public.pedidos for select to authenticated using (
  cliente_id = auth.uid() or eh_dono_loja(loja_id) or eh_admin()
);
drop policy if exists pedido_criar on public.pedidos;
create policy pedido_criar on public.pedidos for insert to authenticated with check (cliente_id = auth.uid());
drop policy if exists pedido_editar on public.pedidos;
create policy pedido_editar on public.pedidos for update to authenticated using (
  eh_dono_loja(loja_id) or eh_admin() or (cliente_id = auth.uid() and status = 'aguardando_pagamento')
) with check (
  eh_dono_loja(loja_id) or eh_admin() or (cliente_id = auth.uid() and status in ('aguardando_pagamento','cancelado'))
);

-- pedido_itens
drop policy if exists itens_ler on public.pedido_itens;
create policy itens_ler on public.pedido_itens for select to authenticated using (pode_ver_pedido(pedido_id));
drop policy if exists itens_criar on public.pedido_itens;
create policy itens_criar on public.pedido_itens for insert to authenticated with check (
  exists (select 1 from pedidos where id = pedido_id and cliente_id = auth.uid())
);

-- ===== Fotos dos produtos (Storage) =====
insert into storage.buckets (id, name, public) values ('produtos', 'produtos', true)
  on conflict (id) do update set public = true;
drop policy if exists "fotos produtos leitura" on storage.objects;
create policy "fotos produtos leitura" on storage.objects for select using (bucket_id = 'produtos');
drop policy if exists "fotos produtos envio" on storage.objects;
create policy "fotos produtos envio" on storage.objects for insert to authenticated
  with check (bucket_id = 'produtos' and eh_dono_loja(((storage.foldername(name))[1])::uuid));
drop policy if exists "fotos produtos apagar" on storage.objects;
create policy "fotos produtos apagar" on storage.objects for delete to authenticated
  using (bucket_id = 'produtos' and eh_dono_loja(((storage.foldername(name))[1])::uuid));

grant execute on function public.gerar_estado_mp() to authenticated;
grant execute on function public.atualizar_gps_entregador(uuid, double precision, double precision) to anon, authenticated;
grant execute on function public.consumir_cupom(text, numeric) to authenticated;

commit;
