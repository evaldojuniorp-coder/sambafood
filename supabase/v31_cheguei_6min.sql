-- v31 (27/12/2026): Cheguei com relógio de 6 minutos.
-- - Espera do motoboy cai de 10 para 6 minutos (entregador_cliente_ausente recusa antes de 6 min).
-- - Push ao cliente no "Cheguei": "Ele espera até HH:MM (horário de Brasília). Seu código é 1234."
-- - "Cliente sem código" agora exige GPS a até 300 m do endereço (como o Cheguei).
-- - Funções do motoboy marcam 'sambafood.interno' para passar pela trava do pedido
--   mesmo se o celular do motoboy estiver logado numa conta (cliente/lojista).
-- - enviar_push manda o canal em data.canal (o app usa para não repetir aviso de mensagem com o app aberto).
-- A coluna pedidos.chegou_em já existe (v26) e é a fonte do relógio (horário do banco).

begin;

-- Trava do pedido: aceita a marca interna das funções do banco
create or replace function public.travar_campos_pedido()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if auth.uid() is null or eh_admin() or coalesce(current_setting('sambafood.interno', true), '') = '1' then return new; end if;
  if tg_op = 'INSERT' then
    new.pago_online := false;
    new.status := case when new.metodo_pagamento = 'entrega' then 'pendente' else 'aguardando_pagamento' end;
    return new;
  end if;
  if new.pago_online is distinct from old.pago_online
     or new.total_cliente is distinct from old.total_cliente
     or new.subtotal_produtos is distinct from old.subtotal_produtos
     or new.valor_entrega is distinct from old.valor_entrega
     or new.taxa_conveniencia is distinct from old.taxa_conveniencia
     or new.desconto_cupom is distinct from old.desconto_cupom
     or new.cupom_codigo is distinct from old.cupom_codigo
     or new.metodo_pagamento is distinct from old.metodo_pagamento
     or new.tipo_entrega is distinct from old.tipo_entrega
     or new.comissao_app is distinct from old.comissao_app
     or new.repasse_lojista is distinct from old.repasse_lojista
     or new.cliente_id is distinct from old.cliente_id
     or new.loja_id is distinct from old.loja_id
     or new.mp_pagamento_id is distinct from old.mp_pagamento_id
     or new.pix_copia_cola is distinct from old.pix_copia_cola
     or new.pix_qr_base64 is distinct from old.pix_qr_base64
     or new.estorno_status is distinct from old.estorno_status then
    raise exception 'Alteração não permitida';
  end if;
  if new.status is distinct from old.status then
    -- Cancelar pedido que já está na loja: só pela função cancelar-pedido (ela devolve o dinheiro)
    if not (
      (old.status = 'aguardando_pagamento' and new.status = 'cancelado')
      or (old.status = 'pendente' and new.status = 'preparo')
      or (old.status = 'preparo' and new.status = 'saiu_entrega')
      or (old.status = 'saiu_entrega' and new.status = 'entregue')
    ) then
      raise exception 'Mudança de status não permitida';
    end if;
    if new.status = 'cancelado' then
      new.cancelado_por := 'cliente';
      new.motivo_cancelamento := coalesce(new.motivo_cancelamento, 'Pagamento não concluído');
    end if;
  end if;
  return new;
end $function$;

-- Push nativo leva o canal em data (pedidos / mensagens)
create or replace function public.enviar_push(p_token text, p_titulo text, p_corpo text, p_canal text default 'pedidos')
 returns void language plpgsql security definer set search_path to 'public' as $function$
begin
  if p_token is null or p_token not like 'ExponentPushToken%' then return; end if;
  perform net.http_post(
    url := 'https://exp.host/--/api/v2/push/send',
    headers := '{"Content-Type":"application/json","Accept":"application/json"}'::jsonb,
    body := jsonb_build_object('to', p_token, 'title', p_titulo, 'body', p_corpo,
                               'sound', 'default', 'priority', 'high', 'channelId', p_canal,
                               'data', jsonb_build_object('canal', p_canal))
  );
exception when others then
  null; -- aviso nunca pode travar nada
end $function$;

