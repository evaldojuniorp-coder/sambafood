-- Retirada no local (cliente busca na loja)
alter table public.lojas add column if not exists aceita_retirada boolean not null default false;
alter table public.pedidos add column if not exists tipo_entrega text not null default 'entrega';
do $$ begin
  alter table public.pedidos add constraint pedidos_tipo_entrega_chk check (tipo_entrega in ('entrega','retirada'));
exception when duplicate_object then null; end $$;

create or replace function public.validar_retirada()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.tipo_entrega = 'retirada' then
    if not exists (select 1 from public.lojas where id = new.loja_id and aceita_retirada) then
      raise exception 'Esta loja não aceita retirada no local';
    end if;
    if coalesce(new.valor_entrega, 0) <> 0 then
      raise exception 'Retirada no local não tem taxa de entrega';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists validar_retirada on public.pedidos;
create trigger validar_retirada before insert on public.pedidos
for each row execute function public.validar_retirada();
