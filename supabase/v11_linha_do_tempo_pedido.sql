-- v11: linha do tempo do pedido (18/12/2026)
-- Guarda a hora de cada etapa do pedido. Quem marca é o banco (ninguém edita pelo app).
alter table public.pedidos add column if not exists recebido_em timestamptz;   -- loja recebeu (pago ou pagar na entrega)
alter table public.pedidos add column if not exists preparo_em timestamptz;    -- loja aceitou e começou o preparo
alter table public.pedidos add column if not exists saiu_em timestamptz;       -- saiu para entrega / pronto p/ retirar
alter table public.pedidos add column if not exists entregue_em timestamptz;   -- entregue / retirado
alter table public.pedidos add column if not exists cancelado_em timestamptz;

create or replace function public.marcar_tempos_pedido()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if tg_op = 'INSERT' then
    new.recebido_em := null; new.preparo_em := null; new.saiu_em := null;
    new.entregue_em := null; new.cancelado_em := null;
  else
    -- Ninguém mexe nas horas à mão: sempre valem as que o banco marcou
    new.recebido_em := old.recebido_em; new.preparo_em := old.preparo_em; new.saiu_em := old.saiu_em;
    new.entregue_em := old.entregue_em; new.cancelado_em := old.cancelado_em;
    if new.status is not distinct from old.status then return new; end if;
  end if;
  case new.status
    when 'pendente' then new.recebido_em := coalesce(new.recebido_em, now());
    when 'preparo' then new.preparo_em := coalesce(new.preparo_em, now());
    when 'saiu_entrega' then new.saiu_em := coalesce(new.saiu_em, now());
    when 'entregue' then new.entregue_em := coalesce(new.entregue_em, now());
    when 'cancelado' then new.cancelado_em := coalesce(new.cancelado_em, now());
    else null;
  end case;
  return new;
end $function$;
revoke execute on function public.marcar_tempos_pedido() from public, anon, authenticated;

-- Nome começa com "zz" para rodar depois do trava_pedido (que define o status inicial no INSERT)
drop trigger if exists zz_tempos_pedido on public.pedidos;
create trigger zz_tempos_pedido before insert or update on public.pedidos
  for each row execute function public.marcar_tempos_pedido();

grant select (recebido_em, preparo_em, saiu_em, entregue_em, cancelado_em) on public.pedidos to authenticated;
