-- v36 (28/12/2026): comissão das vendas online abate o crédito que o SambaFood deve à loja.
-- Convenção: lojas.saldo_carteira negativo = a loja deve ao SambaFood; positivo = o SambaFood deve à loja (crédito).
-- Antes: no Pix/cartão pelo app a parte do SambaFood ficava retida no Mercado Pago (application_fee)
-- mesmo com a loja tendo crédito. Agora, com crédito, o Mercado Pago retém menos (até 0) e a diferença
-- sai do crédito (pedidos.compensado_credito), descontada do saldo quando o pedido é entregue.
-- Também cria o histórico do saldo (movimentos_carteira) para o extrato mostrar o saldo depois de cada pedido.
-- Pode colar inteiro no SQL Editor do Supabase; pode rodar mais de uma vez.

begin;

-- 1) Coluna nova no pedido
alter table public.pedidos add column if not exists compensado_credito numeric not null default 0;

-- 2) Crédito que ainda pode ser usado: saldo positivo menos o que já está reservado em vendas online em andamento
--    (mesmo filtro de "em andamento" do divida_para_abater)
create or replace function public.credito_para_compensar(p_loja uuid)
 returns numeric language sql stable security definer set search_path to 'public'
as $$
  select greatest(
    greatest(coalesce((select saldo_carteira from lojas where id = p_loja), 0), 0)
    - coalesce((select sum(compensado_credito) from pedidos
                 where loja_id = p_loja and metodo_pagamento <> 'entrega' and compensado_credito > 0
                   and status not in ('entregue', 'cancelado')
                   and (status <> 'aguardando_pagamento' or criado_em > now() - interval '1 hour')), 0),
    0);
$$;
revoke all on function public.credito_para_compensar(uuid) from public, anon, authenticated;

-- Admin: quanto do crédito da loja está livre para pagar por Pix agora
create or replace function public.admin_credito_livre(p_loja uuid)
 returns numeric language plpgsql stable security definer set search_path to 'public'
as $$
begin
  if not eh_admin() then raise exception 'Só o admin'; end if;
  return credito_para_compensar(p_loja);
end $$;
revoke all on function public.admin_credito_livre(uuid) from public, anon;
grant execute on function public.admin_credito_livre(uuid) to authenticated;

-- 3) Quanto o Mercado Pago retém para o SambaFood neste pedido (application_fee).
--    Mesma conta do criar-pagamento-split (parteDoApp). Pode ser lido no app como coluna: select('..., taxa_retida_mp')
create or replace function public.taxa_retida_mp(p public.pedidos)
 returns numeric language sql stable security definer set search_path to 'public'
as $$
  select case when p.metodo_pagamento not in ('pix_online', 'cartao_online') then 0::numeric else
    least(greatest(round(
      greatest(coalesce(p.comissao_app, 0) + coalesce(p.taxa_conveniencia, 0)
        - case when p.cupom_pago_por = 'loja' then 0 else coalesce(p.desconto_cupom, 0) end
        - case when coalesce(c.repassar_taxa_mp, true) then 0
               else round(greatest(coalesce(p.total_cliente, 0) - coalesce(p.valor_entrega, 0), 0)
                 * (case when p.metodo_pagamento = 'pix_online' then coalesce(c.taxa_mp_pix_percent, 0.99)
                         else coalesce(c.taxa_mp_cartao_percent, 4.98) end) / 100, 2) end, 0)
      + coalesce(p.abatimento_divida, 0) - coalesce(p.compensado_credito, 0), 2), 0), coalesce(p.total_cliente, 0))
  end
  from (select * from config_app where id = 1) c;
$$;
grant execute on function public.taxa_retida_mp(public.pedidos) to authenticated;

-- 4) Histórico do saldo da carteira (uma linha por mudança no saldo; só daqui para frente)
create table if not exists public.movimentos_carteira (
  id uuid primary key default gen_random_uuid(),
  loja_id uuid not null references public.lojas(id) on delete cascade,
  pedido_id uuid references public.pedidos(id) on delete set null,
  valor numeric not null,          -- quanto o saldo mudou (+ crédito da loja, - dívida da loja)
  saldo_depois numeric not null,   -- saldo da loja logo depois
  descricao text not null,
  criado_em timestamptz not null default now()
);
create index if not exists movimentos_carteira_loja_data on public.movimentos_carteira (loja_id, criado_em desc);
create index if not exists movimentos_carteira_pedido on public.movimentos_carteira (pedido_id);
alter table public.movimentos_carteira enable row level security;
revoke all on public.movimentos_carteira from anon;
drop policy if exists movimentos_ler on public.movimentos_carteira;
create policy movimentos_ler on public.movimentos_carteira for select to authenticated
  using (eh_admin() or exists (select 1 from public.lojas l where l.id = loja_id and l.dono_id = auth.uid()));

