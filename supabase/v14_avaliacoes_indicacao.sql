-- v14: avaliações visíveis na página da loja + "Indique um vizinho"

-- 1) Avaliações da loja (só nota, comentário, primeiro nome e data; nada de telefone/endereço)
create or replace function public.avaliacoes_loja(p_loja uuid)
returns table (nota int, comentario text, nome text, data timestamptz)
language sql stable security definer set search_path = public as $$
  select pe.nota::int,
         nullif(trim(pe.comentario_nota), ''),
         coalesce(nullif(split_part(trim(pf.nome), ' ', 1), ''), 'Cliente'),
         coalesce(pe.entregue_em, pe.criado_em)
  from pedidos pe left join perfis pf on pf.id = pe.cliente_id
  where pe.loja_id = p_loja and pe.nota is not null
  order by (nullif(trim(pe.comentario_nota), '') is null), coalesce(pe.entregue_em, pe.criado_em) desc
  limit 30;
$$;
revoke all on function public.avaliacoes_loja(uuid) from public, anon;
grant execute on function public.avaliacoes_loja(uuid) to authenticated;

-- 2) Indique um vizinho
alter table public.config_app
  add column if not exists indicacao_ativa boolean not null default true,
  add column if not exists indicacao_valor numeric not null default 5.00,
  add column if not exists indicacao_pedido_minimo numeric not null default 20.00,
  add column if not exists indicacao_max_por_pessoa int not null default 20;

alter table public.perfis add column if not exists codigo_indicacao text unique;

-- Cupom pessoal: só o dono usa e só ele vê
alter table public.cupons add column if not exists cliente_id uuid references auth.users(id) on delete cascade;

drop policy if exists cupom_ler on public.cupons;
create policy cupom_ler on public.cupons for select to authenticated
  using (cliente_id is null or cliente_id = auth.uid() or eh_admin());

create table if not exists public.indicacoes (
  indicado_id uuid primary key references auth.users(id) on delete cascade,
  indicador_id uuid not null references auth.users(id) on delete cascade,
  criado_em timestamptz not null default now(),
  recompensado_em timestamptz
);
alter table public.indicacoes enable row level security;
revoke all on public.indicacoes from anon;
drop policy if exists indicacao_ler on public.indicacoes;
create policy indicacao_ler on public.indicacoes for select to authenticated
  using (indicador_id = auth.uid() or indicado_id = auth.uid() or eh_admin());
-- sem insert/update direto: só pelas funções abaixo

create or replace function public._novo_codigo(p_prefixo text)
returns text language plpgsql set search_path = public as $$
declare v text; letras text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
begin
  loop
    v := p_prefixo;
    for i in 1..6 loop v := v || substr(letras, 1 + floor(random() * length(letras))::int, 1); end loop;
    exit when not exists (select 1 from cupons where codigo = v) and not exists (select 1 from perfis where codigo_indicacao = v);
  end loop;
  return v;
end $$;
revoke all on function public._novo_codigo(text) from public, anon, authenticated;

create or replace function public._cupom_pessoal(p_cliente uuid, p_valor numeric, p_minimo numeric)
returns text language plpgsql security definer set search_path = public as $$
declare v_cod text := _novo_codigo('VIZ');
begin
  insert into cupons (codigo, valor_desconto, pedido_minimo, limite_verba, verba_utilizada, ativo, loja_id, cliente_id)
  values (v_cod, p_valor, p_minimo, p_valor, 0, true, null, p_cliente);
  return v_cod;
end $$;
revoke all on function public._cupom_pessoal(uuid, numeric, numeric) from public, anon, authenticated;

-- Meu código + resumo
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
    'indicados', (select count(*) from indicacoes where indicador_id = v_uid),
    'recompensados', (select count(*) from indicacoes where indicador_id = v_uid and recompensado_em is not null),
    'fui_indicado', exists (select 1 from indicacoes where indicado_id = v_uid),
    'pode_usar_codigo', not exists (select 1 from indicacoes where indicado_id = v_uid)
                        and not exists (select 1 from pedidos where cliente_id = v_uid and status <> 'cancelado')
  );
end $$;
revoke all on function public.minha_indicacao() from public, anon;
grant execute on function public.minha_indicacao() to authenticated;

-- Quem chegou indicado digita o código do vizinho e ganha um cupom
create or replace function public.usar_codigo_indicacao(p_codigo text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_ind uuid; cfg config_app; v_cupom text;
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
  insert into indicacoes (indicado_id, indicador_id) values (v_uid, v_ind);
  v_cupom := _cupom_pessoal(v_uid, cfg.indicacao_valor, cfg.indicacao_pedido_minimo);
  return jsonb_build_object('cupom', v_cupom, 'valor', cfg.indicacao_valor, 'pedido_minimo', cfg.indicacao_pedido_minimo);
end $$;
revoke all on function public.usar_codigo_indicacao(text) from public, anon;
grant execute on function public.usar_codigo_indicacao(text) to authenticated;

-- Primeiro pedido entregue do indicado: quem indicou ganha o cupom dele
create or replace function public.recompensar_indicacao()
returns trigger language plpgsql security definer set search_path = public as $$
declare r indicacoes; cfg config_app; v_cupom text;
begin
  if not (new.status = 'entregue' and old.status is distinct from 'entregue') then return new; end if;
  select * into r from indicacoes where indicado_id = new.cliente_id and recompensado_em is null for update;
  if not found then return new; end if;
  select * into cfg from config_app where id = 1;
  v_cupom := _cupom_pessoal(r.indicador_id, cfg.indicacao_valor, cfg.indicacao_pedido_minimo);
  update indicacoes set recompensado_em = now() where indicado_id = r.indicado_id;
  return new;
end $$;
revoke all on function public.recompensar_indicacao() from public, anon, authenticated;
drop trigger if exists zz_recompensar_indicacao on public.pedidos;
create trigger zz_recompensar_indicacao after update of status on public.pedidos
  for each row execute function public.recompensar_indicacao();

-- Cupom pessoal só vale para o dono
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
  if c.cliente_id is not null and c.cliente_id <> new.cliente_id then raise exception 'Este cupom é de outra pessoa'; end if;
  if c.loja_id is not null and c.loja_id <> new.loja_id then raise exception 'Este cupom é de outra loja'; end if;
  if new.subtotal_produtos < c.pedido_minimo then raise exception 'Pedido abaixo do mínimo do cupom'; end if;
  new.desconto_cupom := least(new.desconto_cupom, c.valor_desconto);
  if c.verba_utilizada + new.desconto_cupom > c.limite_verba then raise exception 'Cupom esgotado'; end if;
  new.cupom_pago_por := case when c.loja_id is null then 'app' else 'loja' end;
  return new;
end $function$;

-- Código de indicação não pode ser trocado pelo próprio usuário
create or replace function public.travar_campos_perfil()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if tg_op = 'INSERT' then
    if new.tipo not in ('cliente','lojista') and not eh_admin() and auth.uid() is not null then
      new.tipo := 'cliente';
    end if;
    if auth.uid() is not null and not eh_admin() then new.codigo_indicacao := null; end if;
  else
    if new.tipo is distinct from old.tipo and not eh_admin() and auth.uid() is not null then
      new.tipo := old.tipo;
    end if;
    if new.codigo_indicacao is distinct from old.codigo_indicacao and auth.uid() is not null and not eh_admin()
       and coalesce(current_setting('sambafood.gerar_codigo', true), '') <> '1' then
      new.codigo_indicacao := old.codigo_indicacao;
    end if;
  end if;
  return new;
end $function$;
