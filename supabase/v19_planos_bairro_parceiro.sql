-- v19: Planos Bairro e Parceiro (comissão por plano) + abatimento automático de dívida nas vendas online.
--
-- COMO RODAR: cole tudo no SQL Editor do Supabase e clique em Run. Pode rodar mais de uma vez.
-- DEPOIS: publique de novo a função criar-pagamento-split
--   (supabase functions deploy criar-pagamento-split) — ela volta a separar a parte do SambaFood
--   (comissão + R$ 1 do cartão + abatimento de dívida) no Mercado Pago.
-- CRON (opcional, recomendado): veja o fim deste arquivo (dia 1: troca de plano e mensalidade do Parceiro).
--
-- Regras:
--   Bairro (padrão): R$ 0/mês, 3% de cada pedido entregue.  Parceiro: R$ 79/mês, 1% de cada pedido entregue.
--   Comissão só em pedido entregue (cancelado não paga). Vale para Pix, cartão e pagamento na entrega.
--   Troca de plano: 1 vez por mês, vale a partir do mês seguinte.
--   Mensalidade do Parceiro: lançada na carteira (saldo) da loja no começo do mês -> paga no acerto ou por Pix.
--   Dívida da loja (saldo negativo da carteira) é abatida sozinha nas vendas online: até 30% do repasse de cada venda.

-- 0) Correção da v18: a coluna aceita_entrega ficou sem permissão de leitura e a lista de lojas
--    dava "permission denied for table lojas" (lojas sumiam na versão web e no app).
grant select (aceita_entrega) on public.lojas to anon, authenticated;

-- 1) Planos
alter table public.planos add column if not exists comissao numeric;
alter table public.planos add column if not exists ativo boolean not null default true;
insert into public.planos (id, nome, faturamento_ate, preco, ordem, comissao, ativo) values
  ('bairro',   'Bairro',   null, 0,  0, 3, true),
  ('parceiro', 'Parceiro', null, 79, 1, 1, true)
on conflict (id) do update set nome = excluded.nome, faturamento_ate = null, preco = excluded.preco,
  ordem = excluded.ordem, comissao = excluded.comissao, ativo = true;
-- Planos antigos ficam guardados (não quebram nada), mas escondidos
update public.planos set ativo = false where id not in ('bairro', 'parceiro');

-- 2) Lojas: todas no Bairro, padrão Bairro, troca agendada
alter table public.lojas add column if not exists plano_proximo text references public.planos(id);
alter table public.lojas add column if not exists plano_trocado_em date;
alter table public.lojas alter column plano_id set default 'bairro';
update public.lojas set plano_id = 'bairro', plano_proximo = null
 where plano_id is null or plano_id not in ('bairro', 'parceiro');
grant select (plano_proximo, plano_trocado_em) on public.lojas to anon, authenticated;

-- O lojista não pode mudar o plano direto na tabela (só pelo escolher_plano).
-- Exceção: no cadastro (insert) ele escolhe Bairro ou Parceiro.
create or replace function public.travar_plano_loja()
 returns trigger language plpgsql security definer set search_path to 'public'
as $$
begin
  if eh_admin() or auth.uid() is null or current_setting('sambafood.troca_plano', true) = '1' then return new; end if;
  if tg_op = 'INSERT' then
    if new.plano_id is null or new.plano_id not in ('bairro', 'parceiro') then new.plano_id := 'bairro'; end if;
    new.plano_proximo := null; new.plano_trocado_em := current_date;
  else
    new.plano_id := old.plano_id; new.plano_proximo := old.plano_proximo; new.plano_trocado_em := old.plano_trocado_em;
  end if;
  return new;
end $$;
drop trigger if exists travar_plano_loja on public.lojas;
create trigger travar_plano_loja before insert or update on public.lojas
for each row execute function public.travar_plano_loja();

-- 3) Config: comissão padrão (se o plano não tiver), R$ 1 no cartão, % do abatimento de dívida.
--    A mensalidade antiga (assinatura no Mercado Pago) fica desligada: o app não esconde loja por ela.
alter table public.config_app add column if not exists abatimento_divida_perc numeric not null default 30;
update public.config_app
   set taxa_pix_entrega = 3, taxa_cartao_online = 3, taxa_conveniencia_cartao = 1,
       modelo_cobranca = 'planos', cobrar_mensalidade = false
 where id = 1;
grant select (abatimento_divida_perc) on public.config_app to anon, authenticated;

-- 4) Pedido guarda o abatimento de dívida (já descontado do repasse_lojista)
alter table public.pedidos add column if not exists abatimento_divida numeric not null default 0;
grant select (abatimento_divida) on public.pedidos to authenticated;

