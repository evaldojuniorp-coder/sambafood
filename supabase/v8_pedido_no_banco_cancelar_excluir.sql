-- v8 (2026-12-16): correções antes da Play Store
-- 1) O banco calcula o pedido (preços, adicionais, frete, cupom, total). O app só manda o carrinho.
-- 2) Ninguém insere itens direto (nem em pedido já pago): só a função criar_pedido.
-- 3) Cancelamento: loja recusa, cliente cancela antes da loja aceitar, estorno do pago (função cancelar-pedido).
-- 4) Excluir conta (função excluir-conta): pedidos antigos ficam sem dados pessoais.
-- 6) Pix guardado no pedido (copia e cola + QR) e pedido sem pagamento cancela sozinho após 40 min.

-- ---------- Colunas novas ----------
alter table public.pedidos
  add column if not exists mp_pagamento_id text,
  add column if not exists pix_copia_cola text,
  add column if not exists pix_qr_base64 text,
  add column if not exists pix_expira_em timestamptz,
  add column if not exists cancelado_por text,          -- 'cliente' | 'loja' | 'admin' | 'sistema'
  add column if not exists motivo_cancelamento text,
  add column if not exists estorno_status text;         -- null | 'feito' | 'falhou'

-- ---------- Excluir conta: pedidos/reclamações/lojas ficam sem dono ----------
alter table public.pedidos alter column cliente_id drop not null;
alter table public.reclamacoes alter column cliente_id drop not null;
alter table public.lojas alter column dono_id drop not null;
alter table public.pedidos drop constraint if exists pedidos_cliente_id_fkey;
alter table public.pedidos add constraint pedidos_cliente_id_fkey foreign key (cliente_id) references public.perfis(id) on delete set null;
alter table public.reclamacoes drop constraint if exists reclamacoes_cliente_id_fkey;
alter table public.reclamacoes add constraint reclamacoes_cliente_id_fkey foreign key (cliente_id) references public.perfis(id) on delete set null;
alter table public.lojas drop constraint if exists lojas_dono_id_fkey;
alter table public.lojas add constraint lojas_dono_id_fkey foreign key (dono_id) references public.perfis(id) on delete set null;

-- ---------- Loja aberta agora (mesma regra do app, hora de Brasília) ----------
create or replace function public._dentro_horario(h jsonb, minutos int, de_ontem boolean)
returns boolean language plpgsql immutable as $$
declare abre int; fecha int;
begin
  if h is null or coalesce((h->>'fechado')::boolean, false) then return false; end if;
  if coalesce(h->>'abre','') !~ '^\d{1,2}:\d{2}' or coalesce(h->>'fecha','') !~ '^\d{1,2}:\d{2}' then return false; end if;
  abre := split_part(h->>'abre', ':', 1)::int * 60 + left(split_part(h->>'abre', ':', 2), 2)::int;
  fecha := split_part(h->>'fecha', ':', 1)::int * 60 + left(split_part(h->>'fecha', ':', 2), 2)::int;
  if abre < fecha then return not de_ontem and minutos >= abre and minutos < fecha; end if;
  if de_ontem then return minutos < fecha; end if;
  return minutos >= abre;
end $$;

create or replace function public.loja_aberta_agora(p_loja uuid)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare l record; agora timestamp := now() at time zone 'America/Sao_Paulo'; dia int; minutos int; h jsonb; ontem jsonb;
begin
  select aberta, horario_auto, horarios, horario_abre, horario_fecha into l from lojas where id = p_loja;
  if not found then return false; end if;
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

-- ---------- Criar pedido: tudo calculado aqui ----------
-- p_itens: [{ produto_id, quantidade, observacao, adicionais: [{ id, qtd }] }]
create or replace function public.criar_pedido(
  p_loja uuid, p_metodo text, p_tipo_entrega text, p_endereco text,
  p_lat double precision, p_lng double precision, p_cupom text, p_itens jsonb
) returns public.pedidos
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  l public.lojas; cfg public.config_app; c public.cupons;
  it jsonb; ad jsonb; prod public.produtos; adr public.produto_adicionais;
  v_qtd int; v_qtd_ad int; v_unit numeric; v_ads jsonb;
  v_sub numeric := 0; v_frete numeric := 0; v_dist numeric := 0;
  v_conv numeric := 0; v_desc numeric := 0; v_perc numeric; v_com numeric; v_total numeric; v_rep numeric;
  v_retirada boolean := coalesce(p_tipo_entrega, 'entrega') = 'retirada';
  v_itens jsonb := '[]'::jsonb;
  v_ped public.pedidos;
