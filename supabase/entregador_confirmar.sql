create or replace function public.entregador_confirmar_entrega(p_token text)
returns boolean language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update pedidos set status = 'entregue'
  where token_entregador::text = p_token and status = 'saiu_entrega';
  get diagnostics n = row_count;
  return n > 0;
end $$;
grant execute on function public.entregador_confirmar_entrega(text) to anon, authenticated;
