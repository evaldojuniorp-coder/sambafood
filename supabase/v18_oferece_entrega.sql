-- v18: loja escolhe se oferece entrega e/ou retirada (pelo menos uma ligada)
alter table public.lojas add column if not exists aceita_entrega boolean not null default true;

do $$ begin
  alter table public.lojas add constraint lojas_entrega_ou_retirada_chk check (aceita_entrega or aceita_retirada);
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
  else
    if exists (select 1 from public.lojas where id = new.loja_id and not aceita_entrega) then
      raise exception 'Esta loja não faz entrega no momento, só retirada no local';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists validar_retirada on public.pedidos;
create trigger validar_retirada before insert on public.pedidos
for each row execute function public.validar_retirada();

-- Retirada não tem endereço nem GPS do cliente: colunas aceitam vazio, mas entrega continua exigindo
alter table public.pedidos alter column endereco_entrega drop not null;
alter table public.pedidos alter column cliente_lat drop not null;
alter table public.pedidos alter column cliente_lng drop not null;
do $$ begin
  alter table public.pedidos add constraint pedidos_entrega_tem_endereco_chk
    check (tipo_entrega = 'retirada' or (endereco_entrega is not null and cliente_lat is not null and cliente_lng is not null));
exception when duplicate_object then null; end $$;
