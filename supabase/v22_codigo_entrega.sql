-- Código de entrega (4 dígitos): o cliente informa ao motoboy, que digita para finalizar.
alter table public.pedidos add column if not exists codigo_entrega text not null
  default lpad((floor(random() * 10000))::int::text, 4, '0');
grant select (codigo_entrega) on public.pedidos to authenticated;

drop function if exists public.entregador_confirmar_entrega(text);
create or replace function public.entregador_confirmar_entrega(p_token text, p_codigo text)
returns text language plpgsql security definer set search_path to 'public' as $$
declare v pedidos%rowtype;
begin
  select * into v from pedidos where token_entregador::text = p_token;
  if not found then return 'nao_encontrado'; end if;
  if v.status <> 'saiu_entrega' then return 'finalizado'; end if;
  if coalesce(trim(p_codigo), '') <> v.codigo_entrega then return 'codigo_errado'; end if;
  update pedidos set status = 'entregue' where id = v.id;
  return 'ok';
end $$;
grant execute on function public.entregador_confirmar_entrega(text, text) to anon, authenticated;
