-- =====================================================================
-- SambaFood v4: avisos no celular do cliente (app fechado), avisos de
-- mensagem nova para cliente e loja, e proteção de dados das lojas.
-- Rode este arquivo inteiro no Supabase: SQL Editor > New query > Run.
-- Pode rodar mais de uma vez sem problema.
-- =====================================================================

create extension if not exists pg_net;

-- 1) ONDE FICA O "ENDEREÇO" DE AVISO DO CELULAR DO CLIENTE
--    Tabela fechada: o app não lê nem escreve direto, só pelas funções abaixo.
create table if not exists public.push_clientes (
  usuario_id uuid primary key,
  token text not null,
  atualizado_em timestamptz not null default now()
);
alter table public.push_clientes enable row level security; -- sem políticas de propósito
revoke all on public.push_clientes from anon, authenticated;

create or replace function public.salvar_push_token_cliente(p_token text)
returns void language plpgsql security definer set search_path = public as $$
declare v text := nullif(trim(p_token), '');
begin
  if auth.uid() is null or v is null then return; end if;
  -- um celular fica ligado a uma conta só (a última que entrou nele)
  delete from push_clientes where token = v and usuario_id <> auth.uid();
  update lojas set push_token = null where push_token = v;
  insert into push_clientes (usuario_id, token) values (auth.uid(), v)
  on conflict (usuario_id) do update set token = excluded.token, atualizado_em = now();
end $$;
revoke all on function public.salvar_push_token_cliente(text) from public, anon;
grant execute on function public.salvar_push_token_cliente(text) to authenticated;

create or replace function public.limpar_push_token_cliente()
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from push_clientes where usuario_id = auth.uid();
end $$;
revoke all on function public.limpar_push_token_cliente() from public, anon;
grant execute on function public.limpar_push_token_cliente() to authenticated;

-- A loja, ao ligar os avisos, também tira o celular de contas de cliente.
create or replace function public.salvar_push_token(p_token text)
returns void language plpgsql security definer set search_path = public as $$
declare v text := nullif(trim(p_token), '');
begin
  if v is not null then
    update public.lojas set push_token = null where push_token = v and dono_id <> auth.uid();
    delete from public.push_clientes where token = v;
  end if;
  update public.lojas set push_token = v where dono_id = auth.uid();
end $$;
revoke all on function public.salvar_push_token(text) from public, anon;
grant execute on function public.salvar_push_token(text) to authenticated;

-- 2) FUNÇÃO QUE MANDA O AVISO (Expo Push)
create or replace function public.enviar_push(p_token text, p_titulo text, p_corpo text, p_canal text default 'pedidos')
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_token is null or p_token not like 'ExponentPushToken%' then return; end if;
  perform net.http_post(
    url := 'https://exp.host/--/api/v2/push/send',
    headers := '{"Content-Type":"application/json","Accept":"application/json"}'::jsonb,
    body := jsonb_build_object('to', p_token, 'title', p_titulo, 'body', p_corpo,
                               'sound', 'default', 'priority', 'high', 'channelId', p_canal)
  );
exception when others then
  null; -- aviso nunca pode travar nada
end $$;
revoke all on function public.enviar_push(text, text, text, text) from public, anon, authenticated;

