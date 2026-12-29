-- v42: raio máximo também na taxa fixa. Rode no SQL Editor do Supabase.
create or replace function public.frete_entrega(l public.lojas, p_lat double precision, p_lng double precision, p_sub numeric)
 returns numeric language plpgsql stable set search_path to 'public' as $$
declare
  v_dist numeric := 0; v_frete numeric := 0; f jsonb; v_achou boolean := false;
begin
  if jsonb_typeof(l.areas_bloqueadas) = 'array'
     and l.areas_bloqueadas ? (floor(p_lat * 200)::bigint::text || ':' || floor(p_lng * 200)::bigint::text) then
    raise exception 'Fora da área: esta loja não entrega no seu endereço';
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
