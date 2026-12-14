alter table public.pedidos add column if not exists nota smallint check (nota between 1 and 5);
alter table public.pedidos add column if not exists comentario_nota text;
create or replace function public.avaliar_pedido(p_pedido uuid, p_nota int, p_comentario text default null)
returns boolean language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if p_nota < 1 or p_nota > 5 then raise exception 'Nota inválida'; end if;
  update pedidos set nota = p_nota, comentario_nota = nullif(left(trim(coalesce(p_comentario,'')), 300), '')
  where id = p_pedido and cliente_id = auth.uid() and status = 'entregue' and nota is null;
  get diagnostics n = row_count;
  return n > 0;
end $$;
revoke execute on function public.avaliar_pedido(uuid,int,text) from anon, public;
grant execute on function public.avaliar_pedido(uuid,int,text) to authenticated;
