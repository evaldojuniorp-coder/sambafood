-- v37: etiqueta ABERTA/FECHADA da lista do cliente segue a mesma regra do pedido
-- (horário/botão, pausa, trava do acerto e dados fiscais; lojas de teste isentas).
create or replace function public.lojas_abertas_agora(p_ids uuid[])
returns setof uuid language sql stable security definer set search_path = public as $$
  select l.id from lojas l where l.id = any(p_ids) and loja_aberta_agora(l.id)
$$;
revoke all on function public.lojas_abertas_agora(uuid[]) from public;
grant execute on function public.lojas_abertas_agora(uuid[]) to anon, authenticated, service_role;