begin
  if v_uid is null then raise exception 'Sessão expirada. Entre de novo.'; end if;
  select * into l from lojas where id = p_loja;
  if not found then raise exception 'Loja não encontrada'; end if;
  if not loja_aberta_agora(p_loja) then raise exception 'Esta loja está fechada agora'; end if;
  if p_metodo not in ('pix_online', 'cartao_online', 'entrega') then raise exception 'Forma de pagamento inválida'; end if;
  if p_metodo <> 'entrega' and not coalesce(l.mp_conectado, false) then
    raise exception 'Esta loja ainda só aceita pagamento na entrega';
  end if;
  if p_itens is null or jsonb_typeof(p_itens) <> 'array' or jsonb_array_length(p_itens) = 0 then
    raise exception 'Carrinho vazio';
  end if;
  if jsonb_array_length(p_itens) > 60 then raise exception 'Carrinho grande demais'; end if;
  select * into cfg from config_app where id = 1;

  -- Itens: preço do produto e dos adicionais vêm do cadastro da loja
  for it in select * from jsonb_array_elements(p_itens) loop
    v_qtd := nullif(it->>'quantidade', '')::int;
    if v_qtd is null or v_qtd < 1 or v_qtd > 99 then raise exception 'Quantidade inválida no carrinho'; end if;
    select * into prod from produtos where id = (it->>'produto_id')::uuid and loja_id = p_loja;
    if not found then raise exception 'Um produto do carrinho não existe mais nesta loja. Tire do carrinho e tente de novo.'; end if;
    if not coalesce(prod.disponivel, true) then raise exception 'O produto "%" acabou. Tire do carrinho e tente de novo.', prod.nome; end if;
    v_unit := prod.preco;
    v_ads := '[]'::jsonb;
    for ad in select * from jsonb_array_elements(coalesce(it->'adicionais', '[]'::jsonb)) loop
      v_qtd_ad := coalesce(nullif(ad->>'qtd', '')::int, 1);
      if v_qtd_ad < 1 or v_qtd_ad > 30 then raise exception 'Quantidade de adicional inválida'; end if;
      select * into adr from produto_adicionais where id = (ad->>'id')::uuid and produto_id = prod.id and ativo;
      if not found then raise exception 'Um adicional de "%" mudou. Tire o item do carrinho e adicione de novo.', prod.nome; end if;
      v_unit := v_unit + adr.preco * v_qtd_ad;
      v_ads := v_ads || jsonb_build_object('id', adr.id, 'nome', adr.nome, 'preco', adr.preco, 'qtd', v_qtd_ad);
    end loop;
    v_sub := v_sub + v_unit * v_qtd;
    v_itens := v_itens || jsonb_build_object('produto_id', prod.id, 'nome', prod.nome, 'qtd', v_qtd, 'preco', round(v_unit, 2),
      'adicionais', v_ads, 'obs', left(nullif(trim(coalesce(it->>'observacao', '')), ''), 200));
  end loop;
  v_sub := round(v_sub, 2);

  -- Entrega
  if v_retirada then
    if not coalesce(l.aceita_retirada, false) then raise exception 'Esta loja não aceita retirada no local'; end if;
  else
    if coalesce(trim(p_endereco), '') = '' then raise exception 'Falta o endereço de entrega'; end if;
    if p_lat is null or p_lng is null then raise exception 'Falta marcar a localização no GPS'; end if;
    if l.tipo_frete = 'fixo' then
      v_frete := case when coalesce(l.frete_gratis_acima, 0) > 0 and v_sub >= l.frete_gratis_acima then 0
                      else coalesce(l.frete_fixo_valor, 0) end;
    else
      if l.latitude is not null and l.longitude is not null then
        v_dist := round((6371 * 2 * atan2(
          sqrt(sin(radians(p_lat - l.latitude) / 2) ^ 2 + cos(radians(l.latitude)) * cos(radians(p_lat)) * sin(radians(p_lng - l.longitude) / 2) ^ 2),
          sqrt(1 - (sin(radians(p_lat - l.latitude) / 2) ^ 2 + cos(radians(l.latitude)) * cos(radians(p_lat)) * sin(radians(p_lng - l.longitude) / 2) ^ 2))
        ))::numeric, 2);
      end if;
      if v_dist > coalesce(l.raio_maximo_km, 10) then
        raise exception 'Fora da área: você está a % km e esta loja entrega até % km', v_dist, coalesce(l.raio_maximo_km, 10);
      end if;
      if v_dist <= coalesce(l.frete_base_km, 2) then
        v_frete := coalesce(l.frete_base_valor, 4);
      else
        v_frete := coalesce(l.frete_base_valor, 4) + ceil(v_dist - coalesce(l.frete_base_km, 2)) * coalesce(l.frete_adicional_km, 1.5);
      end if;
    end if;
  end if;
  v_frete := round(v_frete, 2);

  -- Cupom
  if nullif(trim(coalesce(p_cupom, '')), '') is not null then
    select * into c from cupons where codigo = upper(trim(p_cupom));
    if not found or not c.ativo then raise exception 'Cupom inválido ou encerrado'; end if;
    if c.loja_id is not null and c.loja_id <> p_loja then raise exception 'Este cupom é de outra loja'; end if;
    if v_sub < coalesce(c.pedido_minimo, 0) then raise exception 'Pedido abaixo do mínimo do cupom'; end if;
    v_desc := least(c.valor_desconto, v_sub);
  end if;

  -- Fechamento (mesma conta do lib/calculos.js)
  v_conv := case when p_metodo = 'cartao_online' then coalesce(cfg.taxa_conveniencia_cartao, 0) else 0 end;
  v_perc := case when p_metodo = 'cartao_online' then coalesce(cfg.taxa_cartao_online, 0) else coalesce(cfg.taxa_pix_entrega, 0) end;
  v_total := round(v_sub + v_frete + v_conv - v_desc, 2);
  v_com := round(v_sub * v_perc / 100, 2);
  v_rep := round(v_sub - v_com + v_frete - case when c.loja_id is not null then v_desc else 0 end, 2);

  insert into pedidos (cliente_id, loja_id, status, metodo_pagamento, pago_online, subtotal_produtos, valor_entrega,
    taxa_conveniencia, desconto_cupom, cupom_codigo, total_cliente, comissao_app, repasse_lojista, tipo_entrega,
    endereco_entrega, cliente_lat, cliente_lng)
  values (v_uid, p_loja, case when p_metodo = 'entrega' then 'pendente' else 'aguardando_pagamento' end, p_metodo, false,
    v_sub, v_frete, v_conv, v_desc, case when v_desc > 0 then c.codigo else null end, v_total, v_com, v_rep,
    case when v_retirada then 'retirada' else 'entrega' end,
    case when v_retirada then 'Retirada no local' else left(trim(p_endereco), 300) end,
    case when v_retirada then null else p_lat end, case when v_retirada then null else p_lng end)
  returning * into v_ped;

  insert into pedido_itens (pedido_id, produto_id, nome_produto, quantidade, preco_unitario, adicionais, observacao)
  select v_ped.id, (x->>'produto_id')::uuid, x->>'nome', (x->>'qtd')::int, (x->>'preco')::numeric, x->'adicionais', x->>'obs'
  from jsonb_array_elements(v_itens) x;

  return v_ped;