create or replace function public._registrar_movimento_carteira()
 returns trigger language plpgsql security definer set search_path to 'public'
as $$
begin
  if coalesce(new.saldo_carteira, 0) is distinct from coalesce(old.saldo_carteira, 0) then
    insert into movimentos_carteira (loja_id, pedido_id, valor, saldo_depois, descricao)
    values (new.id,
            nullif(coalesce(current_setting('sambafood.mov_pedido', true), ''), '')::uuid,
            coalesce(new.saldo_carteira, 0) - coalesce(old.saldo_carteira, 0),
            coalesce(new.saldo_carteira, 0),
            coalesce(nullif(current_setting('sambafood.mov_desc', true), ''), 'Ajuste de saldo'));
  end if;
  return new;
end $$;
drop trigger if exists trg_movimento_carteira on public.lojas;
create trigger trg_movimento_carteira after update of saldo_carteira on public.lojas
  for each row execute function public._registrar_movimento_carteira();

-- 5) Carteira na entrega (base: v19). Uma mudança só por pedido, com descrição para o extrato.
--    Na entrega: comissão do pedido. Online (pago): + parte negativa do app, + abatimento de dívida, - compensado do crédito.
--    Cancelado não mexe em nada.
create or replace function public.processar_financeiro_pedido()
 returns trigger language plpgsql security definer set search_path to 'public'
as $function$
declare
  v_cupom_app numeric := case when new.cupom_pago_por = 'loja' then 0 else coalesce(new.desconto_cupom,0) end;
  v_perc numeric;
  v_repassa boolean;
  v_taxa_mp numeric;
  v_parte_app numeric;
  v_delta numeric := 0;
  v_desc text;
begin
  if not (new.status = 'entregue' and old.status <> 'entregue') then
    return new;
  end if;

  if new.metodo_pagamento = 'entrega' then
    v_delta := -(new.comissao_app - v_cupom_app);
    v_desc := 'Comissão do pedido pago na entrega';

  elsif new.metodo_pagamento in ('pix_online','cartao_online') then
    select case when new.metodo_pagamento = 'pix_online' then coalesce(taxa_mp_pix_percent,0.99)
                else coalesce(taxa_mp_cartao_percent,4.98) end,
           coalesce(repassar_taxa_mp, true)
      into v_perc, v_repassa from config_app where id = 1;
    v_taxa_mp := case when v_repassa then 0
                 else round(greatest(new.total_cliente - coalesce(new.valor_entrega,0), 0) * coalesce(v_perc,0) / 100, 2) end;
    v_parte_app := new.comissao_app + coalesce(new.taxa_conveniencia,0) - v_cupom_app - v_taxa_mp;
    if v_parte_app < 0 then
      v_delta := v_delta + (-v_parte_app);
    end if;
    -- Abatimento e compensação só valem com o pagamento aprovado (pago_online): foi o que o split cobrou.
    if coalesce(new.pago_online, false) then
      v_delta := v_delta + coalesce(new.abatimento_divida, 0) - coalesce(new.compensado_credito, 0);
    end if;
    v_desc := case when coalesce(new.compensado_credito, 0) > 0 and coalesce(new.pago_online, false)
                     then 'Comissão do pedido online abatida do seu crédito'
                   when coalesce(new.abatimento_divida, 0) > 0 and coalesce(new.pago_online, false)
                     then 'Abatido da dívida no pedido online'
                   else 'Crédito do pedido online' end;
  end if;

  if v_delta <> 0 then
    perform set_config('sambafood.mov_pedido', new.id::text, true);
    perform set_config('sambafood.mov_desc', v_desc, true);
    update lojas set saldo_carteira = saldo_carteira + v_delta where id = new.loja_id;
    perform set_config('sambafood.mov_pedido', '', true);
    perform set_config('sambafood.mov_desc', '', true);
  end if;
  return new;
end $function$;

-- 6) Acerto do admin (base: v16). Se o SambaFood deve à loja, paga só o crédito livre:
--    o que está reservado em pedidos online em andamento fica no saldo (vai ser abatido na entrega).
create or replace function public.registrar_acerto(p_loja uuid)
returns numeric language plpgsql security definer set search_path = public as $$
declare v_saldo numeric; v_valor numeric;
begin
  if not eh_admin() then raise exception 'Só o admin pode registrar acertos'; end if;
  select saldo_carteira into v_saldo from lojas where id = p_loja;
  if v_saldo is null then raise exception 'Loja não encontrada'; end if;
  v_valor := case when v_saldo > 0 then credito_para_compensar(p_loja) else v_saldo end;
  if v_valor = 0 then return 0; end if;
  insert into acertos (loja_id, valor) values (p_loja, v_valor);
  perform set_config('sambafood.mov_desc', case when v_valor > 0 then 'Acerto: SambaFood pagou a loja' else 'Acerto: loja pagou o SambaFood' end, true);
  update lojas set saldo_carteira = saldo_carteira - v_valor where id = p_loja;
  perform set_config('sambafood.mov_desc', '', true);
  return v_valor;
