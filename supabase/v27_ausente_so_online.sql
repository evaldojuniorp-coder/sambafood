-- Cliente que não aparece num pedido pago na entrega:
-- 1ª vez: próximo 1 pedido só pelo app. 2ª vez em diante: próximos 4 pedidos só pelo app.
-- Conta como "pedido" cada pedido pago pelo app que chega como entregue.
drop trigger if exists trg_proteger_so_online on public.perfis;
drop trigger if exists trg_barrar_entrega_so_online on public.pedidos;
drop trigger if exists trg_ausente_bloqueia_entrega on public.pedidos;
alter table public.perfis drop column if exists so_online;
alter table public.perfis drop column if exists so_online_desde;
alter table public.perfis add column if not exists ausencias int not null default 0;
alter table public.perfis add column if not exists so_online_restantes int not null default 0;

create or replace function public._proteger_so_online() returns trigger language plpgsql as $$
begin
  if current_user in ('anon', 'authenticated') then
    new.ausencias := old.ausencias;
    new.so_online_restantes := old.so_online_restantes;
  end if;
  return new;
end $$;
create trigger trg_proteger_so_online before update on public.perfis for each row execute function public._proteger_so_online();

create or replace function public._barrar_entrega_so_online() returns trigger language plpgsql as $$
begin
  if new.metodo_pagamento = 'entrega' and exists (select 1 from perfis where id = new.cliente_id and so_online_restantes > 0) then
    raise exception 'so_online';
  end if;
  return new;
end $$;
create trigger trg_barrar_entrega_so_online before insert on public.pedidos for each row execute function public._barrar_entrega_so_online();

create or replace function public._ausente_bloqueia_entrega() returns trigger language plpgsql security definer set search_path = public as $$
declare v_aus int; v_rest int;
begin
  -- Ausência em pedido pago na entrega
  if new.status = 'cancelado' and old.status <> 'cancelado' and new.metodo_pagamento = 'entrega'
     and new.motivo_cancelamento like 'Cliente não foi encontrado%' then
    update perfis set ausencias = ausencias + 1,
                      so_online_restantes = case when ausencias + 1 = 1 then 1 else 4 end
     where id = new.cliente_id returning ausencias, so_online_restantes into v_aus, v_rest;
    perform _avisar_usuario(new.cliente_id, 'cliente', 'Pagamento na entrega bloqueado',
      'Você não foi encontrado no endereço. ' || case when v_rest = 1 then 'No próximo pedido, pague pelo app.'
        else 'Nos próximos ' || v_rest || ' pedidos, pague pelo app.' end, '/sambafood/app/cliente');
  end if;
  -- Pedido pago pelo app entregue: desconta um do bloqueio
  if new.status = 'entregue' and old.status <> 'entregue' and new.metodo_pagamento <> 'entrega' then
    update perfis set so_online_restantes = so_online_restantes - 1 where id = new.cliente_id and so_online_restantes > 0;
  end if;
  return new;
end $$;
create trigger trg_ausente_bloqueia_entrega after update of status on public.pedidos for each row execute function public._ausente_bloqueia_entrega();
