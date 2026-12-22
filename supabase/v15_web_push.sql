-- v15: notificações na versão web (PWA) com Web Push + VAPID
-- Inscrições dos navegadores ficam em push_web (cada usuário só vê/apaga as suas).
-- As chaves VAPID ficam no Supabase Vault (a privada NUNCA vai para o repositório):
--   web_push_publica, web_push_privada (inserida à parte), web_push_gancho (gerado aqui)
-- A função enviar_push_web chama a Edge Function enviar-web-push, que criptografa e envia.

create table if not exists public.push_web (
  id bigint generated always as identity primary key,
  usuario_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  papel text not null default 'cliente' check (papel in ('cliente', 'loja')),
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  criado_em timestamptz not null default now()
);
create index if not exists push_web_usuario on public.push_web (usuario_id, papel);

alter table public.push_web enable row level security;
revoke all on public.push_web from anon, authenticated;
grant select, insert, delete on public.push_web to authenticated;

drop policy if exists push_web_ver_minhas on public.push_web;
create policy push_web_ver_minhas on public.push_web for select to authenticated using (usuario_id = auth.uid());
drop policy if exists push_web_criar_minhas on public.push_web;
create policy push_web_criar_minhas on public.push_web for insert to authenticated with check (usuario_id = auth.uid());
drop policy if exists push_web_apagar_minhas on public.push_web;
create policy push_web_apagar_minhas on public.push_web for delete to authenticated using (usuario_id = auth.uid());

-- Salva a inscrição deste navegador (se outro usuário usava o mesmo navegador, passa a ser deste)
create or replace function public.salvar_push_web(p_endpoint text, p_p256dh text, p_auth text, p_papel text default 'cliente')
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'não autenticado'; end if;
  if coalesce(p_endpoint, '') !~ '^https://' or coalesce(p_p256dh, '') = '' or coalesce(p_auth, '') = '' then
    raise exception 'inscrição inválida';
  end if;
  insert into push_web (usuario_id, papel, endpoint, p256dh, auth)
  values (auth.uid(), case when p_papel = 'loja' then 'loja' else 'cliente' end, p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update
    set usuario_id = excluded.usuario_id, papel = excluded.papel, p256dh = excluded.p256dh,
        auth = excluded.auth, criado_em = now();
end $$;
revoke all on function public.salvar_push_web(text, text, text, text) from public, anon;
grant execute on function public.salvar_push_web(text, text, text, text) to authenticated;

create or replace function public.limpar_push_web(p_endpoint text)
returns void language sql security definer set search_path = public as $$
  delete from push_web where endpoint = p_endpoint and usuario_id = auth.uid();
$$;
revoke all on function public.limpar_push_web(text) from public, anon;
grant execute on function public.limpar_push_web(text) to authenticated;

-- Segredo que só o banco e a Edge Function conhecem
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'web_push_gancho') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(24), 'hex'), 'web_push_gancho', 'SambaFood: segredo entre o banco e a função enviar-web-push');
  end if;
  if not exists (select 1 from vault.secrets where name = 'web_push_publica') then
    perform vault.create_secret('BKs-H46tM_fAinCOgf_4KnJqlgoP8IQYIRwoNSlKYPJDqAwSGFFO0dEOncK0Y3Nri_1fpLvCtf0U4P6o6dqdK2c', 'web_push_publica', 'SambaFood: chave pública VAPID');
  end if;
end $$;

-- Só a Edge Function (service_role) lê as chaves
create or replace function public.web_push_config()
returns json language sql security definer set search_path = public as $$
  select json_build_object(
    'publica', (select decrypted_secret from vault.decrypted_secrets where name = 'web_push_publica'),
    'privada', (select decrypted_secret from vault.decrypted_secrets where name = 'web_push_privada'),
    'gancho',  (select decrypted_secret from vault.decrypted_secrets where name = 'web_push_gancho'),
    'contato', 'mailto:sambafood.app@gmail.com'
  );
$$;
revoke all on function public.web_push_config() from public, anon, authenticated;
grant execute on function public.web_push_config() to service_role;