-- 5) Mensalidades lançadas (uma por loja por mês) — evita cobrar duas vezes
create table if not exists public.mensalidades_lancadas (
  loja_id uuid not null references public.lojas(id) on delete cascade,
  mes date not null,              -- dia 1 do mês
  plano_id text not null references public.planos(id),
  valor numeric not null,
  criado_em timestamptz not null default now(),
  primary key (loja_id, mes)
);
alter table public.mensalidades_lancadas enable row level security;
revoke all on public.mensalidades_lancadas from anon;
drop policy if exists mensalidade_ler on public.mensalidades_lancadas;
create policy mensalidade_ler on public.mensalidades_lancadas for select to authenticated
  using (eh_admin() or exists (select 1 from public.lojas l where l.id = loja_id and l.dono_id = auth.uid()));
grant select on public.mensalidades_lancadas to authenticated;

-- 6) Rotina do mês (dia 1, e também chamada sozinha ao criar pedido / escolher plano):
--    a) troca agendada vira o plano atual;  b) lança a mensalidade do mês (se o plano tiver) na carteira.
--    Seguro chamar a qualquer hora: não repete nada no mesmo mês.
create or replace function public.aplicar_troca_planos(p_loja uuid default null)
 returns int language plpgsql security definer set search_path to 'public'
as $$
declare
  v_mes date := date_trunc('month', (now() at time zone 'America/Sao_Paulo'))::date;
  v_n int := 0; r record;
begin
  perform set_config('sambafood.troca_plano', '1', true);
  update lojas set plano_id = plano_proximo, plano_proximo = null
   where plano_proximo is not null and coalesce(plano_trocado_em, date '2000-01-01') < v_mes
     and (p_loja is null or id = p_loja);
  get diagnostics v_n = row_count;
  for r in select l.id, l.plano_id, p.preco from lojas l join planos p on p.id = l.plano_id
            where coalesce(l.ativa, true) and p.preco > 0 and (p_loja is null or l.id = p_loja)
              and not exists (select 1 from mensalidades_lancadas m where m.loja_id = l.id and m.mes = v_mes) loop
    insert into mensalidades_lancadas (loja_id, mes, plano_id, valor) values (r.id, v_mes, r.plano_id, r.preco)
      on conflict do nothing;
    if found then
      update lojas set saldo_carteira = coalesce(saldo_carteira, 0) - r.preco where id = r.id;
    end if;
  end loop;
  perform set_config('sambafood.troca_plano', '', true);
  return v_n;
end $$;
revoke all on function public.aplicar_troca_planos(uuid) from public, anon;
grant execute on function public.aplicar_troca_planos(uuid) to authenticated;

-- 7) Lojista escolhe o plano: 1 vez por mês, vale no mês seguinte.
create or replace function public.escolher_plano(p_plano text)
 returns lojas language plpgsql security definer set search_path to 'public'
as $$
declare
  l lojas; v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  select * into l from lojas where dono_id = auth.uid() limit 1;
  if not found or not eh_dono_loja(l.id) then raise exception 'Só o dono da loja pode escolher o plano'; end if;
  if not exists (select 1 from planos where id = p_plano and ativo) then raise exception 'Plano inválido'; end if;
  perform aplicar_troca_planos(l.id);
  select * into l from lojas where id = l.id;
  if l.plano_trocado_em is not null and date_trunc('month', l.plano_trocado_em) = date_trunc('month', v_hoje) then
    raise exception 'Você já mudou de plano este mês. Dá para mudar de novo a partir do dia 1.';
  end if;
  perform set_config('sambafood.troca_plano', '1', true);
  update lojas set plano_proximo = case when p_plano = plano_id then null else p_plano end,
                   plano_trocado_em = v_hoje
   where id = l.id returning * into l;
  perform set_config('sambafood.troca_plano', '', true);
  return l;
end $$;
revoke all on function public.escolher_plano(text) from public, anon;
grant execute on function public.escolher_plano(text) to authenticated;

-- 8) Fim do reenquadramento automático por faturamento (a escolha agora é da loja).
--    A função assinatura-loja ('reenquadrar') não troca nada quando isto devolve null.
create or replace function public.plano_por_faturamento(p_valor numeric)
 returns text language sql stable set search_path to 'public'
as $$ select null::text $$;
-- Se você agendou o cron antigo, desligue:
-- select cron.unschedule('reenquadrar-planos');

-- 9) Dívida que ainda pode ser abatida (saldo negativo menos o que já está reservado em vendas online em andamento)
create or replace function public.divida_para_abater(p_loja uuid)
 returns numeric language sql stable security definer set search_path to 'public'
as $$
  select greatest(
    greatest(-coalesce((select saldo_carteira from lojas where id = p_loja), 0), 0)
    - coalesce((select sum(abatimento_divida) from pedidos
                 where loja_id = p_loja and metodo_pagamento <> 'entrega' and abatimento_divida > 0
                   and status not in ('entregue', 'cancelado')
                   and (status <> 'aguardando_pagamento' or criado_em > now() - interval '1 hour')), 0),
    0);
$$;
revoke all on function public.divida_para_abater(uuid) from public, anon;

