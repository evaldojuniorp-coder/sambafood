-- v39: aceite automático. Com lojas.aceite_automatico ligado, pedido que chega em "pendente" vai direto para "preparo".
alter table public.lojas add column if not exists aceite_automatico boolean not null default false;

create or replace function public._aceite_automatico() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'pendente' and (tg_op = 'INSERT' or old.status is distinct from 'pendente')
     and exists (select 1 from lojas where id = new.loja_id and aceite_automatico) then
    perform set_config('sambafood.interno', '1', true);
    update pedidos set status = 'preparo' where id = new.id and status = 'pendente';
    perform set_config('sambafood.interno', '', true);
  end if;
  return null;
end $$;
drop trigger if exists zzz_aceite_automatico on public.pedidos;
create trigger zzz_aceite_automatico after insert or update of status on public.pedidos
  for each row execute function public._aceite_automatico();
grant select (aceite_automatico), update (aceite_automatico) on public.lojas to authenticated;
grant select (aceite_automatico) on public.lojas to anon;
