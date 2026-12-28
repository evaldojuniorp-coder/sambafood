-- v34: antifraude do "Indique um vizinho"
--
-- Regras (aprovadas pelo Evaldo em 27/12/2026):
--  1) Quem indicou só ganha depois que o PRIMEIRO pedido entregue do indicado foi pago PELO APP
--     (Pix ou cartão no Mercado Pago, nunca "na entrega") e o valor pago é >= indicacao_valor_minimo_pago (padrão R$ 25).
--  2) Mesmo aparelho: o app guarda um id aleatório do aparelho. Uma indicação paga por aparelho;
--     aparelho repetido (ou o mesmo aparelho de quem indicou) => sem recompensa.
--  3) Mesmo cartão (6 primeiros + 4 últimos dígitos do pagamento no MP) que o de quem indicou => sem recompensa.
--  4) Mesmo endereço de entrega de quem indicou: NÃO bloqueia, fica "suspeita" para o admin aprovar ou recusar.
--  5) Recompensa sempre em cupom com validade e pedido mínimo, nunca saldo.
--  Sem limite mensal (o limite total indicacao_max_por_pessoa continua como estava).
--  Sem SMS, sem WhatsApp, sem CPF.

-- ---------- Configuração ----------
alter table public.config_app
  add column if not exists indicacao_valor_minimo_pago numeric not null default 25.00,
  add column if not exists indicacao_cupom_validade_dias int not null default 30;

-- ---------- Validade dos cupons ----------
alter table public.cupons add column if not exists valido_ate timestamptz;

create or replace function public.validar_cupom_pedido()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare c record;
begin
  new.cupom_consumido := false;
  if new.cupom_codigo is null or coalesce(new.desconto_cupom,0) = 0 then
    new.cupom_codigo := null; new.desconto_cupom := 0; new.cupom_pago_por := null;
    return new;
  end if;
  select * into c from cupons where codigo = upper(new.cupom_codigo);
  if not found or not c.ativo then raise exception 'Cupom inválido ou encerrado'; end if;
  if c.valido_ate is not null and c.valido_ate < now() then raise exception 'Cupom vencido'; end if;
  if c.cliente_id is not null and c.cliente_id <> new.cliente_id then raise exception 'Este cupom é de outra pessoa'; end if;
  if c.loja_id is not null and c.loja_id <> new.loja_id then raise exception 'Este cupom é de outra loja'; end if;
  if new.subtotal_produtos < c.pedido_minimo then raise exception 'Pedido abaixo do mínimo do cupom'; end if;
  new.desconto_cupom := least(new.desconto_cupom, c.valor_desconto);
  if c.verba_utilizada + new.desconto_cupom > c.limite_verba then raise exception 'Cupom esgotado'; end if;
  new.cupom_pago_por := case when c.loja_id is null then 'app' else 'loja' end;
  return new;
end $function$;

-- Cupom pessoal com validade (a versão antiga de 3 argumentos continua existindo)
create or replace function public._cupom_pessoal(p_cliente uuid, p_valor numeric, p_minimo numeric, p_dias int)
returns text language plpgsql security definer set search_path = public as $$
declare v_cod text := _novo_codigo('VIZ');
begin
  insert into cupons (codigo, valor_desconto, pedido_minimo, limite_verba, verba_utilizada, ativo, loja_id, cliente_id, valido_ate)
  values (v_cod, p_valor, p_minimo, p_valor, 0, true, null, p_cliente,
          case when coalesce(p_dias, 0) > 0 then now() + make_interval(days => p_dias) end);
  return v_cod;
end $$;
revoke all on function public._cupom_pessoal(uuid, numeric, numeric, int) from public, anon, authenticated;

-- ---------- Aparelhos ----------
create table if not exists public.dispositivos_usuario (
  usuario_id uuid not null references auth.users(id) on delete cascade,
  dispositivo_id text not null check (dispositivo_id ~ '^[A-Za-z0-9-]{16,64}$'),
  primeiro_em timestamptz not null default now(),
  visto_em timestamptz not null default now(),
  primary key (usuario_id, dispositivo_id)
);
create index if not exists dispositivos_usuario_disp on public.dispositivos_usuario (dispositivo_id);
alter table public.dispositivos_usuario enable row level security;
revoke all on public.dispositivos_usuario from anon, authenticated;
-- sem policies: só as funções abaixo leem e gravam