end $$;
revoke all on function public.criar_pedido(uuid, text, text, text, double precision, double precision, text, jsonb) from public, anon;
grant execute on function public.criar_pedido(uuid, text, text, text, double precision, double precision, text, jsonb) to authenticated;

-- Ninguém mais cria pedido ou item direto pela tabela (só pela função acima)
drop policy if exists pedido_criar on public.pedidos;
drop policy if exists itens_criar on public.pedido_itens;

-- ---------- Trava de campos e de status ----------
create or replace function public.travar_campos_pedido()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or eh_admin() then return new; end if;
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
end $$;

-- ---------- Aviso ao cliente com o motivo do cancelamento ----------
create or replace function public.avisar_cliente_status()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_token text; v_loja text; v_titulo text; v_corpo text;
begin
  if new.status is not distinct from old.status then return new; end if;
  if new.cancelado_por = 'cliente' then return new; end if;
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
    v_corpo := 'Seu pedido de ' || v_loja || ' foi cancelado'
      || coalesce(': ' || new.motivo_cancelamento, '') || '.'
      || case when new.estorno_status = 'feito' then ' O valor pago volta para você.' else '' end;
  else
    return new;
  end if;
  perform enviar_push(v_token, v_titulo, v_corpo, 'pedidos');
  return new;
exception when others then
  return new;
end $$;

-- ---------- Pedido sem pagamento: cancela sozinho após 40 min (o Pix vence em 30) ----------
create extension if not exists pg_cron;
create or replace function public.cancelar_pedidos_sem_pagamento()
returns void language sql security definer set search_path = public as $$
  update pedidos set status = 'cancelado', cancelado_por = 'sistema', motivo_cancelamento = 'Pagamento não feito a tempo'
  where status = 'aguardando_pagamento' and criado_em < now() - interval '40 minutes';
$$;
select cron.unschedule(jobid) from cron.job where jobname = 'cancelar-sem-pagamento';
select cron.schedule('cancelar-sem-pagamento', '*/5 * * * *', 'select public.cancelar_pedidos_sem_pagamento()');
