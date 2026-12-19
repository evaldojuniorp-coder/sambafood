-- v12: destino da entrega para a página do motoboy (mapa com rota no navegador).
-- Só responde com o token da entrega e enquanto o pedido não foi entregue/cancelado.
create or replace function public.entregador_destino(p_token uuid)
returns table (cliente_lat double precision, cliente_lng double precision, endereco_entrega text,
               loja_lat double precision, loja_lng double precision, status text)
language sql stable security definer set search_path = public as $$
  select p.cliente_lat, p.cliente_lng, p.endereco_entrega, l.latitude, l.longitude, p.status
  from pedidos p join lojas l on l.id = p.loja_id
  where p.token_entregador = p_token and p.status not in ('entregue', 'cancelado');
$$;
revoke all on function public.entregador_destino(uuid) from public;
grant execute on function public.entregador_destino(uuid) to anon, authenticated;
