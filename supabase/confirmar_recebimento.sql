-- Cliente confirma que recebeu o pedido (só quando já saiu para entrega)
create or replace function public.confirmar_recebimento(p_pedido uuid)
returns boolean language plpgsql security definer set search_path to 'public' as $$
begin
  update pedidos set status = 'entregue'
  where id = p_pedido and cliente_id = auth.uid() and status = 'saiu_entrega';
  return found;
end $$;
grant execute on function public.confirmar_recebimento(uuid) to authenticated;