-- 3) AVISO AO CLIENTE QUANDO O PEDIDO MUDA
create or replace function public.avisar_cliente_status()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_token text; v_loja text; v_titulo text; v_corpo text;
begin
  if new.status is not distinct from old.status then return new; end if;
  select token into v_token from push_clientes where usuario_id = new.cliente_id;
  if v_token is null then return new; end if;
  select nome into v_loja from lojas where id = new.loja_id;
  v_loja := coalesce(v_loja, 'A loja');

  if new.status = 'preparo' then
    v_titulo := '👨‍🍳 Pedido aceito!';
    v_corpo := v_loja || ' já está preparando o seu pedido.';
  elsif new.status = 'saiu_entrega' and coalesce(new.tipo_entrega, 'entrega') = 'retirada' then
    v_titulo := '🛍️ Pronto para retirar';
    v_corpo := 'Seu pedido está pronto em ' || v_loja || '.';
  elsif new.status = 'saiu_entrega' then
    v_titulo := '🛵 Saiu para entrega!';
    v_corpo := 'Seu pedido de ' || v_loja || ' está a caminho. Acompanhe no app.';
  elsif new.status = 'entregue' then
    v_titulo := '✅ Pedido entregue';
    v_corpo := 'Bom apetite! Depois conta pra gente o que achou.';
  elsif new.status = 'cancelado' then
    v_titulo := 'Pedido cancelado';
    v_corpo := 'Seu pedido de ' || v_loja || ' foi cancelado. Abra o app para ver.';
  else
    return new;
  end if;
  perform enviar_push(v_token, v_titulo, v_corpo, 'pedidos');
  return new;
exception when others then
  return new;
end $$;

drop trigger if exists push_cliente_status on public.pedidos;
create trigger push_cliente_status after update of status on public.pedidos
for each row execute function public.avisar_cliente_status();

-- 4) AVISO DE MENSAGEM NOVA NA CONVERSA DO PEDIDO
--    Loja ou motoboy escreveu -> avisa o cliente.
--    Cliente ou motoboy escreveu -> avisa a loja.
create or replace function public.avisar_msg_pedido()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_cliente uuid; v_loja uuid; v_nome_loja text; v_tok_cli text; v_tok_loja text; v_txt text;
begin
  select p.cliente_id, p.loja_id, l.nome, l.push_token
    into v_cliente, v_loja, v_nome_loja, v_tok_loja
  from pedidos p join lojas l on l.id = p.loja_id where p.id = new.pedido_id;
  v_txt := left(new.texto, 120);

  if new.autor_tipo in ('loja', 'entregador') then
    select token into v_tok_cli from push_clientes where usuario_id = v_cliente;
    perform enviar_push(v_tok_cli,
      case when new.autor_tipo = 'loja' then '💬 ' || coalesce(v_nome_loja, 'A loja') else '💬 Motoboy' end,
      v_txt, 'mensagens');
  end if;
  if new.autor_tipo in ('cliente', 'entregador') then
    perform enviar_push(v_tok_loja,
      case when new.autor_tipo = 'cliente' then '💬 Cliente' else '💬 Motoboy' end
        || ' · pedido #' || left(new.pedido_id::text, 8),
      v_txt, 'mensagens');
  end if;
  return new;
exception when others then
  return new;
end $$;

drop trigger if exists push_msg_pedido on public.mensagens_pedido;
create trigger push_msg_pedido after insert on public.mensagens_pedido
for each row execute function public.avisar_msg_pedido();

-- 5) PROTEÇÃO DOS DADOS DAS LOJAS
--    Ninguém de fora lê mais: endereço de aviso do celular, chaves antigas
--    do Mercado Pago, o WhatsApp e o saldo da loja. O saldo continua aparecendo para o
--    dono da loja e para o admin, pela função saldos_lojas().
revoke select on public.lojas from anon, authenticated;
grant select (id, dono_id, nome, categoria, logo_url, chave_pix, ativa, aberta,
  latitude, longitude, tipo_frete, frete_fixo_valor, frete_gratis_acima,
  frete_base_valor, frete_base_km, frete_adicional_km, raio_maximo_km,
  criado_em, mp_conectado, horario_auto, horario_abre, horario_fecha, horarios,
  aceita_retirada)
on public.lojas to anon, authenticated;

create or replace function public.saldos_lojas()
returns table (id uuid, saldo_carteira numeric)
language sql stable security definer set search_path = public as $$
  select l.id, l.saldo_carteira::numeric from lojas l
  where l.dono_id = auth.uid() or eh_admin();
$$;
revoke all on function public.saldos_lojas() from public, anon;
grant execute on function public.saldos_lojas() to authenticated;