end $$;
revoke all on function public.registrar_acerto(uuid) from public, anon;
grant execute on function public.registrar_acerto(uuid) to authenticated;

-- 7) Trava do pedido (base: v31) com abatimento_divida e compensado_credito travados para o cliente
create or replace function public.travar_campos_pedido()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if auth.uid() is null or eh_admin() or coalesce(current_setting('sambafood.interno', true), '') = '1' then return new; end if;
  if tg_op = 'INSERT' then
    new.pago_online := false;
    new.abatimento_divida := 0;   -- v36: só o criar_pedido calcula (com a marca interna)
    new.compensado_credito := 0;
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
     or new.estorno_status is distinct from old.estorno_status
     or new.abatimento_divida is distinct from old.abatimento_divida
     or new.compensado_credito is distinct from old.compensado_credito then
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

-- 8) criar_pedido (base: v28) com a compensação do crédito nas vendas online
CREATE OR REPLACE FUNCTION public.criar_pedido(p_loja uuid, p_metodo text, p_tipo_entrega text, p_endereco text, p_lat double precision, p_lng double precision, p_cupom text, p_itens jsonb)
 RETURNS pedidos
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  l public.lojas; cfg public.config_app; c public.cupons;
  it jsonb; ad jsonb; prod public.produtos; adr public.produto_adicionais;
  v_qtd int; v_qtd_ad int; v_unit numeric; v_ads jsonb;
  v_ops jsonb; g public.produto_grupos; v_tam public.grupo_opcoes; v_max int; v_proprio uuid;
  v_n int; v_soma numeric; v_maior numeric; v_media numeric; v_lista jsonb;
  v_sub numeric := 0; v_frete numeric := 0; v_dist numeric := 0;
  v_conv numeric := 0; v_desc numeric := 0; v_perc numeric; v_com numeric; v_total numeric; v_rep numeric;
  v_abat numeric := 0;
  v_comp numeric := 0; v_cupom_app numeric := 0; v_taxa_mp numeric := 0; v_parte numeric := 0;
  v_retirada boolean := coalesce(p_tipo_entrega, 'entrega') = 'retirada';
  v_itens jsonb := '[]'::jsonb;
  v_ped public.pedidos;
