-- =====================================================================
-- SambaFood v24: Ajuda no pedido (ocorrências)
-- Usa a tabela reclamacoes (1 ocorrência por pedido) e o chat mensagens_reclamacao.
-- Status: aguardando_cliente (plano B do código) | aberta | com_loja | em_analise | resolvida
-- O dinheiro (estorno no Mercado Pago ou cupom de crédito) é feito pela
-- Edge Function resolver-ocorrencia, que chama _aplicar_resolucao no fim.
-- =====================================================================

alter table public.reclamacoes drop constraint if exists reclamacoes_status_check;
update public.reclamacoes set status = 'em_analise' where status = 'com_admin';
alter table public.reclamacoes add constraint reclamacoes_status_check
  check (status in ('aguardando_cliente','aberta','com_loja','em_analise','resolvida'));

alter table public.reclamacoes
  add column if not exists motivo text,
  add column if not exists itens jsonb not null default '[]'::jsonb,
  add column if not exists fotos text[] not null default '{}',
  add column if not exists descricao text,
  add column if not exists prazo_loja timestamptz,
  add column if not exists prazo_cliente timestamptz,
  add column if not exists contestacao text,
  add column if not exists discordancia text,
  add column if not exists escalada_motivo text,
  add column if not exists resolucao_tipo text,
  add column if not exists resolucao_valor numeric(10,2) not null default 0,
  add column if not exists resolucao_texto text,
  add column if not exists resolvido_por text,
  add column if not exists resolvido_em timestamptz,
  add column if not exists dinheiro text,          -- 'estorno_mp' | 'cupom' | null
  add column if not exists cupom_credito text,
  add column if not exists pode_discordar_ate timestamptz;

alter table public.reclamacoes drop constraint if exists reclamacoes_motivo_check;
alter table public.reclamacoes add constraint reclamacoes_motivo_check check (motivo is null or motivo in
  ('nao_recebi','faltou_item','item_errado','atrasado','codigo_entrega','cobranca','outro'));
alter table public.reclamacoes drop constraint if exists reclamacoes_resolucao_check;
alter table public.reclamacoes add constraint reclamacoes_resolucao_check check (resolucao_tipo is null or resolucao_tipo in
  ('estorno_total','estorno_parcial','reenvio','negada','confirmado'));

create index if not exists reclamacoes_cliente_idx on public.reclamacoes (cliente_id, criado_em);
create index if not exists reclamacoes_loja_idx on public.reclamacoes (loja_id, criado_em);

-- Ninguém insere/edita direto: só pelas funções abaixo
drop policy if exists recl_criar on public.reclamacoes;
drop policy if exists recl_editar on public.reclamacoes;

-- Aviso (app + navegador) para um usuário
create or replace function public._avisar_usuario(p_usuario uuid, p_papel text, p_titulo text, p_corpo text, p_url text)
returns void language plpgsql security definer set search_path = public as $$
declare v_token text;
begin
  if p_papel = 'loja' then
    select push_token into v_token from lojas where dono_id = p_usuario limit 1;
    if v_token like 'ExponentPushToken%' then
      perform net.http_post(url := 'https://exp.host/--/api/v2/push/send',
        headers := '{"Content-Type":"application/json","Accept":"application/json"}'::jsonb,
        body := jsonb_build_object('to', v_token, 'title', p_titulo, 'body', p_corpo, 'sound', 'default', 'priority', 'high', 'channelId', 'pedidos'));
    end if;
  elsif p_papel = 'cliente' then
    select token into v_token from push_clientes where usuario_id = p_usuario;
    perform enviar_push(v_token, p_titulo, p_corpo, 'pedidos');
  end if;
  perform enviar_push_web(p_usuario, p_papel, p_titulo, p_corpo, p_url, 'ajuda-' || p_usuario);
exception when others then null;
end $$;
revoke all on function public._avisar_usuario(uuid, text, text, text, text) from public, anon, authenticated;