create or replace function public.registrar_dispositivo(p_dispositivo text)
returns void language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null or p_dispositivo is null or p_dispositivo !~ '^[A-Za-z0-9-]{16,64}$' then return; end if;
  insert into dispositivos_usuario (usuario_id, dispositivo_id) values (v_uid, p_dispositivo)
  on conflict (usuario_id, dispositivo_id) do update set visto_em = now();
end $$;
revoke all on function public.registrar_dispositivo(text) from public, anon;
grant execute on function public.registrar_dispositivo(text) to authenticated;

-- ---------- Cartão usado no pagamento (só um resumo, nunca o número) ----------
-- digest = sha256('6 primeiros:4 últimos'). Gravado pelas funções de pagamento (service_role).
create table if not exists public.cartoes_pagamento (
  pedido_id uuid primary key references public.pedidos(id) on delete cascade,
  cliente_id uuid not null references auth.users(id) on delete cascade,
  digest text not null,
  criado_em timestamptz not null default now()
);
create index if not exists cartoes_pagamento_cliente on public.cartoes_pagamento (cliente_id);
alter table public.cartoes_pagamento enable row level security;
revoke all on public.cartoes_pagamento from anon, authenticated;

create or replace function public.registrar_cartao_pagamento(p_pedido uuid, p_seis text, p_quatro text)
returns void language plpgsql security definer set search_path = public as $$
declare v_cli uuid;
begin
  if coalesce(p_seis, '') !~ '^[0-9]{6,8}$' or coalesce(p_quatro, '') !~ '^[0-9]{4}$' then return; end if;
  select cliente_id into v_cli from pedidos where id = p_pedido;
  if v_cli is null then return; end if;
  insert into cartoes_pagamento (pedido_id, cliente_id, digest)
  values (p_pedido, v_cli, encode(sha256(convert_to(left(p_seis, 6) || ':' || p_quatro, 'UTF8')), 'hex'))
  on conflict (pedido_id) do update set digest = excluded.digest;
end $$;
revoke all on function public.registrar_cartao_pagamento(uuid, text, text) from public, anon, authenticated;
grant execute on function public.registrar_cartao_pagamento(uuid, text, text) to service_role;

-- ---------- Indicações: situação e análise ----------
alter table public.indicacoes
  add column if not exists status text not null default 'aguardando',
  add column if not exists motivo text,
  add column if not exists pedido_id uuid references public.pedidos(id) on delete set null,
  add column if not exists dispositivo_id text,
  add column if not exists cupom_codigo text,
  add column if not exists analisado_em timestamptz,
  add column if not exists analisado_por uuid references auth.users(id) on delete set null;

do $$ begin
  alter table public.indicacoes add constraint indicacoes_status_ck
    check (status in ('aguardando', 'recompensada', 'suspeita', 'recusada'));
exception when duplicate_object then null; end $$;

update public.indicacoes set status = 'recompensada' where recompensado_em is not null and status = 'aguardando';
create index if not exists indicacoes_status on public.indicacoes (status);

-- Aparelhos de uma pessoa
create or replace function public._aparelhos(p_uid uuid)
returns setof text language sql stable security definer set search_path = public as $$
  select dispositivo_id from dispositivos_usuario where usuario_id = p_uid
$$;
revoke all on function public._aparelhos(uuid) from public, anon, authenticated;

-- Algum aparelho do indicado já é de quem indicou, ou já rendeu outra indicação paga?
create or replace function public._aparelho_repetido(p_indicado uuid, p_indicador uuid)
returns text language sql stable security definer set search_path = public as $$
  select case
    when exists (select 1 from dispositivos_usuario d where d.usuario_id = p_indicador
                 and d.dispositivo_id in (select _aparelhos(p_indicado)))
      then 'Mesmo aparelho de quem indicou'
    when exists (select 1 from indicacoes i join dispositivos_usuario d on d.usuario_id = i.indicado_id
                 where i.status = 'recompensada' and i.indicado_id <> p_indicado
                   and d.dispositivo_id in (select _aparelhos(p_indicado)))
      then 'Este aparelho já rendeu uma indicação paga'
  end
