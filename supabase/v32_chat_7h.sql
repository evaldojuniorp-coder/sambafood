-- v32 (27/12/2026): conversa do pedido encerra 7 horas depois do fim do pedido (padrão iFood).
-- - pedidos.finalizado_em: hora (do banco) em que o pedido ficou entregue ou cancelado.
--   Preenchida retroativamente: entregue_em / cancelado_em e, quando faltam (pedidos antigos),
--   o último horário conhecido do pedido.
-- - Depois de finalizado_em + 7h ninguém escreve mais (cliente, loja ou motoboy):
--   o insert em mensagens_pedido e entregador_enviar_mensagem dão erro 'Chat fechado ...'.
-- - Dentro das 7h o motoboy ainda pode responder (pedido entregue ou cancelado depois de sair).
-- - chat_pedido_info(pedido, token): o app pergunta ao banco se a conversa está encerrada
--   (hora do servidor, não a do celular).

begin;

alter table public.pedidos add column if not exists finalizado_em timestamptz;

-- Retroativo (antes de trocar a função de tempos, que passa a proteger a coluna)
update public.pedidos
   set finalizado_em = coalesce(
         case when status = 'entregue' then entregue_em end,
         case when status = 'cancelado' then cancelado_em end,
         greatest(criado_em, recebido_em, preparo_em, saiu_em, chegou_em))
 where status in ('entregue', 'cancelado') and finalizado_em is null;

-- Tempos do pedido: agora também marca finalizado_em
create or replace function public.marcar_tempos_pedido()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if tg_op = 'INSERT' then
    new.recebido_em := null; new.preparo_em := null; new.saiu_em := null;
    new.entregue_em := null; new.cancelado_em := null; new.finalizado_em := null;
  else
    -- Ninguém mexe nas horas à mão: sempre valem as que o banco marcou
    new.recebido_em := old.recebido_em; new.preparo_em := old.preparo_em; new.saiu_em := old.saiu_em;
    new.entregue_em := old.entregue_em; new.cancelado_em := old.cancelado_em;
    new.finalizado_em := old.finalizado_em;
    if new.status is not distinct from old.status then return new; end if;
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

-- Encerrada = pedido finalizado há 7 horas ou mais
create or replace function public._chat_encerrado(p_pedido uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select p.status in ('entregue', 'cancelado')
       and p.finalizado_em is not null
       and now() >= p.finalizado_em + interval '7 hours'
    from pedidos p where p.id = p_pedido), false);
$$;
revoke execute on function public._chat_encerrado(uuid) from public, anon, authenticated;

-- O app pergunta: { fechado, encerra_em }. Cliente/loja pelo id (só quem vê o pedido); motoboy pelo token.
create or replace function public.chat_pedido_info(p_pedido uuid default null, p_token text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_id uuid; v_fim timestamptz; v_status text;
begin
  if p_token is not null then
    select id, finalizado_em, status into v_id, v_fim, v_status from pedidos where token_entregador::text = p_token;
  elsif p_pedido is not null and pode_ver_pedido(p_pedido) then
    select id, finalizado_em, status into v_id, v_fim, v_status from pedidos where id = p_pedido;
  end if;
  if v_id is null then return null; end if;
  return jsonb_build_object(
    'fechado', _chat_encerrado(v_id),
    'encerra_em', case when v_status in ('entregue', 'cancelado') and v_fim is not null then v_fim + interval '7 hours' end);
end $$;
revoke execute on function public.chat_pedido_info(uuid, text) from public;
grant execute on function public.chat_pedido_info(uuid, text) to anon, authenticated;

-- Barreira no banco: nenhuma mensagem nova depois das 7 horas
create or replace function public._barrar_msg_chat_fechado()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if _chat_encerrado(new.pedido_id) then
    raise exception 'Chat fechado: a conversa deste pedido foi encerrada 7 horas depois do fim do pedido';
  end if;
  return new;
end $$;
drop trigger if exists trg_chat_fechado on public.mensagens_pedido;
create trigger trg_chat_fechado before insert on public.mensagens_pedido
  for each row execute function public._barrar_msg_chat_fechado();

-- Motoboy: pode escrever durante a entrega e até 7 horas depois do fim; depois, erro 'fechado'
create or replace function public.entregador_enviar_mensagem(p_token text, p_texto text)
 returns boolean language plpgsql security definer set search_path to 'public' as $function$
declare p pedidos%rowtype;
begin
  if coalesce(trim(p_texto), '') = '' then return false; end if;
  select * into p from pedidos where token_entregador::text = p_token;
  if not found then return false; end if;
  if _chat_encerrado(p.id) then
    raise exception 'Chat fechado: a conversa deste pedido foi encerrada 7 horas depois do fim do pedido';
  end if;
  if not (p.status in ('preparo', 'saiu_entrega')
          or p.status = 'entregue'
          or (p.status = 'cancelado' and p.saiu_em is not null)) then
    return false;
  end if;
  perform set_config('sambafood.autor', 'entregador', true);
  insert into mensagens_pedido (pedido_id, autor_tipo, texto)
  values (p.id, 'entregador', left(trim(p_texto), 1000));
  perform set_config('sambafood.autor', '', true);
  return true;
end $function$;
revoke execute on function public.entregador_enviar_mensagem(text, text) from public;
grant execute on function public.entregador_enviar_mensagem(text, text) to anon, authenticated;

-- Motoboy continua lendo a conversa depois do fim (também se cancelado depois de sair)
create or replace function public.entregador_mensagens(p_token text)
 returns table(id uuid, autor_tipo text, texto text, criado_em timestamptz)
 language sql stable security definer set search_path to 'public' as $function$
  select m.id, m.autor_tipo, m.texto, m.criado_em
  from mensagens_pedido m join pedidos p on p.id = m.pedido_id
  where p.token_entregador::text = p_token
    and (p.status in ('preparo','saiu_entrega','entregue') or (p.status = 'cancelado' and p.saiu_em is not null))
  order by m.criado_em;
$function$;

commit;