create or replace function public.enviar_push_web(p_usuario uuid, p_papel text, p_titulo text, p_corpo text, p_url text default null, p_tag text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_gancho text;
begin
  if p_usuario is null then return; end if;
  if not exists (select 1 from push_web where usuario_id = p_usuario and (p_papel is null or papel = p_papel)) then return; end if;
  select decrypted_secret into v_gancho from vault.decrypted_secrets where name = 'web_push_gancho';
  perform net.http_post(
    url := 'https://jpitwlosmrvkgdlveawt.supabase.co/functions/v1/enviar-web-push',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-gancho', v_gancho),
    body := jsonb_build_object('usuario', p_usuario, 'papel', p_papel, 'titulo', p_titulo, 'corpo', p_corpo,
                               'url', coalesce(p_url, '/sambafood/app/'), 'tag', p_tag)
  );
exception when others then
  null; -- aviso nunca pode travar nada
end $$;
revoke all on function public.enviar_push_web(uuid, text, text, text, text, text) from public, anon, authenticated;

-- Pedido novo: app (Expo) + navegador do lojista
create or replace function public.avisar_loja_pedido_novo()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_token text; v_dono uuid; v_titulo text; v_corpo text;
begin
  if new.status = 'pendente' and (tg_op = 'INSERT' or old.status is distinct from 'pendente') then
    select push_token, dono_id into v_token, v_dono from public.lojas where id = new.loja_id;
    v_titulo := '🛎️ Pedido novo!';
    v_corpo := 'Pedido #' || left(new.id::text, 8) || ' - R$ ' || replace(to_char(coalesce(new.total_cliente,0), 'FM999990.00'), '.', ',');
    if v_token is not null and v_token like 'ExponentPushToken%' then
      perform net.http_post(
        url := 'https://exp.host/--/api/v2/push/send',
        headers := '{"Content-Type":"application/json","Accept":"application/json"}'::jsonb,
        body := jsonb_build_object('to', v_token, 'title', v_titulo, 'body', v_corpo,
                                   'sound', 'default', 'priority', 'high', 'channelId', 'pedidos')
      );
    end if;
    perform enviar_push_web(v_dono, 'loja', v_titulo, v_corpo, '/sambafood/app/lojista', 'pedido-' || new.id);
  end if;
  return new;
exception when others then
  return new; -- aviso nunca pode travar o pedido
end $$;

-- Status do pedido para o cliente: app (Expo) + navegador
create or replace function public.avisar_cliente_status()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_token text; v_loja text; v_titulo text; v_corpo text;
begin
  if new.status is not distinct from old.status then return new; end if;
  if new.cancelado_por = 'cliente' then return new; end if;
  select token into v_token from push_clientes where usuario_id = new.cliente_id;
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
    v_corpo := 'Seu pedido de ' || v_loja || ' foi cancelado'
      || coalesce(': ' || new.motivo_cancelamento, '') || '.'
      || case when new.estorno_status = 'feito' then ' O valor pago volta para você.' else '' end;
  else
    return new;
  end if;
  perform enviar_push(v_token, v_titulo, v_corpo, 'pedidos');
  perform enviar_push_web(new.cliente_id, 'cliente', v_titulo, v_corpo, '/sambafood/app/cliente', 'pedido-' || new.id);
  return new;
exception when others then
  return new;
end $$;

-- Mensagens do chat do pedido: app (Expo) + navegador
create or replace function public.avisar_msg_pedido()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_cliente uuid; v_loja uuid; v_dono uuid; v_nome_loja text; v_tok_cli text; v_tok_loja text; v_txt text; v_tit text;
begin
  select p.cliente_id, p.loja_id, l.nome, l.push_token, l.dono_id
    into v_cliente, v_loja, v_nome_loja, v_tok_loja, v_dono
  from pedidos p join lojas l on l.id = p.loja_id where p.id = new.pedido_id;
  v_txt := left(new.texto, 120);

  if new.autor_tipo in ('loja', 'entregador') then
    select token into v_tok_cli from push_clientes where usuario_id = v_cliente;
    v_tit := case when new.autor_tipo = 'loja' then '💬 ' || coalesce(v_nome_loja, 'A loja') else '💬 Motoboy' end;
    perform enviar_push(v_tok_cli, v_tit, v_txt, 'mensagens');
    perform enviar_push_web(v_cliente, 'cliente', v_tit, v_txt, '/sambafood/app/cliente', 'chat-' || new.pedido_id);
  end if;
  if new.autor_tipo in ('cliente', 'entregador') then
    v_tit := case when new.autor_tipo = 'cliente' then '💬 Cliente' else '💬 Motoboy' end
        || ' · pedido #' || left(new.pedido_id::text, 8);
    perform enviar_push(v_tok_loja, v_tit, v_txt, 'mensagens');
    perform enviar_push_web(v_dono, 'loja', v_tit, v_txt, '/sambafood/app/lojista', 'chat-' || new.pedido_id);
  end if;
  return new;
exception when others then
  return new;
end $$;

-- A Edge Function (service_role) lê e apaga inscrições expiradas
grant select, delete on public.push_web to service_role;