-- Cheguei: grava a hora do banco e avisa o cliente com o horário limite e o código
create or replace function public.entregador_cheguei(p_token text, p_lat double precision, p_lng double precision)
returns text language plpgsql security definer set search_path = public as $$
declare p pedidos%rowtype; v_dist int; v_chegou timestamptz := now(); v_ate text; v_tok text; v_corpo text;
begin
  select * into p from pedidos where token_entregador::text = p_token;
  if not found then return 'nao_encontrado'; end if;
  if p.status <> 'saiu_entrega' then return 'finalizado'; end if;
  if p.chegou_em is not null then return 'ja'; end if;
  if p_lat is null or p_lng is null then return 'sem_gps'; end if;
  if p.cliente_lat is not null and p.cliente_lng is not null then
    v_dist := _distancia_m(p_lat, p_lng, p.cliente_lat, p.cliente_lng);
    if v_dist > 300 then return 'longe:' || v_dist; end if;
  end if;
  perform set_config('sambafood.interno', '1', true);
  update pedidos set chegou_em = v_chegou, chegou_lat = p_lat, chegou_lng = p_lng, chegou_dist_m = v_dist where id = p.id;
  perform set_config('sambafood.interno', '', true);
  v_ate := to_char((v_chegou + interval '6 minutes') at time zone 'America/Sao_Paulo', 'HH24:MI');
  v_corpo := 'Ele espera até ' || v_ate || ' (horário de Brasília).'
    || case when p.codigo_entrega is not null then ' Seu código é ' || p.codigo_entrega || '.' else '' end;
  select token into v_tok from push_clientes where usuario_id = p.cliente_id;
  perform enviar_push(v_tok, 'O motoboy chegou!', v_corpo, 'pedidos');
  perform enviar_push_web(p.cliente_id, 'cliente', 'O motoboy chegou!', v_corpo, '/sambafood/app/cliente', 'chegou-' || p.id);
  return 'ok';
end $$;
revoke execute on function public.entregador_cheguei(text, double precision, double precision) from public;
grant execute on function public.entregador_cheguei(text, double precision, double precision) to anon, authenticated;

-- Ninguém apareceu: só depois de 6 minutos do Cheguei (hora do banco). Sem reembolso.
-- A penalidade de pedido pago na entrega segue no gatilho _ausente_bloqueia_entrega (v27),
-- que procura o motivo começando por 'Cliente não foi encontrado'.
create or replace function public.entregador_cliente_ausente(p_token text, p_lat double precision, p_lng double precision)
returns text language plpgsql security definer set search_path = public as $$
declare p pedidos%rowtype; v_dono uuid; v_falta int;
begin
  select * into p from pedidos where token_entregador::text = p_token;
  if not found then return 'nao_encontrado'; end if;
  if p.status <> 'saiu_entrega' then return 'finalizado'; end if;
  if p.chegou_em is null then return 'sem_cheguei'; end if;
  v_falta := ceil(extract(epoch from (p.chegou_em + interval '6 minutes' - now())))::int;
  if v_falta > 0 then return 'espere:' || v_falta; end if;
  perform set_config('sambafood.interno', '1', true);
  update pedidos set status = 'cancelado', cancelado_por = 'sistema',
         motivo_cancelamento = 'Cliente não foi encontrado no endereço (o motoboy esperou 6 minutos)',
         ausente_lat = p_lat, ausente_lng = p_lng
   where id = p.id;
  perform set_config('sambafood.interno', '', true);
  select dono_id into v_dono from lojas where id = p.loja_id;
  perform _avisar_usuario(v_dono, 'loja', 'Cliente não apareceu',
    'Pedido #' || upper(left(p.id::text, 6)) || ' cancelado: o motoboy esperou 6 minutos no endereço. Não há reembolso. O motoboy vai devolver o pedido na loja.',
    '/sambafood/app/lojista');
  return 'ok';
end $$;
revoke execute on function public.entregador_cliente_ausente(text, double precision, double precision) from public;
grant execute on function public.entregador_cliente_ausente(text, double precision, double precision) to anon, authenticated;

-- Cliente sem código: exige GPS a até 300 m do endereço.
-- Assinatura antiga (só p_token) some; quem chamar só com o token cai aqui e recebe 'sem_gps'.
drop function if exists public.entregador_sem_codigo(text);
create function public.entregador_sem_codigo(p_token text, p_lat double precision default null, p_lng double precision default null)
returns text language plpgsql security definer set search_path = public as $$
declare p pedidos%rowtype; v_dist int;
begin
  select * into p from pedidos where token_entregador::text = p_token;
  if not found then return 'nao_encontrado'; end if;
  if p.status <> 'saiu_entrega' then return 'finalizado'; end if;
  if exists (select 1 from reclamacoes where pedido_id = p.id) then return 'ja_em_analise'; end if;
  if p_lat is null or p_lng is null then return 'sem_gps'; end if;
  if p.cliente_lat is not null and p.cliente_lng is not null then
    v_dist := _distancia_m(p_lat, p_lng, p.cliente_lat, p.cliente_lng);
    if v_dist > 300 then return 'longe:' || v_dist; end if;
  end if;
  insert into reclamacoes (pedido_id, cliente_id, loja_id, status, motivo, prazo_cliente)
  values (p.id, p.cliente_id, p.loja_id, 'aguardando_cliente', 'codigo_entrega', now() + interval '30 minutes');
  perform _avisar_usuario(p.cliente_id, 'cliente', 'O motoboy diz que entregou',
    'Confirme no app se recebeu o pedido. Sem resposta em 30 minutos, o SambaFood analisa.', '/sambafood/app/cliente');
  return 'ok';
end $$;
revoke execute on function public.entregador_sem_codigo(text, double precision, double precision) from public;
grant execute on function public.entregador_sem_codigo(text, double precision, double precision) to anon, authenticated;

commit;
