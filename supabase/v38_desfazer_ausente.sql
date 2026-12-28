-- v38: "Cliente apareceu, desfazer". Até 10 minutos depois do cancelamento por cliente ausente,
-- o motoboy (pelo link) ou a loja voltam o pedido para "saiu para entrega".

-- Horas: na volta, limpa cancelado_em/finalizado_em (só nessa transição e só pela marca interna)
create or replace function public.marcar_tempos_pedido()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if tg_op = 'INSERT' then
    new.recebido_em := null; new.preparo_em := null; new.saiu_em := null;
    new.entregue_em := null; new.cancelado_em := null; new.finalizado_em := null;
  else
    new.recebido_em := old.recebido_em; new.preparo_em := old.preparo_em; new.saiu_em := old.saiu_em;
    new.entregue_em := old.entregue_em; new.cancelado_em := old.cancelado_em;
    new.finalizado_em := old.finalizado_em;
    if new.status is not distinct from old.status then return new; end if;
    if old.status = 'cancelado' and new.status = 'saiu_entrega'
       and coalesce(current_setting('sambafood.desfazer', true), '') = '1' then
      new.cancelado_em := null; new.finalizado_em := null;
      return new;
    end if;
  end if;
  case new.status
    when 'pendente' then new.recebido_em := coalesce(new.recebido_em, now());
    when 'preparo' then new.preparo_em := coalesce(new.preparo_em, now());
    when 'saiu_entrega' then new.saiu_em := coalesce(new.saiu_em, now());
    when 'entregue' then
      new.entregue_em := coalesce(new.entregue_em, now());
      new.finalizado_em := coalesce(new.finalizado_em, new.entregue_em);
    when 'cancelado' then
      new.cancelado_em := coalesce(new.cancelado_em, now());
      new.finalizado_em := coalesce(new.finalizado_em, new.cancelado_em);
    else null;
  end case;
  return new;
end $function$;

create or replace function public._desfazer_ausente(p_id uuid, p_quem text)
returns text language plpgsql security definer set search_path = public as $$
declare p pedidos%rowtype; v_dono uuid; v_loja text;
begin
  select * into p from pedidos where id = p_id for update;
  if not found then return 'nao_encontrado'; end if;
  if p.status <> 'cancelado' or coalesce(p.motivo_cancelamento, '') not like 'Cliente não foi encontrado%' then
    return 'nao_pode';
  end if;
  if p.cancelado_em is null or now() > p.cancelado_em + interval '10 minutes' then return 'prazo'; end if;

  perform set_config('sambafood.interno', '1', true);
  perform set_config('sambafood.desfazer', '1', true);
  update pedidos set status = 'saiu_entrega', cancelado_por = null, motivo_cancelamento = null,
         ausente_lat = null, ausente_lng = null
   where id = p.id;
  -- Cupom devolvido no cancelamento volta a ser usado
  if p.cupom_codigo is not null and coalesce(p.desconto_cupom, 0) > 0 and not p.cupom_consumido then
    update cupons set verba_utilizada = verba_utilizada + p.desconto_cupom where codigo = upper(p.cupom_codigo);
    update pedidos set cupom_consumido = true where id = p.id;
  end if;
  perform set_config('sambafood.desfazer', '', true);
  perform set_config('sambafood.interno', '', true);

  -- Tira a punição de ausência (pedido pago na entrega)
  if p.metodo_pagamento = 'entrega' then
    update perfis set ausencias = greatest(0, ausencias - 1),
                      so_online_restantes = case when ausencias - 1 <= 0 then 0 else so_online_restantes end
     where id = p.cliente_id;
  end if;

  select dono_id, nome into v_dono, v_loja from lojas where id = p.loja_id;
  perform _avisar_usuario(p.cliente_id, 'cliente', 'Entrega retomada',
    'O motoboy encontrou você. Seu pedido de ' || coalesce(v_loja, 'a loja') || ' voltou para entrega.'
    || case when p.metodo_pagamento = 'entrega' then ' O pagamento na entrega continua liberado.' else '' end,
    '/sambafood/app/cliente');
  if p_quem = 'motoboy' then
    perform _avisar_usuario(v_dono, 'loja', 'Cliente apareceu',
      'Pedido #' || upper(left(p.id::text, 6)) || ' voltou para entrega: o motoboy encontrou o cliente.',
      '/sambafood/app/lojista');
  end if;
  return 'ok';
end $$;
revoke all on function public._desfazer_ausente(uuid, text) from public, anon, authenticated;

create or replace function public.entregador_desfazer_ausente(p_token text)
returns text language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  select id into v_id from pedidos where token_entregador::text = p_token;
  if v_id is null then return 'nao_encontrado'; end if;
  return _desfazer_ausente(v_id, 'motoboy');
end $$;
grant execute on function public.entregador_desfazer_ausente(text) to anon, authenticated;

create or replace function public.loja_desfazer_ausente(p_pedido uuid)
returns text language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from pedidos pe join lojas l on l.id = pe.loja_id
                  where pe.id = p_pedido and (l.dono_id = auth.uid() or eh_admin())) then
    return 'nao_encontrado';
  end if;
  return _desfazer_ausente(p_pedido, 'loja');
end $$;
revoke all on function public.loja_desfazer_ausente(uuid) from public, anon;
grant execute on function public.loja_desfazer_ausente(uuid) to authenticated;