$$;
revoke all on function public._aparelho_repetido(uuid, uuid) from public, anon, authenticated;

-- Analisa o primeiro pedido entregue do indicado e decide: recompensada, recusada ou suspeita
create or replace function public.recompensar_indicacao()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  r indicacoes; cfg config_app; v_cupom text; v_motivo text; v_suspeita text;
  v_digest text; v_ref perfis;
begin
  if not (new.status = 'entregue' and old.status is distinct from 'entregue') then return new; end if;
  select * into r from indicacoes where indicado_id = new.cliente_id and status = 'aguardando' for update;
  if not found then return new; end if;
  select * into cfg from config_app where id = 1;

  -- 1) Pago pelo app e valor mínimo
  if new.metodo_pagamento not in ('pix_online', 'cartao_online') or not coalesce(new.pago_online, false) then
    v_motivo := 'Primeiro pedido não foi pago pelo app (Pix ou cartão)';
  elsif coalesce(new.total_cliente, 0) < coalesce(cfg.indicacao_valor_minimo_pago, 25) then
    v_motivo := 'Primeiro pedido abaixo de R$ ' || replace(to_char(coalesce(cfg.indicacao_valor_minimo_pago, 25), 'FM999990.00'), '.', ',');
  end if;

  -- 2) Aparelho
  if v_motivo is null then
    v_motivo := _aparelho_repetido(r.indicado_id, r.indicador_id);
    if v_motivo is null and not exists (select 1 from dispositivos_usuario where usuario_id = r.indicado_id) then
      v_suspeita := 'Aparelho não identificado (versão antiga do app)';
    end if;
  end if;

  -- 3) Cartão
  if v_motivo is null and new.metodo_pagamento = 'cartao_online' then
    select digest into v_digest from cartoes_pagamento where pedido_id = new.id;
    if v_digest is null then
      v_suspeita := concat_ws('; ', v_suspeita, 'Cartão do pagamento não conferido');
    elsif exists (select 1 from cartoes_pagamento where cliente_id = r.indicador_id and digest = v_digest) then
      v_motivo := 'Mesmo cartão de quem indicou';
    end if;
  end if;

  -- 4) Endereço (não bloqueia; vai para análise)
  if v_motivo is null and new.cliente_lat is not null and new.cliente_lng is not null then
    select * into v_ref from perfis where id = r.indicador_id;
    if exists (
         select 1 from pedidos p
         where p.cliente_id = r.indicador_id and p.cliente_lat is not null
           and (6371000 * 2 * asin(sqrt(sin(radians(p.cliente_lat - new.cliente_lat) / 2) ^ 2
                + cos(radians(new.cliente_lat)) * cos(radians(p.cliente_lat)) * sin(radians(p.cliente_lng - new.cliente_lng) / 2) ^ 2))) < 60)
       or exists (
         select 1 from pedidos p
         where p.cliente_id = r.indicador_id and coalesce(p.tipo_entrega, 'entrega') <> 'retirada'
           and regexp_replace(lower(coalesce(p.endereco_entrega, '')), '[^a-z0-9]', '', 'g')
             = regexp_replace(lower(coalesce(new.endereco_entrega, '')), '[^a-z0-9]', '', 'g')
           and length(regexp_replace(lower(coalesce(new.endereco_entrega, '')), '[^a-z0-9]', '', 'g')) >= 8)
       or (v_ref.latitude is not null and v_ref.longitude is not null
           and (6371000 * 2 * asin(sqrt(sin(radians(v_ref.latitude - new.cliente_lat) / 2) ^ 2
                + cos(radians(new.cliente_lat)) * cos(radians(v_ref.latitude)) * sin(radians(v_ref.longitude - new.cliente_lng) / 2) ^ 2))) < 60)
    then
      v_suspeita := concat_ws('; ', v_suspeita, 'Mesmo endereço de entrega de quem indicou');
    end if;
  end if;

  if v_motivo is not null then
    update indicacoes set status = 'recusada', motivo = v_motivo, pedido_id = new.id, analisado_em = now()
    where indicado_id = r.indicado_id;
  elsif v_suspeita is not null then
    update indicacoes set status = 'suspeita', motivo = v_suspeita, pedido_id = new.id
    where indicado_id = r.indicado_id;
  else
    v_cupom := _cupom_pessoal(r.indicador_id, cfg.indicacao_valor, cfg.indicacao_pedido_minimo, cfg.indicacao_cupom_validade_dias);
    update indicacoes set status = 'recompensada', recompensado_em = now(), cupom_codigo = v_cupom, pedido_id = new.id, analisado_em = now()
    where indicado_id = r.indicado_id;
  end if;
  return new;