-- Cliente abre a ocorrência
create or replace function public.abrir_ocorrencia(p_pedido uuid, p_motivo text, p_itens jsonb default '[]', p_fotos text[] default '{}', p_descricao text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare p pedidos%rowtype; r reclamacoes%rowtype; v_id uuid; v_dono uuid; v_status text;
begin
  select * into p from pedidos where id = p_pedido and cliente_id = auth.uid();
  if not found then raise exception 'Pedido não encontrado'; end if;
  if p.status in ('aguardando_pagamento','cancelado') then raise exception 'Este pedido não está confirmado.'; end if;
  if p.status = 'entregue' and coalesce(p.entregue_em, p.criado_em) < now() - interval '24 hours' then
    raise exception 'A ajuda fica disponível até 24 horas depois da entrega.';
  end if;
  if p_motivo not in ('nao_recebi','faltou_item','item_errado','atrasado','codigo_entrega','cobranca','outro') then
    raise exception 'Escolha um motivo.';
  end if;
  if p_motivo in ('faltou_item','item_errado') and jsonb_array_length(coalesce(p_itens,'[]')) = 0 then
    raise exception 'Marque quais itens.';
  end if;
  if p_motivo = 'item_errado' and coalesce(array_length(p_fotos,1),0) = 0 then
    raise exception 'Mande uma foto do item.';
  end if;
  if p_motivo = 'outro' and length(trim(coalesce(p_descricao,''))) < 5 then
    raise exception 'Conte o que aconteceu.';
  end if;

  select * into r from reclamacoes where pedido_id = p_pedido;
  if found and r.status <> 'aguardando_cliente' then raise exception 'Este pedido já tem uma ocorrência aberta.'; end if;

  v_status := 'aberta';
  if found then
    update reclamacoes set motivo = p_motivo, itens = coalesce(p_itens,'[]'), fotos = coalesce(p_fotos,'{}'),
      descricao = nullif(trim(coalesce(p_descricao,'')),''), status = v_status, prazo_loja = now() + interval '2 hours',
      prazo_cliente = null, atualizado_em = now()
    where id = r.id returning id into v_id;
  else
    insert into reclamacoes (pedido_id, cliente_id, loja_id, status, motivo, itens, fotos, descricao, prazo_loja)
    values (p_pedido, auth.uid(), p.loja_id, v_status, p_motivo, coalesce(p_itens,'[]'), coalesce(p_fotos,'{}'),
      nullif(trim(coalesce(p_descricao,'')),''), now() + interval '2 hours')
    returning id into v_id;
  end if;

  select dono_id into v_dono from lojas where id = p.loja_id;
  perform _avisar_usuario(v_dono, 'loja', '🆘 Ajuda no pedido #' || left(p.id::text, 8),
    'O cliente abriu uma ocorrência. Você tem 2 horas para responder.', '/sambafood/app/lojista');
  return v_id;
end $$;
grant execute on function public.abrir_ocorrencia(uuid, text, jsonb, text[], text) to authenticated;

-- Loja viu a ocorrência
create or replace function public.loja_viu_ocorrencia(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update reclamacoes set status = 'com_loja', atualizado_em = now()
  where id = p_id and status = 'aberta' and eh_dono_loja(loja_id);
end $$;
grant execute on function public.loja_viu_ocorrencia(uuid) to authenticated;

-- Loja contesta: vai para o admin
create or replace function public.contestar_ocorrencia(p_id uuid, p_texto text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if length(trim(coalesce(p_texto,''))) < 5 then raise exception 'Explique o motivo da contestação.'; end if;
  update reclamacoes set status = 'em_analise', contestacao = trim(p_texto), escalada_motivo = 'Loja contestou', atualizado_em = now()
  where id = p_id and status in ('aberta','com_loja') and eh_dono_loja(loja_id);
  if not found then raise exception 'Não dá para contestar esta ocorrência agora.'; end if;
end $$;
grant execute on function public.contestar_ocorrencia(uuid, text) to authenticated;

-- Cliente discorda da solução da loja: vai para o admin
create or replace function public.discordar_ocorrencia(p_id uuid, p_texto text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if length(trim(coalesce(p_texto,''))) < 5 then raise exception 'Conte por que não concorda.'; end if;
  update reclamacoes set status = 'em_analise', discordancia = trim(p_texto), escalada_motivo = 'Cliente discordou', atualizado_em = now()
  where id = p_id and cliente_id = auth.uid() and status = 'resolvida' and resolvido_por = 'loja'
    and coalesce(pode_discordar_ate, now()) >= now();
  if not found then raise exception 'Não dá para discordar desta ocorrência.'; end if;
end $$;
grant execute on function public.discordar_ocorrencia(uuid, text) to authenticated;

-- Plano B: motoboy sem o código
create or replace function public.entregador_sem_codigo(p_token text)
returns text language plpgsql security definer set search_path = public as $$
declare p pedidos%rowtype;
begin
  select * into p from pedidos where token_entregador::text = p_token;
  if not found then return 'nao_encontrado'; end if;
  if p.status <> 'saiu_entrega' then return 'finalizado'; end if;
  if exists (select 1 from reclamacoes where pedido_id = p.id) then return 'ja_em_analise'; end if;
  insert into reclamacoes (pedido_id, cliente_id, loja_id, status, motivo, prazo_cliente)
  values (p.id, p.cliente_id, p.loja_id, 'aguardando_cliente', 'codigo_entrega', now() + interval '30 minutes');
  perform _avisar_usuario(p.cliente_id, 'cliente', '🛵 O motoboy diz que entregou',
    'Confirme no app se recebeu o pedido. Sem resposta em 30 minutos, o SambaFood analisa.', '/sambafood/app/cliente');
  return 'ok';
end $$;
grant execute on function public.entregador_sem_codigo(text) to anon, authenticated;

-- Cliente responde ao plano B
create or replace function public.responder_entrega_analise(p_pedido uuid, p_recebi boolean)
returns void language plpgsql security definer set search_path = public as $$
declare r reclamacoes%rowtype;
begin
  select * into r from reclamacoes where pedido_id = p_pedido and cliente_id = auth.uid() and status = 'aguardando_cliente';
  if not found then raise exception 'Nada para confirmar neste pedido.'; end if;
  if p_recebi then
    update pedidos set status = 'entregue' where id = p_pedido and status = 'saiu_entrega';
    update reclamacoes set status = 'resolvida', resolucao_tipo = 'confirmado', resolucao_texto = 'Cliente confirmou que recebeu',
      resolvido_por = 'cliente', resolvido_em = now(), atualizado_em = now() where id = r.id;
  else
    update reclamacoes set status = 'em_analise', motivo = 'nao_recebi', escalada_motivo = 'Cliente diz que não recebeu (motoboy sem código)',
      atualizado_em = now() where id = r.id;
  end if;
end $$;
grant execute on function public.responder_entrega_analise(uuid, boolean) to authenticated;

-- Prazos vencidos vão para o admin (roda a cada 5 min e também ao abrir as telas)
create or replace function public.verificar_prazos_ocorrencias()
returns void language plpgsql security definer set search_path = public as $$
begin
  update reclamacoes set status = 'em_analise', escalada_motivo = 'Loja não respondeu em 2 horas', atualizado_em = now()
  where status in ('aberta','com_loja') and prazo_loja < now();
  update reclamacoes set status = 'em_analise', escalada_motivo = 'Cliente não confirmou a entrega em 30 minutos', atualizado_em = now()
  where status = 'aguardando_cliente' and prazo_cliente < now();
end $$;
grant execute on function public.verificar_prazos_ocorrencias() to authenticated;

do $$ begin
  perform cron.unschedule('prazos-ocorrencias');
exception when others then null; end $$;
do $$ begin
  perform cron.schedule('prazos-ocorrencias', '*/5 * * * *', 'select public.verificar_prazos_ocorrencias()');
exception when others then null; end $$;

-- Grava a solução (chamada só pela Edge Function, depois do estorno)
create or replace function public._aplicar_resolucao(p_id uuid, p_por text, p_tipo text, p_valor numeric, p_texto text, p_dinheiro text)
returns text language plpgsql security definer set search_path = public as $$
declare r reclamacoes%rowtype; p pedidos%rowtype; v_cupom text; v_com numeric := 0; v_base numeric;
begin
  select * into r from reclamacoes where id = p_id for update;
  select * into p from pedidos where id = r.pedido_id;
  p_valor := round(coalesce(p_valor,0), 2);

  -- Pago na entrega: cupom de crédito pago pela loja (sai da carteira dela)
  if p_dinheiro = 'cupom' and p_valor > 0 then
    v_cupom := _novo_codigo('AJ');
    insert into cupons (codigo, valor_desconto, pedido_minimo, limite_verba, verba_utilizada, ativo, loja_id, cliente_id)
    values (v_cupom, p_valor, 0, p_valor, 0, true, null, r.cliente_id);
    update lojas set saldo_carteira = saldo_carteira - p_valor where id = p.loja_id;
    -- Comissão não é cobrada sobre o valor devolvido (só se já foi cobrada na entrega)
    if p.status = 'entregue' and coalesce(p.subtotal_produtos,0) > 0 then
      v_base := least(p_valor, p.subtotal_produtos);
      v_com := round(coalesce(p.comissao_app,0) * v_base / p.subtotal_produtos, 2);
      update lojas set saldo_carteira = saldo_carteira + v_com where id = p.loja_id;
    end if;
  end if;

  update reclamacoes set status = 'resolvida', resolucao_tipo = p_tipo, resolucao_valor = p_valor,
    resolucao_texto = nullif(trim(coalesce(p_texto,'')),''), resolvido_por = p_por, resolvido_em = now(),
    dinheiro = p_dinheiro, cupom_credito = v_cupom,
    pode_discordar_ate = case when p_por = 'loja' then now() + interval '48 hours' else null end,
    atualizado_em = now()
  where id = p_id;

  perform _avisar_usuario(r.cliente_id, 'cliente', '✅ Ocorrência resolvida',
    case when p_tipo = 'negada' then 'Veja a decisão no app.'
         when p_tipo = 'reenvio' then 'A loja vai reenviar seu pedido.'
         when p_dinheiro = 'cupom' then 'Você ganhou um cupom de R$ ' || replace(to_char(p_valor,'FM999990.00'),'.',',') || ' para o próximo pedido.'
         else 'O estorno de R$ ' || replace(to_char(p_valor,'FM999990.00'),'.',',') || ' foi feito no Mercado Pago.' end,
    '/sambafood/app/cliente');
  return v_cupom;
end $$;
revoke all on function public._aplicar_resolucao(uuid, text, text, numeric, text, text) from public, anon, authenticated;

-- Admin: lista com histórico de cliente e loja
create or replace function public.admin_ocorrencias()
returns table (id uuid, pedido_id uuid, status text, motivo text, itens jsonb, fotos text[], descricao text,
  contestacao text, discordancia text, escalada_motivo text, resolucao_tipo text, resolucao_valor numeric,
  resolucao_texto text, resolvido_por text, criado_em timestamptz, cliente_nome text, loja_nome text,
  total_cliente numeric, metodo_pagamento text, pago_online boolean,
  ocorr_cliente_mes int, ocorr_cliente_total int, ocorr_loja_mes int, ocorr_loja_total int, cliente_revisar boolean)
language plpgsql security definer set search_path = public as $$
begin
  if not eh_admin() then raise exception 'Só admin'; end if;
  perform verificar_prazos_ocorrencias();
  return query
  select r.id, r.pedido_id, r.status, r.motivo, r.itens, r.fotos, r.descricao, r.contestacao, r.discordancia,
    r.escalada_motivo, r.resolucao_tipo, r.resolucao_valor, r.resolucao_texto, r.resolvido_por, r.criado_em,
    pf.nome, l.nome, p.total_cliente, p.metodo_pagamento, p.pago_online,
    (select count(*)::int from reclamacoes x where x.cliente_id = r.cliente_id and x.motivo is not null and x.criado_em >= date_trunc('month', now())),
    (select count(*)::int from reclamacoes x where x.cliente_id = r.cliente_id and x.motivo is not null),
    (select count(*)::int from reclamacoes x where x.loja_id = r.loja_id and x.motivo is not null and x.criado_em >= date_trunc('month', now())),
    (select count(*)::int from reclamacoes x where x.loja_id = r.loja_id and x.motivo is not null),
    (select count(*) from reclamacoes x where x.cliente_id = r.cliente_id and x.motivo is not null and x.criado_em >= date_trunc('month', now())) > 3
  from reclamacoes r
  join pedidos p on p.id = r.pedido_id
  left join perfis pf on pf.id = r.cliente_id
  left join lojas l on l.id = r.loja_id
  where r.motivo is not null
  order by (r.status = 'em_analise') desc, r.criado_em desc
  limit 200;
end $$;
grant execute on function public.admin_ocorrencias() to authenticated;

-- Fotos das ocorrências
insert into storage.buckets (id, name, public) values ('ocorrencias', 'ocorrencias', true)
on conflict (id) do nothing;
drop policy if exists ocorr_foto_enviar on storage.objects;
create policy ocorr_foto_enviar on storage.objects for insert to authenticated
  with check (bucket_id = 'ocorrencias' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists ocorr_foto_ler on storage.objects;
create policy ocorr_foto_ler on storage.objects for select using (bucket_id = 'ocorrencias');
