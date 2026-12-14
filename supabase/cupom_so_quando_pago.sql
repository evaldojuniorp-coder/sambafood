-- Cupom só é gasto quando o pedido vai de verdade para a loja
-- (na entrega: ao criar; online: quando o pagamento é aprovado).
-- Se o pedido for cancelado depois, a verba volta.
alter table public.pedidos add column if not exists cupom_consumido boolean not null default false;

create or replace function public.cupom_movimentar()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.cupom_codigo is null or coalesce(new.desconto_cupom,0) = 0 then return new; end if;
  if not new.cupom_consumido and new.status in ('pendente','preparo','saiu_entrega','entregue')
     and (tg_op = 'INSERT' or old.status in ('aguardando_pagamento')) then
    update cupons set verba_utilizada = verba_utilizada + new.desconto_cupom where codigo = upper(new.cupom_codigo);
    update pedidos set cupom_consumido = true where id = new.id;
  elsif tg_op = 'UPDATE' and new.cupom_consumido and new.status = 'cancelado' and old.status <> 'cancelado' then
    update cupons set verba_utilizada = greatest(0, verba_utilizada - new.desconto_cupom) where codigo = upper(new.cupom_codigo);
    update pedidos set cupom_consumido = false where id = new.id;
  end if;
  return new;
end $$;

drop trigger if exists cupom_movimentar on public.pedidos;
create trigger cupom_movimentar after insert or update of status on public.pedidos
  for each row execute function public.cupom_movimentar();

-- Valida também se ainda tem verba no cupom
create or replace function public.validar_cupom_pedido()
returns trigger language plpgsql security definer set search_path = public as $$
declare c record;
begin
  new.cupom_consumido := false;
  if new.cupom_codigo is null or coalesce(new.desconto_cupom,0) = 0 then
    new.cupom_codigo := null; new.desconto_cupom := 0; new.cupom_pago_por := null;
    return new;
  end if;
  select * into c from cupons where codigo = upper(new.cupom_codigo);
  if not found or not c.ativo then raise exception 'Cupom inválido ou encerrado'; end if;
  if c.loja_id is not null and c.loja_id <> new.loja_id then raise exception 'Este cupom é de outra loja'; end if;
  if new.subtotal_produtos < c.pedido_minimo then raise exception 'Pedido abaixo do mínimo do cupom'; end if;
  new.desconto_cupom := least(new.desconto_cupom, c.valor_desconto);
  if c.verba_utilizada + new.desconto_cupom > c.limite_verba then raise exception 'Cupom esgotado'; end if;
  new.cupom_pago_por := case when c.loja_id is null then 'app' else 'loja' end;
  return new;
end $$;

-- O app não chama mais isso direto
revoke execute on function public.consumir_cupom(text, numeric) from anon, authenticated, public;
