-- v5: controles do admin sobre as lojas. Rodar DEPOIS do v4.
-- 1) Interruptor "Só mostrar lojas com Mercado Pago" (começa desligado, para testes)
-- 2) Bloquear pagamento na entrega por loja
-- 3) Remover loja do app (ativa = false). Histórico, pedidos e saldo ficam guardados.

alter table public.config_app add column if not exists exigir_mp boolean not null default false;
alter table public.lojas add column if not exists entrega_bloqueada boolean not null default false;

-- O cliente e a loja podem ler a coluna nova
grant select (entrega_bloqueada) on public.lojas to anon, authenticated;

-- O lojista não pode mudar sozinho: saldo, Mercado Pago, dono, ativa e bloqueio
create or replace function public.travar_campos_loja() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not eh_admin() and pg_trigger_depth() <= 1 then
    if tg_op = 'INSERT' then
      new.saldo_carteira := 0; new.mp_conectado := false; new.mp_access_token := null;
      new.entrega_bloqueada := false;
    else
      new.saldo_carteira := old.saldo_carteira;
      new.mp_conectado := old.mp_conectado;
      new.mp_access_token := old.mp_access_token;
      new.dono_id := old.dono_id;
      new.ativa := old.ativa;
      new.entrega_bloqueada := old.entrega_bloqueada;
    end if;
  end if;
  return new;
end $$;

-- Pedido novo só entra se a loja puder receber
create or replace function public.validar_loja_pedido()
 returns trigger language plpgsql security definer set search_path to 'public'
as $function$
declare
  l record;
  v_exigir boolean;
begin
  select ativa, mp_conectado, entrega_bloqueada into l from lojas where id = new.loja_id;
  select coalesce(exigir_mp, false) into v_exigir from config_app where id = 1;
  if l.ativa is not true then
    raise exception 'Esta loja não está recebendo pedidos.';
  end if;
  if coalesce(v_exigir, false) and not l.mp_conectado then
    raise exception 'Esta loja ainda não está recebendo pedidos.';
  end if;
  if new.metodo_pagamento = 'entrega' and l.entrega_bloqueada then
    raise exception 'Esta loja só aceita pagamento pelo app.';
  end if;
  return new;
end $function$;

drop trigger if exists validar_loja_pedido on pedidos;
create trigger validar_loja_pedido before insert on pedidos
for each row execute function public.validar_loja_pedido();