exception when others then
  -- Nunca impedir a entrega por causa da indicação
  raise warning 'recompensar_indicacao: %', sqlerrm;
  return new;
end $$;
revoke all on function public.recompensar_indicacao() from public, anon, authenticated;
drop trigger if exists zz_recompensar_indicacao on public.pedidos;
create trigger zz_recompensar_indicacao after update of status on public.pedidos
  for each row execute function public.recompensar_indicacao();

-- ---------- Usar código (agora recebe o aparelho) ----------
drop function if exists public.usar_codigo_indicacao(text);
create or replace function public.usar_codigo_indicacao(p_codigo text, p_dispositivo text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_ind uuid; cfg config_app; v_cupom text; v_disp text;
begin
  if v_uid is null then raise exception 'Sessão expirada. Entre de novo.'; end if;
  select * into cfg from config_app where id = 1;
  if not coalesce(cfg.indicacao_ativa, false) then raise exception 'A indicação está pausada no momento'; end if;
  select id into v_ind from perfis where codigo_indicacao = upper(trim(coalesce(p_codigo, '')));
  if v_ind is null then raise exception 'Código não encontrado. Confira com quem te indicou.'; end if;
  if v_ind = v_uid then raise exception 'Esse é o seu próprio código'; end if;
  if exists (select 1 from indicacoes where indicado_id = v_uid) then raise exception 'Você já usou um código de indicação'; end if;
  if exists (select 1 from pedidos where cliente_id = v_uid and status <> 'cancelado') then
    raise exception 'O código de indicação vale só antes do primeiro pedido';
  end if;
  if (select count(*) from indicacoes where indicador_id = v_ind) >= coalesce(cfg.indicacao_max_por_pessoa, 20) then
    raise exception 'Esse código já atingiu o limite de indicações';
  end if;

  v_disp := case when p_dispositivo ~ '^[A-Za-z0-9-]{16,64}$' then p_dispositivo end;
  if v_disp is not null then
    insert into dispositivos_usuario (usuario_id, dispositivo_id) values (v_uid, v_disp)
    on conflict (usuario_id, dispositivo_id) do update set visto_em = now();
    if exists (select 1 from dispositivos_usuario where usuario_id = v_ind and dispositivo_id = v_disp) then
      raise exception 'Este código não pode ser usado no mesmo aparelho de quem indicou';
    end if;
    if exists (select 1 from indicacoes i join dispositivos_usuario d on d.usuario_id = i.indicado_id
               where d.dispositivo_id = v_disp and i.indicado_id <> v_uid) then
      raise exception 'Este aparelho já usou um código de indicação';
    end if;
  end if;

  insert into indicacoes (indicado_id, indicador_id, dispositivo_id) values (v_uid, v_ind, v_disp);
  v_cupom := _cupom_pessoal(v_uid, cfg.indicacao_valor, cfg.indicacao_pedido_minimo, cfg.indicacao_cupom_validade_dias);
  return jsonb_build_object('cupom', v_cupom, 'valor', cfg.indicacao_valor, 'pedido_minimo', cfg.indicacao_pedido_minimo,
                            'validade_dias', cfg.indicacao_cupom_validade_dias);
end $$;
revoke all on function public.usar_codigo_indicacao(text, text) from public, anon;
grant execute on function public.usar_codigo_indicacao(text, text) to authenticated;

-- ---------- Meu código + resumo ----------
create or replace function public.minha_indicacao()
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_cod text; cfg config_app;
begin
  if v_uid is null then raise exception 'Sessão expirada. Entre de novo.'; end if;
  select * into cfg from config_app where id = 1;
  select codigo_indicacao into v_cod from perfis where id = v_uid;
  if v_cod is null then
    v_cod := _novo_codigo('');
    perform set_config('sambafood.gerar_codigo', '1', true);
    update perfis set codigo_indicacao = v_cod where id = v_uid;
    perform set_config('sambafood.gerar_codigo', '', true);
  end if;
  return jsonb_build_object(
    'codigo', v_cod,
    'ativa', coalesce(cfg.indicacao_ativa, false),
    'valor', cfg.indicacao_valor,
    'pedido_minimo', cfg.indicacao_pedido_minimo,
    'valor_minimo_pago', cfg.indicacao_valor_minimo_pago,
    'validade_dias', cfg.indicacao_cupom_validade_dias,
    'indicados', (select count(*) from indicacoes where indicador_id = v_uid),
    'recompensados', (select count(*) from indicacoes where indicador_id = v_uid and status = 'recompensada'),
    'em_analise', (select count(*) from indicacoes where indicador_id = v_uid and status = 'suspeita'),
    'fui_indicado', exists (select 1 from indicacoes where indicado_id = v_uid),
    'pode_usar_codigo', not exists (select 1 from indicacoes where indicado_id = v_uid)
                        and not exists (select 1 from pedidos where cliente_id = v_uid and status <> 'cancelado')
  );
end $$;
revoke all on function public.minha_indicacao() from public, anon;
grant execute on function public.minha_indicacao() to authenticated;

-- ---------- Admin: suspeitas, aprovar, recusar ----------
create or replace function public.admin_indicacoes_suspeitas()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not eh_admin() then raise exception 'Só o administrador'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'indicado_id', i.indicado_id,
      'indicado_nome', coalesce(nullif(trim(pa.nome), ''), 'Cliente'),
      'indicador_nome', coalesce(nullif(trim(pb.nome), ''), 'Cliente'),
      'motivo', i.motivo,
      'criado_em', i.criado_em,
      'pedido_numero', upper(left(p.id::text, 6)),
      'pedido_total', p.total_cliente,
      'pedido_metodo', p.metodo_pagamento,
      'pedido_endereco', p.endereco_entrega,
      'pedido_entregue_em', p.entregue_em
    ) order by i.criado_em)
    from indicacoes i
    left join perfis pa on pa.id = i.indicado_id
    left join perfis pb on pb.id = i.indicador_id
    left join pedidos p on p.id = i.pedido_id
    where i.status = 'suspeita'), '[]'::jsonb);
