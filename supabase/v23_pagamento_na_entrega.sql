-- v23: Pagamento na entrega com forma escolhida (dinheiro + troco, Pix, crédito, débito, vale)
-- A loja marca o que aceita; o cliente escolhe; loja e motoboy veem.

alter table lojas add column if not exists formas_entrega text[] not null default array['dinheiro','pix','credito','debito'];
alter table lojas add column if not exists bandeiras_cartao text[] not null default array['Visa','Mastercard','Elo'];
alter table lojas add column if not exists vales_aceitos text[] not null default array[]::text[];
grant select, update (formas_entrega, bandeiras_cartao, vales_aceitos) on lojas to authenticated;
grant select (formas_entrega, bandeiras_cartao, vales_aceitos) on lojas to anon;

alter table pedidos add column if not exists pag_entrega_forma text check (pag_entrega_forma in ('dinheiro','pix','credito','debito','vale'));
alter table pedidos add column if not exists pag_entrega_bandeira text;
alter table pedidos add column if not exists troco_para numeric(10,2);
grant select (pag_entrega_forma, pag_entrega_bandeira, troco_para) on pedidos to authenticated;

create or replace function definir_pagamento_entrega(p_pedido uuid, p_forma text, p_bandeira text, p_troco numeric)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_ped pedidos%rowtype;
  v_loja lojas%rowtype;
begin
  select * into v_ped from pedidos where id = p_pedido and cliente_id = auth.uid();
  if not found then raise exception 'Pedido não encontrado'; end if;
  if v_ped.metodo_pagamento <> 'entrega' then raise exception 'Pedido não é pago na entrega'; end if;
  select * into v_loja from lojas where id = v_ped.loja_id;

  if p_forma = 'vale' then
    if p_bandeira is null or not (p_bandeira = any(v_loja.vales_aceitos)) then raise exception 'A loja não aceita esse vale'; end if;
  elsif not (p_forma = any(v_loja.formas_entrega)) then
    raise exception 'A loja não aceita essa forma de pagamento';
  end if;
  if p_forma in ('credito','debito') and (p_bandeira is null or not (p_bandeira = any(v_loja.bandeiras_cartao))) then
    raise exception 'A loja não aceita essa bandeira';
  end if;
  if p_forma = 'dinheiro' and p_troco is not null and p_troco < v_ped.total_cliente then
    raise exception 'O troco precisa ser para um valor maior que o total';
  end if;

  update pedidos set
    pag_entrega_forma = p_forma,
    pag_entrega_bandeira = case when p_forma in ('credito','debito','vale') then p_bandeira end,
    troco_para = case when p_forma = 'dinheiro' then p_troco end
  where id = p_pedido;
  return 'ok';
end $$;
revoke all on function definir_pagamento_entrega(uuid, text, text, numeric) from public, anon;
grant execute on function definir_pagamento_entrega(uuid, text, text, numeric) to authenticated;

-- Motoboy vê o que cobrar
drop function if exists entregador_destino(uuid);
create function entregador_destino(p_token uuid)
returns table(cliente_lat double precision, cliente_lng double precision, endereco_entrega text, loja_lat double precision, loja_lng double precision, status text,
  metodo_pagamento text, total_cliente numeric, pag_entrega_forma text, pag_entrega_bandeira text, troco_para numeric)
language sql stable security definer set search_path = public as $$
  select p.cliente_lat, p.cliente_lng, p.endereco_entrega, l.latitude, l.longitude, p.status,
         p.metodo_pagamento, p.total_cliente, p.pag_entrega_forma, p.pag_entrega_bandeira, p.troco_para
  from pedidos p join lojas l on l.id = p.loja_id
  where p.token_entregador = p_token and p.status not in ('entregue', 'cancelado');
$$;
grant execute on function entregador_destino(uuid) to anon, authenticated;
