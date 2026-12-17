-- v10: tempo estimado e nota média da loja (17/12/2026)
alter table public.lojas add column if not exists tempo_preparo_min int not null default 30 check (tempo_preparo_min between 5 and 180);
alter table public.lojas add column if not exists tempo_extra_min int not null default 0 check (tempo_extra_min between 0 and 90);
alter table public.lojas add column if not exists nota_media numeric(2,1);
alter table public.lojas add column if not exists nota_qtd int not null default 0;
grant select (tempo_preparo_min, tempo_extra_min, nota_media, nota_qtd) on public.lojas to anon, authenticated;

-- Lojista não mexe na própria nota
create or replace function public.travar_campos_loja()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if auth.uid() is not null and not eh_admin() and pg_trigger_depth() <= 1 then
    if tg_op = 'INSERT' then
      new.saldo_carteira := 0; new.mp_conectado := false; new.mp_access_token := null;
      new.entrega_bloqueada := false;
      new.nota_media := null; new.nota_qtd := 0;
    else
      new.saldo_carteira := old.saldo_carteira;
      new.mp_conectado := old.mp_conectado;
      new.mp_access_token := old.mp_access_token;
      new.dono_id := old.dono_id;
      new.ativa := old.ativa;
      new.entrega_bloqueada := old.entrega_bloqueada;
      new.nota_media := old.nota_media;
      new.nota_qtd := old.nota_qtd;
    end if;
  end if;
  return new;
end $function$;

-- Recalcula a nota da loja quando um pedido é avaliado
create or replace function public.atualizar_nota_loja()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  update lojas l set nota_media = x.media, nota_qtd = x.qtd
    from (select round(avg(nota)::numeric, 1) media, count(*)::int qtd from pedidos where loja_id = new.loja_id and nota is not null) x
   where l.id = new.loja_id;
  return new;
end $function$;
revoke execute on function public.atualizar_nota_loja() from public, anon, authenticated;
drop trigger if exists trg_nota_loja on public.pedidos;
create trigger trg_nota_loja after update of nota on public.pedidos
  for each row when (new.nota is distinct from old.nota) execute function public.atualizar_nota_loja();

-- Preenche as notas que já existem
update public.lojas l set nota_media = x.media, nota_qtd = x.qtd
  from (select loja_id, round(avg(nota)::numeric, 1) media, count(*)::int qtd from public.pedidos where nota is not null group by loja_id) x
 where l.id = x.loja_id;