-- 10) Carteira na entrega: comissão do pedido na entrega (como antes) e, na venda online,
--     o abatimento separado no Mercado Pago diminui a dívida. Cancelado não mexe em nada.
create or replace function public.processar_financeiro_pedido()
 returns trigger language plpgsql security definer set search_path to 'public'
as $function$
declare
  v_cupom_app numeric := case when new.cupom_pago_por = 'loja' then 0 else coalesce(new.desconto_cupom,0) end;
  v_perc numeric;
  v_repassa boolean;
  v_taxa_mp numeric;
  v_parte_app numeric;
begin
  if not (new.status = 'entregue' and old.status <> 'entregue') then
    return new;
  end if;

  if new.metodo_pagamento = 'entrega' then
    update lojas set saldo_carteira = saldo_carteira - (new.comissao_app - v_cupom_app) where id = new.loja_id;

  elsif new.metodo_pagamento in ('pix_online','cartao_online') then
    select case when new.metodo_pagamento = 'pix_online' then coalesce(taxa_mp_pix_percent,0.99)
                else coalesce(taxa_mp_cartao_percent,4.98) end,
           coalesce(repassar_taxa_mp, true)
      into v_perc, v_repassa from config_app where id = 1;
    v_taxa_mp := case when v_repassa then 0
                 else round(greatest(new.total_cliente - coalesce(new.valor_entrega,0), 0) * coalesce(v_perc,0) / 100, 2) end;
    v_parte_app := new.comissao_app + coalesce(new.taxa_conveniencia,0) - v_cupom_app - v_taxa_mp;
    if v_parte_app < 0 then
      update lojas set saldo_carteira = saldo_carteira + (-v_parte_app) where id = new.loja_id;
    end if;
    -- Só abate se o pagamento foi aprovado (pago_online) — o SambaFood já recebeu esse valor no split.
    if coalesce(new.abatimento_divida, 0) > 0 and coalesce(new.pago_online, false) then
      update lojas set saldo_carteira = saldo_carteira + new.abatimento_divida where id = new.loja_id;
    end if;
  end if;
  return new;
end $function$;

-- 11) criar_pedido: igual à v17, mas a comissão vem do plano da loja e calcula o abatimento de dívida.
create or replace function public.criar_pedido(p_loja uuid, p_metodo text, p_tipo_entrega text, p_endereco text, p_lat double precision, p_lng double precision, p_cupom text, p_itens jsonb)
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
  v_ops jsonb; g public.produto_grupos; v_tam public.grupo_opcoes; v_max int;
  v_n int; v_soma numeric; v_maior numeric; v_media numeric; v_lista jsonb;
  v_sub numeric := 0; v_frete numeric := 0; v_dist numeric := 0;
  v_conv numeric := 0; v_desc numeric := 0; v_perc numeric; v_com numeric; v_total numeric; v_rep numeric;
  v_abat numeric := 0;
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

  insert into pedidos (cliente_id, loja_id, status, metodo_pagamento, pago_online, subtotal_produtos, valor_entrega,
    taxa_conveniencia, desconto_cupom, cupom_codigo, total_cliente, comissao_app, repasse_lojista, abatimento_divida, tipo_entrega,
    endereco_entrega, cliente_lat, cliente_lng)
  values (v_uid, p_loja, case when p_metodo = 'entrega' then 'pendente' else 'aguardando_pagamento' end, p_metodo, false,
    v_sub, v_frete, v_conv, v_desc, case when v_desc > 0 then c.codigo else null end, v_total, v_com, v_rep, v_abat,
    case when v_retirada then 'retirada' else 'entrega' end,
    case when v_retirada then 'Retirada no local' else left(trim(p_endereco), 300) end,
    case when v_retirada then null else p_lat end, case when v_retirada then null else p_lng end)
  returning * into v_ped;

  insert into pedido_itens (pedido_id, produto_id, nome_produto, quantidade, preco_unitario, adicionais, observacao)
  select v_ped.id, (x->>'produto_id')::uuid, x->>'nome', (x->>'qtd')::int, (x->>'preco')::numeric, x->'adicionais', x->>'obs'
  from jsonb_array_elements(v_itens) x;

  return v_ped;
end $function$;




-- 12) CRON (opcional, recomendado). Precisa da extensão pg_cron (Database > Extensions).
--     Todo dia 1, às 00:05 de Brasília (03:05 UTC): troca de plano + mensalidade do Parceiro na carteira.
--     Mesmo sem o cron, a rotina roda sozinha no primeiro pedido / escolha de plano da loja no mês.
-- select cron.schedule('planos-dia-1', '5 3 1 * *', $$ select public.aplicar_troca_planos(); $$);
-- E desligue o antigo, se existir:
-- select cron.unschedule('reenquadrar-planos');

-- Roda agora uma vez (seguro: não repete no mesmo mês)
select public.aplicar_troca_planos();