end $$;
revoke all on function public.admin_indicacoes_suspeitas() from public, anon;
grant execute on function public.admin_indicacoes_suspeitas() to authenticated;

create or replace function public.admin_decidir_indicacao(p_indicado uuid, p_aprovar boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r indicacoes; cfg config_app; v_cupom text; v_rep text;
begin
  if not eh_admin() then raise exception 'Só o administrador'; end if;
  select * into r from indicacoes where indicado_id = p_indicado for update;
  if not found then raise exception 'Indicação não encontrada'; end if;
  if r.status <> 'suspeita' then raise exception 'Esta indicação já foi analisada'; end if;
  if not p_aprovar then
    update indicacoes set status = 'recusada', motivo = coalesce(motivo, '') || ' (recusada pelo admin)',
      analisado_em = now(), analisado_por = auth.uid() where indicado_id = p_indicado;
    return jsonb_build_object('status', 'recusada');
  end if;
  -- Regras que nunca podem ser liberadas: aparelho repetido
  v_rep := _aparelho_repetido(r.indicado_id, r.indicador_id);
  if v_rep is not null then raise exception '%. Não dá para aprovar.', v_rep; end if;
  select * into cfg from config_app where id = 1;
  v_cupom := _cupom_pessoal(r.indicador_id, cfg.indicacao_valor, cfg.indicacao_pedido_minimo, cfg.indicacao_cupom_validade_dias);
  update indicacoes set status = 'recompensada', recompensado_em = now(), cupom_codigo = v_cupom,
    analisado_em = now(), analisado_por = auth.uid() where indicado_id = p_indicado;
  return jsonb_build_object('status', 'recompensada', 'cupom', v_cupom);
end $$;
revoke all on function public.admin_decidir_indicacao(uuid, boolean) from public, anon;
grant execute on function public.admin_decidir_indicacao(uuid, boolean) to authenticated;
