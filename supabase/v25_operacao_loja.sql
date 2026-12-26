-- v25: operação da loja (26/12/2026)
-- 1) Pedido sem aceite em 8 min cancela sozinho (pago pelo app: a função expirar-pedidos devolve o dinheiro)
-- 2) Pausa rápida "cozinha cheia" (pausada_ate)
-- 3) Trocar o motoboy de um pedido em andamento (novo link, o antigo para de funcionar)

-- ---------- 2) Pausa rápida ----------
alter table public.lojas add column if not exists pausada_ate timestamptz;
grant select (pausada_ate) on public.lojas to anon, authenticated;

create or replace function public.loja_aberta_agora(p_loja uuid)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare l record; agora timestamp := now() at time zone 'America/Sao_Paulo'; dia int; minutos int; h jsonb; ontem jsonb;
begin
  select aberta, horario_auto, horarios, horario_abre, horario_fecha, pausada_ate into l from lojas where id = p_loja;
  if not found then return false; end if;
  if l.pausada_ate is not null and l.pausada_ate > now() then return false; end if;
  if not coalesce(l.horario_auto, false) then return coalesce(l.aberta, false); end if;
  dia := extract(dow from agora)::int;
  minutos := extract(hour from agora)::int * 60 + extract(minute from agora)::int;
  if l.horarios is null or l.horarios = '{}'::jsonb then
    h := jsonb_build_object('abre', l.horario_abre, 'fecha', l.horario_fecha);
    ontem := h;
  else
    h := l.horarios -> dia::text;
    ontem := l.horarios -> ((dia + 6) % 7)::text;
  end if;
  return _dentro_horario(h, minutos, false) or _dentro_horario(ontem, minutos, true);
end $$;

-- ---------- 1) Pedido sem aceite ----------
-- Sem pagamento online: cancela aqui mesmo. Pago pelo app: chama a função que estorna no Mercado Pago.
create or replace function public.expirar_pedidos_sem_aceite()
returns void language plpgsql security definer set search_path = public as $$
begin
  update pedidos set status = 'cancelado', cancelado_por = 'sistema',
         motivo_cancelamento = 'A loja não aceitou o pedido a tempo'
   where status = 'pendente' and not coalesce(pago_online, false)
     and coalesce(recebido_em, criado_em) < now() - interval '8 minutes';

  if exists (select 1 from pedidos where status = 'pendente' and coalesce(pago_online, false)
               and coalesce(recebido_em, criado_em) < now() - interval '8 minutes') then
    perform net.http_post(
      url := 'https://jpitwlosmrvkgdlveawt.supabase.co/functions/v1/expirar-pedidos',
      headers := '{"Content-Type":"application/json"}'::jsonb,
      body := '{}'::jsonb
    );
  end if;
end $$;
revoke execute on function public.expirar_pedidos_sem_aceite() from public, anon, authenticated;

do $$ begin perform cron.unschedule('expirar-sem-aceite'); exception when others then null; end $$;
select cron.schedule('expirar-sem-aceite', '* * * * *', 'select public.expirar_pedidos_sem_aceite()');

-- Avisa a loja quando o pedido caiu por falta de aceite
create or replace function public.avisar_loja_expirou()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_dono uuid;
begin
  if new.status = 'cancelado' and old.status = 'pendente' and new.cancelado_por = 'sistema' then
    select dono_id into v_dono from lojas where id = new.loja_id;
    perform _avisar_usuario(v_dono, 'loja', '⏰ Pedido perdido',
      'O pedido #' || upper(left(new.id::text, 6)) || ' foi cancelado porque não foi aceito em 8 minutos.',
      '/sambafood/app/lojista');
  end if;
  return new;
exception when others then return new;
end $$;
revoke execute on function public.avisar_loja_expirou() from public, anon, authenticated;
drop trigger if exists trg_avisar_loja_expirou on public.pedidos;
create trigger trg_avisar_loja_expirou after update of status on public.pedidos
  for each row execute function public.avisar_loja_expirou();

-- ---------- 3) Trocar motoboy ----------
create or replace function public.trocar_entregador(p_pedido uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare p pedidos; v_token uuid := gen_random_uuid();
begin
  select * into p from pedidos where id = p_pedido;
  if not found then raise exception 'Pedido não encontrado'; end if;
  if not (eh_dono_loja(p.loja_id) or eh_admin()) then raise exception 'Sem permissão'; end if;
  if p.status not in ('preparo', 'saiu_entrega') then raise exception 'Este pedido não está em andamento'; end if;
  update pedidos set token_entregador = v_token, entregador_lat = null, entregador_lng = null where id = p_pedido;
  return v_token;
end $$;
revoke execute on function public.trocar_entregador(uuid) from public, anon;
grant execute on function public.trocar_entregador(uuid) to authenticated;
