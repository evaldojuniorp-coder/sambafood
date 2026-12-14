-- Aviso de pedido novo para o lojista, mesmo com o app fechado (Expo Push)
create extension if not exists pg_net;

alter table public.lojas add column if not exists push_token text;

create or replace function public.salvar_push_token(p_token text)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.lojas set push_token = nullif(trim(p_token), '') where dono_id = auth.uid();
end $$;
revoke all on function public.salvar_push_token(text) from public, anon;
grant execute on function public.salvar_push_token(text) to authenticated;

create or replace function public.avisar_loja_pedido_novo()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_token text;
begin
  if new.status = 'pendente' and (tg_op = 'INSERT' or old.status is distinct from 'pendente') then
    select push_token into v_token from public.lojas where id = new.loja_id;
    if v_token is not null and v_token like 'ExponentPushToken%' then
      perform net.http_post(
        url := 'https://exp.host/--/api/v2/push/send',
        headers := '{"Content-Type":"application/json","Accept":"application/json"}'::jsonb,
        body := jsonb_build_object(
          'to', v_token,
          'title', '🛎️ Pedido novo!',
          'body', 'Pedido #' || left(new.id::text, 8) || ' - R$ ' || replace(to_char(coalesce(new.total_cliente,0), 'FM999990.00'), '.', ','),
          'sound', 'default',
          'priority', 'high',
          'channelId', 'pedidos'
        )
      );
    end if;
  end if;
  return new;
exception when others then
  return new; -- aviso nunca pode travar o pedido
end $$;

drop trigger if exists push_pedido_novo on public.pedidos;
create trigger push_pedido_novo after insert or update of status on public.pedidos
for each row execute function public.avisar_loja_pedido_novo();
