-- v29: Duplicar produto (ex.: anuncia "Pizza Calabresa" e duplica para "Pizza Portuguesa"),
-- copiando adicionais, grupos de opções e opções. Os preços por tamanho são remapeados
-- para os ids dos tamanhos novos. O produto novo nasce com "(cópia)" no nome e um sabor
-- com o nome novo precisa existir na lista para já vir marcado.
create or replace function public.duplicar_produto(p_produto uuid, p_nome text default null)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare
  p produtos; v_novo uuid; g produto_grupos; v_g uuid; mapa jsonb := '{}'::jsonb; o grupo_opcoes; v_o uuid;
begin
  select * into p from produtos where id = p_produto;
  if not found then raise exception 'Produto não encontrado'; end if;
  if not exists (select 1 from lojas where id = p.loja_id and (dono_id = auth.uid() or eh_admin())) then
    raise exception 'Sem permissão';
  end if;
  insert into produtos (loja_id, nome, descricao, preco, categoria, imagem_url, disponivel, sabores_separados)
  values (p.loja_id, coalesce(nullif(trim(p_nome), ''), p.nome || ' (cópia)'), p.descricao, p.preco, p.categoria, p.imagem_url, p.disponivel, p.sabores_separados)
  returning id into v_novo;

  insert into produto_adicionais (produto_id, loja_id, nome, preco, ativo)
  select v_novo, loja_id, nome, preco, ativo from produto_adicionais where produto_id = p_produto order by criado_em;

  -- 1ª passada: grupos e opções; guarda id antigo -> novo das opções (para os tamanhos)
  for g in select * from produto_grupos where produto_id = p_produto order by ordem, criado_em loop
    insert into produto_grupos (produto_id, loja_id, nome, min, max, tipo_preco, eh_tamanho, segue_tamanho, ordem)
    values (v_novo, g.loja_id, g.nome, g.min, g.max, g.tipo_preco, g.eh_tamanho, g.segue_tamanho, g.ordem)
    returning id into v_g;
    for o in select * from grupo_opcoes where grupo_id = g.id order by ordem, criado_em loop
      insert into grupo_opcoes (grupo_id, nome, preco, ativo, ordem, pedacos, max_sabores, precos_por_tamanho, descricao)
      values (v_g, o.nome, o.preco, o.ativo, o.ordem, o.pedacos, o.max_sabores, o.precos_por_tamanho, o.descricao)
      returning id into v_o;
      mapa := mapa || jsonb_build_object(o.id::text, v_o::text);
    end loop;
  end loop;

  -- 2ª passada: troca as chaves de precos_por_tamanho pelos ids dos tamanhos novos
  update grupo_opcoes go set precos_por_tamanho = (
      select coalesce(jsonb_object_agg(coalesce(mapa->>k, k), v), '{}'::jsonb)
        from jsonb_each(go.precos_por_tamanho) as e(k, v))
   where go.grupo_id in (select id from produto_grupos where produto_id = v_novo)
     and go.precos_por_tamanho is not null and go.precos_por_tamanho <> '{}'::jsonb;

  return v_novo;
end $$;
grant execute on function public.duplicar_produto(uuid, text) to authenticated;
