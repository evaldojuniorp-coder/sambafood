-- v43: área pintada no mapa (pincel). Rode no SQL Editor do Supabase.
-- Não cria coluna: a pintura fica em lojas.areas_bloqueadas com chaves "a<passo>:floor(lat*passo):floor(lng*passo)".
-- Se a loja tem pintura, o ponto precisa cair num quadradinho pintado (além do raio/faixas e dos bloqueios).
-- criar_pedido já chama frete_entrega (v41), então passa a validar sozinho.
create or replace function public.frete_entrega(l public.lojas, p_lat double precision, p_lng double precision, p_sub numeric)
 returns numeric language plpgsql stable set search_path to 'public' as $$
declare
  v_dist numeric := 0; v_frete numeric := 0; f jsonb; v_achou boolean := false; v_passo int;
begin
  if jsonb_typeof(l.areas_bloqueadas) = 'array'
     and l.areas_bloqueadas ? (floor(p_lat * 200)::bigint::text || ':' || floor(p_lng * 200)::bigint::text) then
    raise exception 'Fora da área: esta loja não entrega no seu endereço';
  end if;

  if jsonb_typeof(l.areas_bloqueadas) = 'array' then
    select substring(x from '^a([0-9]+):')::int into v_passo
      from jsonb_array_elements_text(l.areas_bloqueadas) x where x like 'a%' limit 1;
    if v_passo is not null and v_passo > 0 and not (l.areas_bloqueadas ?
       ('a' || v_passo::text || ':' || floor(p_lat * v_passo)::bigint::text || ':' || floor(p_lng * v_passo)::bigint::text)) then
      raise exception 'Fora da área: esta loja não entrega no seu endereço';
    end if;
  end if;

  if l.tipo_frete = 'fixo' then
    if l.latitude is not null and l.longitude is not null and round((6371 * 2 * atan2(
      sqrt(sin(radians(p_lat - l.latitude) / 2) ^ 2 + cos(radians(l.latitude)) * cos(radians(p_lat)) * sin(radians(p_lng - l.longitude) / 2) ^ 2),
      sqrt(1 - (sin(radians(p_lat - l.latitude) / 2) ^ 2 + cos(radians(l.latitude)) * cos(radians(p_lat)) * sin(radians(p_lng - l.longitude) / 2) ^ 2))
    ))::numeric, 2) > coalesce(l.raio_maximo_km, 10) then
      raise exception 'Fora da área: esta loja entrega até % km', coalesce(l.raio_maximo_km, 10);
    end if;
    return case when coalesce(l.frete_gratis_acima, 0) > 0 and p_sub >= l.frete_gratis_acima then 0
                else coalesce(l.frete_fixo_valor, 0) end;
  end if;

  if l.latitude is not null and l.longitude is not null then
    v_dist := round((6371 * 2 * atan2(
      sqrt(sin(radians(p_lat - l.latitude) / 2) ^ 2 + cos(radians(l.latitude)) * cos(radians(p_lat)) * sin(radians(p_lng - l.longitude) / 2) ^ 2),
      sqrt(1 - (sin(radians(p_lat - l.latitude) / 2) ^ 2 + cos(radians(l.latitude)) * cos(radians(p_lat)) * sin(radians(p_lng - l.longitude) / 2) ^ 2))
    ))::numeric, 2);
  end if;

  if l.tipo_frete = 'faixas' and jsonb_typeof(l.faixas_entrega) = 'array' and jsonb_array_length(l.faixas_entrega) > 0 then
    for f in select x from jsonb_array_elements(l.faixas_entrega) x order by (x->>'ate_km')::numeric loop
      if v_dist <= (f->>'ate_km')::numeric then
        v_frete := coalesce((f->>'taxa')::numeric, 0); v_achou := true; exit;
      end if;
    end loop;
    if not v_achou then
      raise exception 'Fora da área: você está a % km e esta loja não entrega tão longe', v_dist;
    end if;
    if coalesce(l.frete_gratis_acima, 0) > 0 and p_sub >= l.frete_gratis_acima then v_frete := 0; end if;
    return v_frete;
  end if;

  if v_dist > coalesce(l.raio_maximo_km, 10) then
    raise exception 'Fora da área: você está a % km e esta loja entrega até % km', v_dist, coalesce(l.raio_maximo_km, 10);
  end if;
  if v_dist <= coalesce(l.frete_base_km, 2) then
    return coalesce(l.frete_base_valor, 4);
  end if;
  return coalesce(l.frete_base_valor, 4) + ceil(v_dist - coalesce(l.frete_base_km, 2)) * coalesce(l.frete_adicional_km, 1.5);
end $$;
