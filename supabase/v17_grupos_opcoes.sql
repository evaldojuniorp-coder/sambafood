-- v17: Grupos de opções por produto (modelo iFood, serve para pizza).
-- produto_grupos: Tamanho / Massa / Borda / Sabores ... com mínimo e máximo de escolhas.
--   tipo_preco: 'soma' (soma as escolhas), 'maior' (cobra a mais cara) ou 'media' (média) — os dois últimos para pizza de vários sabores.
--   eh_tamanho: o grupo de tamanho (cada opção tem pedacos e max_sabores 1–4).
--   segue_tamanho: o máximo do grupo (Sabores) segue o max_sabores do tamanho escolhido.
-- grupo_opcoes.precos_por_tamanho: {"<id da opção de tamanho>": preço} — se faltar, vale preco.
create table if not exists public.produto_grupos (
  id uuid primary key default gen_random_uuid(),
  produto_id uuid not null references public.produtos(id) on delete cascade,
  loja_id uuid not null references public.lojas(id) on delete cascade,
  nome text not null,
  min int not null default 0 check (min >= 0 and min <= 20),
  max int not null default 1 check (max >= 1 and max <= 20),
  tipo_preco text not null default 'soma' check (tipo_preco in ('soma', 'maior', 'media')),
  eh_tamanho boolean not null default false,
  segue_tamanho boolean not null default false,
  ordem int not null default 0,
  criado_em timestamptz not null default now(),
  check (min <= max)
);
create table if not exists public.grupo_opcoes (
  id uuid primary key default gen_random_uuid(),
  grupo_id uuid not null references public.produto_grupos(id) on delete cascade,
  nome text not null,
  preco numeric(10,2) not null default 0 check (preco >= 0),
  ativo boolean not null default true,
  ordem int not null default 0,
  pedacos int check (pedacos is null or pedacos between 1 and 32),
  max_sabores int check (max_sabores is null or max_sabores between 1 and 4),
  precos_por_tamanho jsonb,
  criado_em timestamptz not null default now()
);
create index if not exists produto_grupos_produto on public.produto_grupos(produto_id);
create index if not exists grupo_opcoes_grupo on public.grupo_opcoes(grupo_id);

alter table public.produto_grupos enable row level security;
alter table public.grupo_opcoes enable row level security;
drop policy if exists grupo_ler on public.produto_grupos;
create policy grupo_ler on public.produto_grupos for select using (true);
drop policy if exists grupo_gerir on public.produto_grupos;
create policy grupo_gerir on public.produto_grupos for all
  using (eh_dono_loja(loja_id) or eh_admin())
  with check (eh_admin() or (eh_dono_loja(loja_id) and exists (select 1 from produtos p where p.id = produto_id and p.loja_id = produto_grupos.loja_id)));
drop policy if exists opcao_ler on public.grupo_opcoes;
create policy opcao_ler on public.grupo_opcoes for select using (true);
drop policy if exists opcao_gerir on public.grupo_opcoes;
create policy opcao_gerir on public.grupo_opcoes for all
  using (exists (select 1 from produto_grupos g where g.id = grupo_id and (eh_dono_loja(g.loja_id) or eh_admin())))
  with check (exists (select 1 from produto_grupos g where g.id = grupo_id and (eh_dono_loja(g.loja_id) or eh_admin())));
grant select on public.produto_grupos, public.grupo_opcoes to anon, authenticated;
grant insert, update, delete on public.produto_grupos, public.grupo_opcoes to authenticated;

-- criar_pedido: agora também valida e cobra as opções (p_itens[].opcoes = [id da opção, ...])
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
end $function$;