begin
  if v_uid is null then raise exception 'Sessão expirada. Entre de novo.'; end if;
  perform aplicar_troca_planos(p_loja); -- troca de plano/mensalidade do mês, se ainda não rodou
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
    -- Grupos de opções (tamanho, massa, borda, sabores...): preço vem do cadastro
    v_ops := coalesce(it->'opcoes', '[]'::jsonb);
    if jsonb_typeof(v_ops) <> 'array' or jsonb_array_length(v_ops) > 40 then raise exception 'Opções inválidas no carrinho'; end if;
    -- Anúncio que já é um sabor (ex.: "Pizza Calabresa"): esse sabor entra sempre e conta no limite do tamanho
    v_proprio := _sabor_do_anuncio(prod.id);
    if v_proprio is not null and not (v_ops ? v_proprio::text) then
      v_ops := jsonb_build_array(v_proprio::text) || v_ops;
    end if;
    if (select count(*) from jsonb_array_elements_text(v_ops)) <> (select count(distinct x) from jsonb_array_elements_text(v_ops) x) then
      raise exception 'Opção repetida em "%"', prod.nome;
    end if;
    if exists (select 1 from jsonb_array_elements_text(v_ops) x
               left join grupo_opcoes o on o.id::text = x and o.ativo
               left join produto_grupos pg on pg.id = o.grupo_id and pg.produto_id = prod.id
               where pg.id is null) then
      raise exception 'Uma opção de "%" mudou. Tire o item do carrinho e adicione de novo.', prod.nome;
    end if;
    v_tam := null;
    select o.* into v_tam from grupo_opcoes o join produto_grupos pg on pg.id = o.grupo_id
      where pg.produto_id = prod.id and pg.eh_tamanho and o.id::text in (select jsonb_array_elements_text(v_ops)) limit 1;
    for g in select * from produto_grupos pg where pg.produto_id = prod.id
                and exists (select 1 from grupo_opcoes o where o.grupo_id = pg.id and o.ativo) order by pg.ordem, pg.criado_em loop
      v_max := case when g.segue_tamanho and v_tam.id is not null then least(g.max, coalesce(v_tam.max_sabores, 1)) else g.max end;
      select count(*), coalesce(sum(s.p), 0), coalesce(max(s.p), 0), coalesce(avg(s.p), 0),
             coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'nome', s.nome, 'preco', s.p, 'qtd', 1, 'grupo', g.nome, 'grupo_id', g.id,
               'pedacos', s.pedacos) order by s.ordem, s.nome), '[]'::jsonb)
        into v_n, v_soma, v_maior, v_media, v_lista
        from (select o.id, o.nome, o.ordem, o.pedacos,
                     coalesce(case when v_tam.id is not null then nullif(o.precos_por_tamanho->>(v_tam.id::text), '')::numeric end, o.preco) as p
              from grupo_opcoes o where o.grupo_id = g.id and o.ativo and o.id::text in (select jsonb_array_elements_text(v_ops))) s;
      if v_n < g.min or v_n > v_max then
        if g.min = v_max then raise exception 'Em "%", escolha % opção(ões) em "%".', prod.nome, g.min, g.nome;
        else raise exception 'Em "%", escolha de % a % opções em "%".', prod.nome, g.min, v_max, g.nome; end if;
      end if;
      v_unit := v_unit + case g.tipo_preco when 'maior' then v_maior when 'media' then round(v_media, 2) else v_soma end;
      v_ads := v_ads || v_lista;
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
  v_perc := coalesce((select comissao from planos where id = l.plano_id),
    case when p_metodo = 'cartao_online' then coalesce(cfg.taxa_cartao_online, 0) else coalesce(cfg.taxa_pix_entrega, 0) end);
  v_total := round(v_sub + v_frete + v_conv - v_desc, 2);
  v_com := round(v_sub * v_perc / 100, 2);
  v_rep := round(v_sub - v_com + v_frete - case when c.loja_id is not null then v_desc else 0 end, 2);
  -- Venda online: abate a dívida da loja (até X% do repasse, X = config_app.abatimento_divida_perc)
  if p_metodo <> 'entrega' and v_rep > 0 then
    v_abat := round(least(divida_para_abater(p_loja), v_rep * coalesce(cfg.abatimento_divida_perc, 30) / 100), 2);
    v_abat := greatest(coalesce(v_abat, 0), 0);
    v_rep := v_rep - v_abat;
  end if;
  -- v36: venda online com a loja tendo crédito (o SambaFood deve a ela): a parte do SambaFood
  -- sai desse crédito em vez de ficar retida no Mercado Pago, até o crédito zerar.
  -- Mesma conta do split (criar-pagamento-split, parteDoApp). Não acontece junto com o abatimento
  -- de dívida: dívida só existe com saldo negativo e crédito só com saldo positivo.
  if p_metodo <> 'entrega' and v_abat = 0 then
    v_cupom_app := case when c.loja_id is null then v_desc else 0 end;
    v_taxa_mp := case when coalesce(cfg.repassar_taxa_mp, true) then 0
                 else round(greatest(v_total - v_frete, 0)
                   * (case when p_metodo = 'pix_online' then coalesce(cfg.taxa_mp_pix_percent, 0.99)
                           else coalesce(cfg.taxa_mp_cartao_percent, 4.98) end) / 100, 2) end;
    v_parte := greatest(v_com + v_conv - v_cupom_app - v_taxa_mp, 0);
    v_comp := round(least(v_parte, v_total, credito_para_compensar(p_loja)), 2);
    v_comp := greatest(coalesce(v_comp, 0), 0);
  end if;

  -- Marca interna: a trava do pedido zera abatimento/compensação em inserts feitos fora desta função
  perform set_config('sambafood.interno', '1', true);
  insert into pedidos (cliente_id, loja_id, status, metodo_pagamento, pago_online, subtotal_produtos, valor_entrega,
    taxa_conveniencia, desconto_cupom, cupom_codigo, total_cliente, comissao_app, repasse_lojista, abatimento_divida, compensado_credito, tipo_entrega,
    endereco_entrega, cliente_lat, cliente_lng)
  values (v_uid, p_loja, case when p_metodo = 'entrega' then 'pendente' else 'aguardando_pagamento' end, p_metodo, false,
    v_sub, v_frete, v_conv, v_desc, case when v_desc > 0 then c.codigo else null end, v_total, v_com, v_rep, v_abat, v_comp,
    case when v_retirada then 'retirada' else 'entrega' end,
    case when v_retirada then 'Retirada no local' else left(trim(p_endereco), 300) end,
    case when v_retirada then null else p_lat end, case when v_retirada then null else p_lng end)
  returning * into v_ped;
  perform set_config('sambafood.interno', '', true);

  insert into pedido_itens (pedido_id, produto_id, nome_produto, quantidade, preco_unitario, adicionais, observacao)
  select v_ped.id, (x->>'produto_id')::uuid, x->>'nome', (x->>'qtd')::int, (x->>'preco')::numeric, x->'adicionais', x->>'obs'
  from jsonb_array_elements(v_itens) x;

  return v_ped;
end $function$;

commit;
