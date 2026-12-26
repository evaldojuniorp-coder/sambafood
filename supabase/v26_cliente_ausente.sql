-- v26: cliente ausente (26/12/2026). Regra igual ao iFood:
-- motoboy toca "Cheguei" perto do endereço (até 300 m), o banco grava GPS, hora e distância (prova),
-- o cliente é avisado e tem 10 minutos. Depois disso o motoboy pode marcar "Cliente não apareceu":
-- o pedido é cancelado SEM reembolso (o cliente pode pedir análise pela Ajuda).

alter table public.pedidos add column if not exists chegou_em timestamptz;
alter table public.pedidos add column if not exists chegou_lat double precision;
alter table public.pedidos add column if not exists chegou_lng double precision;
alter table public.pedidos add column if not exists chegou_dist_m int;
alter table public.pedidos add column if not exists ausente_lat double precision;
alter table public.pedidos add column if not exists ausente_lng double precision;
grant select (chegou_em, chegou_lat, chegou_lng, chegou_dist_m, ausente_lat, ausente_lng) on public.pedidos to authenticated;

create or replace function public._distancia_m(a_lat double precision, a_lng double precision, b_lat double precision, b_lng double precision)
returns int language sql immutable as $$
  select round(2 * 6371000 * asin(sqrt(
    power(sin(radians(b_lat - a_lat) / 2), 2) +
    cos(radians(a_lat)) * cos(radians(b_lat)) * power(sin(radians(b_lng - a_lng) / 2), 2)
  )))::int;
$$;

create or replace function public.entregador_cheguei(p_token text, p_lat double precision, p_lng double precision)
returns text language plpgsql security definer set search_path = public as $$
declare p pedidos%rowtype; v_dist int;
begin
  select * into p from pedidos where token_entregador::text = p_token;
  if not found then return 'nao_encontrado'; end if;
  if p.status <> 'saiu_entrega' then return 'finalizado'; end if;
  if p.chegou_em is not null then return 'ja'; end if;
  if p_lat is null or p_lng is null then return 'sem_gps'; end if;
  if p.cliente_lat is not null and p.cliente_lng is not null then
    v_dist := _distancia_m(p_lat, p_lng, p.cliente_lat, p.cliente_lng);
    if v_dist > 300 then return 'longe:' || v_dist; end if;
  end if;
  update pedidos set chegou_em = now(), chegou_lat = p_lat, chegou_lng = p_lng, chegou_dist_m = v_dist where id = p.id;
  perform _avisar_usuario(p.cliente_id, 'cliente', '🛵 O motoboy chegou!',
    'Ele está no seu endereço. Você tem 10 minutos para receber o pedido.', '/sambafood/app/cliente');
  return 'ok';
end $$;
revoke execute on function public.entregador_cheguei(text, double precision, double precision) from public;
grant execute on function public.entregador_cheguei(text, double precision, double precision) to anon, authenticated;

create or replace function public.entregador_cliente_ausente(p_token text, p_lat double precision, p_lng double precision)
returns text language plpgsql security definer set search_path = public as $$
declare p pedidos%rowtype; v_dono uuid; v_falta int;
begin
  select * into p from pedidos where token_entregador::text = p_token;
  if not found then return 'nao_encontrado'; end if;
  if p.status <> 'saiu_entrega' then return 'finalizado'; end if;
  if p.chegou_em is null then return 'sem_cheguei'; end if;
  v_falta := ceil(extract(epoch from (p.chegou_em + interval '10 minutes' - now())))::int;
  if v_falta > 0 then return 'espere:' || v_falta; end if;
  update pedidos set status = 'cancelado', cancelado_por = 'sistema',
         motivo_cancelamento = 'Cliente não foi encontrado no endereço (o motoboy esperou 10 minutos)',
         ausente_lat = p_lat, ausente_lng = p_lng
   where id = p.id;
  select dono_id into v_dono from lojas where id = p.loja_id;
  perform _avisar_usuario(v_dono, 'loja', '🚪 Cliente não apareceu',
    'Pedido #' || upper(left(p.id::text, 6)) || ' cancelado: o motoboy esperou 10 minutos no endereço. Não há reembolso.',
    '/sambafood/app/lojista');
  return 'ok';
end $$;
revoke execute on function public.entregador_cliente_ausente(text, double precision, double precision) from public;
grant execute on function public.entregador_cliente_ausente(text, double precision, double precision) to anon, authenticated;

-- Destino do motoboy agora diz se ele já marcou "Cheguei"
drop function if exists public.entregador_destino(uuid);
create function public.entregador_destino(p_token uuid)
returns table(cliente_lat double precision, cliente_lng double precision, endereco_entrega text, loja_lat double precision, loja_lng double precision, status text,
  metodo_pagamento text, total_cliente numeric, pag_entrega_forma text, pag_entrega_bandeira text, troco_para numeric, chegou_em timestamptz)
language sql stable security definer set search_path = public as $$
  select p.cliente_lat, p.cliente_lng, p.endereco_entrega, l.latitude, l.longitude, p.status,
         p.metodo_pagamento, p.total_cliente, p.pag_entrega_forma, p.pag_entrega_bandeira, p.troco_para, p.chegou_em
  from pedidos p join lojas l on l.id = p.loja_id
  where p.token_entregador = p_token and p.status not in ('entregue', 'cancelado');
$$;
grant execute on function public.entregador_destino(uuid) to anon, authenticated;
