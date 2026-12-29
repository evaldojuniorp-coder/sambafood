-- v40 (29/12/2026): mensalidade do Parceiro paga por Pix próprio, com multa e juros após o vencimento.
-- Regras:
--   * A mensalidade é lançada no dia 1 (aplicar_troca_planos) e vence no dia 10 (v35: vence = mes + 9, _dia_comercial()).
--   * Ela NÃO entra mais no saldo da carteira (lojas.saldo_carteira): não é abatida das vendas online
--     (divida_para_abater), não entra no acerto e não é compensada de nada. É paga só pelo Pix da mensalidade
--     (Edge Function mensalidade-pix, na conta Mercado Pago do SambaFood).
--   * A partir do dia 11: multa de 2% (uma vez) + juros de 1% ao mês proporcional aos dias (1%/30 por dia),
--     contados a partir do dia 11, sobre o valor em aberto. Percentuais em config_app.
--   * Mensalidade vencida (com multa e juros) continua contando para a trava (divida_para_trava), como na v35.
--   * Mensalidades antigas que ainda estavam em aberto dentro do saldo: saem do saldo (o valor volta ao saldo)
--     e continuam em aberto, para pagar pelo Pix. Para elas, multa e juros só contam a partir de amanhã
--     (sem cobrança retroativa): coluna encargos_desde.
-- Pode colar inteiro no SQL Editor do Supabase; pode rodar mais de uma vez.

begin;

-- 1) Colunas e tabelas
alter table public.config_app add column if not exists mensalidade_multa_perc numeric not null default 2;
alter table public.config_app add column if not exists mensalidade_juros_mes_perc numeric not null default 1;

alter table public.mensalidades_lancadas add column if not exists fora_carteira boolean not null default false; -- true = não está no saldo_carteira
alter table public.mensalidades_lancadas add column if not exists encargos_desde date;   -- 1º dia que conta multa/juros (nulo = mes + 10, o dia 11)
alter table public.mensalidades_lancadas add column if not exists multa_paga numeric not null default 0;
alter table public.mensalidades_lancadas add column if not exists juros_pago numeric not null default 0;
alter table public.mensalidades_lancadas add column if not exists pago_em timestamptz;

-- Pix da mensalidade em aberto (um por loja). Só a Edge Function (chave de serviço) lê e grava.
create table if not exists public.mensalidade_pix (
  loja_id uuid primary key references public.lojas(id) on delete cascade,
  copia_cola text,
  qr_base64 text,
  valor numeric not null,
  dia_base date not null,          -- dia (comercial) usado para calcular multa e juros deste Pix
  expira_em timestamptz not null,
  mp_pagamento_id text,
  criado_em timestamptz not null default now()
);
alter table public.mensalidade_pix enable row level security;
revoke all on public.mensalidade_pix from anon, authenticated;

-- Pagamentos de mensalidade por Pix (um por pagamento do Mercado Pago)
create table if not exists public.mensalidade_pagamentos (
  id uuid primary key default gen_random_uuid(),
  loja_id uuid not null references public.lojas(id) on delete cascade,
  mp_pagamento_id text not null unique,
  valor numeric not null,       -- total pago
  principal numeric not null,   -- quanto foi para as mensalidades
  multa numeric not null,
  juros numeric not null,
  sobra numeric not null default 0, -- pago a mais: vira crédito no saldo
  meses date[] not null default '{}',
  dia_base date,
  criado_em timestamptz not null default now()
);
create index if not exists mensalidade_pagamentos_loja on public.mensalidade_pagamentos (loja_id, criado_em desc);
alter table public.mensalidade_pagamentos enable row level security;
revoke all on public.mensalidade_pagamentos from anon;
drop policy if exists mensalidade_pagamentos_ler on public.mensalidade_pagamentos;
create policy mensalidade_pagamentos_ler on public.mensalidade_pagamentos for select to authenticated
  using (eh_admin() or exists (select 1 from public.lojas l where l.id = loja_id and l.dono_id = auth.uid()));
grant select on public.mensalidade_pagamentos to authenticated;

-- 2) Quitação pelo saldo (base: v35): agora só para mensalidades antigas que ainda estão dentro do saldo
create or replace function public._mensalidade_quitar()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_resto numeric; r record; v_usa numeric;
begin
  if coalesce(new.saldo_carteira, 0) <= coalesce(old.saldo_carteira, 0) or coalesce(old.saldo_carteira, 0) >= 0 then
    return new;
  end if;
  v_resto := least(coalesce(new.saldo_carteira, 0), 0) - coalesce(old.saldo_carteira, 0);
  for r in select loja_id, mes, valor, valor_pago from mensalidades_lancadas
            where loja_id = new.id and valor_pago < valor and not fora_carteira order by mes loop
    exit when v_resto <= 0;
    v_usa := least(v_resto, r.valor - r.valor_pago);
    update mensalidades_lancadas set valor_pago = valor_pago + v_usa where loja_id = r.loja_id and mes = r.mes;
    v_resto := v_resto - v_usa;
  end loop;
  return new;
end $$;

-- 3) Mensalidades em aberto com multa e juros num dia (comercial). Interna (sem checagem de dono).
create or replace function public._mensalidade_itens(p_loja uuid, p_dia date default null)
returns table(mes date, vence date, aberto numeric, dias_atraso int, multa numeric, juros numeric, total numeric)
language sql stable security definer set search_path = public as $$
  select x.mes, x.vence, x.aberto, x.dias,
         x.multa, x.juros, x.aberto + x.multa + x.juros
    from (
      select m.mes, m.mes + 9 as vence, round(m.valor - m.valor_pago, 2) as aberto, d.dias,
             case when d.dias > 0 then round((m.valor - m.valor_pago) * c.mp / 100, 2) else 0 end as multa,
             round((m.valor - m.valor_pago) * c.jp / 100 / 30 * d.dias, 2) as juros
        from mensalidades_lancadas m
        cross join lateral (select greatest(coalesce(p_dia, _dia_comercial()) - coalesce(m.encargos_desde, m.mes + 10) + 1, 0)::int as dias) d
        cross join (select coalesce(mensalidade_multa_perc, 2) as mp, coalesce(mensalidade_juros_mes_perc, 1) as jp
                      from config_app where id = 1) c
       where m.loja_id = p_loja and m.fora_carteira and m.valor_pago < m.valor - 0.004
    ) x
   order by x.mes;
$$;
revoke all on function public._mensalidade_itens(uuid, date) from public, anon, authenticated;
grant execute on function public._mensalidade_itens(uuid, date) to service_role;

-- Total da mensalidade vencida (aberto + multa + juros) hoje: é o que conta para a trava
create or replace function public._mensalidade_vencida_total(p_loja uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(sum(total), 0) from _mensalidade_itens(p_loja, _dia_comercial()) where _dia_comercial() > vence;
$$;
revoke all on function public._mensalidade_vencida_total(uuid) from public, anon, authenticated;

-- Resumo para o app e para a Edge Function
create or replace function public._mensalidade_resumo(p_loja uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'dia', _dia_comercial(),
    'aberto', coalesce(sum(i.aberto), 0),
    'multa', coalesce(sum(i.multa), 0),
    'juros', coalesce(sum(i.juros), 0),
    'total', coalesce(sum(i.total), 0),
    'vence', min(i.vence),
    'dias_atraso', coalesce(max(i.dias_atraso), 0),
    'multa_perc', (select coalesce(mensalidade_multa_perc, 2) from config_app where id = 1),
    'juros_mes_perc', (select coalesce(mensalidade_juros_mes_perc, 1) from config_app where id = 1),
    'itens', coalesce(jsonb_agg(to_jsonb(i) order by i.mes), '[]'::jsonb),
    'pix', (select jsonb_build_object('copia_cola', p.copia_cola, 'qr_base64', p.qr_base64, 'valor', p.valor, 'expira_em', p.expira_em)
              from mensalidade_pix p where p.loja_id = p_loja and p.expira_em > now()
               and abs(p.valor - coalesce((select sum(total) from _mensalidade_itens(p_loja, _dia_comercial())), 0)) < 0.01)
  ) from _mensalidade_itens(p_loja, _dia_comercial()) i;
$$;
revoke all on function public._mensalidade_resumo(uuid) from public, anon, authenticated;
grant execute on function public._mensalidade_resumo(uuid) to service_role;

create or replace function public.minha_mensalidade(p_loja uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from lojas where id = p_loja and (dono_id = auth.uid() or eh_admin())) then
    raise exception 'Loja não encontrada';
  end if;
  return _mensalidade_resumo(p_loja);
end $$;
revoke all on function public.minha_mensalidade(uuid) from public, anon;
grant execute on function public.minha_mensalidade(uuid) to authenticated;

-- 4) Mensalidade em aberto (base: v35), agora só a que está fora do saldo
create or replace function public.mensalidade_aberta(p_loja uuid, out aberta numeric, out no_prazo numeric, out vence date)
language sql stable security definer set search_path = public as $$
  select coalesce(sum(m.valor - m.valor_pago), 0),
         coalesce(sum(m.valor - m.valor_pago) filter (where _dia_comercial() <= m.mes + 9), 0),
         min(m.mes + 9)
    from mensalidades_lancadas m where m.loja_id = p_loja and m.fora_carteira and m.valor_pago < m.valor - 0.004;
$$;
revoke all on function public.mensalidade_aberta(uuid) from public, anon;

-- Dívida que conta para a trava (base: v35): comissão pendente (saldo) + mensalidade vencida com multa e juros
create or replace function public.divida_para_trava(p_loja uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select greatest(divida_para_abater(p_loja), 0) + _mensalidade_vencida_total(p_loja);
$$;
revoke all on function public.divida_para_trava(uuid) from public, anon;

-- Fechamento do dia (base: v35): só muda o texto do aviso
create or replace function public.acerto_fechamento_dia()
returns void language plpgsql security definer set search_path = public as $$
declare v_teto numeric; r record;
begin
  select coalesce(teto_acerto, 100) into v_teto from config_app where id = 1;
  for r in select id, dono_id from lojas where acerto_marcado_em is null and divida_para_trava(id) > v_teto loop
    update lojas set acerto_marcado_em = now() where id = r.id;
    perform _avisar_usuario(r.dono_id, 'loja', 'Acerto com o SambaFood',
      'O valor pendente (comissão e/ou mensalidade vencida) passou de R$ ' || to_char(v_teto, 'FM999990') || '. Pague no app (Pix de acerto e/ou Pix da mensalidade) para abrir a loja no próximo turno.',
      '/sambafood/app/lojista');
  end loop;
end $$;

-- Soltar a trava (base: v29b): saldo quitado E nenhuma mensalidade vencida em aberto
create or replace function public._acerto_soltar() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (new.acerto_marcado_em is not null or new.bloqueada_acerto) and coalesce(new.saldo_carteira, 0) > -0.01
     and public._mensalidade_vencida_total(new.id) < 0.01 then
    new.acerto_marcado_em := null;
    new.bloqueada_acerto := false;
    new.acerto_pix_copia_cola := null; new.acerto_pix_qr := null; new.acerto_pix_valor := null;
    new.acerto_pix_expira := null; new.acerto_pix_mp_id := null;
  end if;
  return new;
end $$;

-- Situação do acerto (base: v35): mesmas colunas; a mensalidade não está mais dentro da "divida" (saldo)
create or replace function public.minha_situacao_acerto(p_loja uuid)
returns table(divida numeric, teto numeric, aviso numeric, marcado boolean, bloqueada boolean,
              pix_copia_cola text, pix_qr text, pix_valor numeric, pix_expira timestamptz,
              mensalidade_aberta numeric, mensalidade_no_prazo numeric, mensalidade_vence date, divida_trava numeric)
language sql stable security definer set search_path = public as $$
  select greatest(-coalesce(l.saldo_carteira, 0), 0), c.teto_acerto, c.aviso_acerto, l.acerto_marcado_em is not null, l.bloqueada_acerto,
         case when l.acerto_pix_expira > now() then l.acerto_pix_copia_cola end,
         case when l.acerto_pix_expira > now() then l.acerto_pix_qr end,
         case when l.acerto_pix_expira > now() then l.acerto_pix_valor end,
         case when l.acerto_pix_expira > now() then l.acerto_pix_expira end,
         ma.aberta, ma.no_prazo, ma.vence,
         divida_para_trava(l.id)
    from lojas l cross join config_app c cross join lateral mensalidade_aberta(l.id) ma
   where l.id = p_loja and c.id = 1 and (l.dono_id = auth.uid() or eh_admin());
$$;
revoke all on function public.minha_situacao_acerto(uuid) from public, anon;
grant execute on function public.minha_situacao_acerto(uuid) to authenticated;

-- 5) Lançamento do mês (base: v19): a mensalidade NÃO mexe mais no saldo_carteira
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
  for r in select l.id, l.dono_id, l.plano_id, p.preco from lojas l join planos p on p.id = l.plano_id
            where coalesce(l.ativa, true) and p.preco > 0 and (p_loja is null or l.id = p_loja)
              and not exists (select 1 from mensalidades_lancadas m where m.loja_id = l.id and m.mes = v_mes) loop
    insert into mensalidades_lancadas (loja_id, mes, plano_id, valor, fora_carteira) values (r.id, v_mes, r.plano_id, r.preco, true)
      on conflict do nothing;
    if found and r.dono_id is not null then
      perform _avisar_usuario(r.dono_id, 'loja', 'Mensalidade do plano',
        'Sua mensalidade de R$ ' || replace(to_char(r.preco, 'FM999990.00'), '.', ',') || ' vence no dia 10. Gere o Pix da mensalidade no app (aba Loja).',
        '/sambafood/app/lojista');
    end if;
  end loop;
  perform set_config('sambafood.troca_plano', '', true);
  return v_n;
end $$;
revoke all on function public.aplicar_troca_planos(uuid) from public, anon;
grant execute on function public.aplicar_troca_planos(uuid) to authenticated;

-- 6) Pix da mensalidade aprovado (chamado pela Edge Function mensalidade-pix com a chave de serviço).
--    Quita da mais antiga para a mais nova: primeiro juros, depois multa, depois a mensalidade.
--    p_dia = dia usado no cálculo do Pix (vem da external_reference). Idempotente pelo id do Mercado Pago.
create or replace function public.registrar_mensalidade_pix(p_loja uuid, p_valor numeric, p_mp_id text, p_dia date default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_resto numeric := round(coalesce(p_valor, 0), 2);
  v_dia date := coalesce(p_dia, _dia_comercial());
  r record; v_j numeric; v_m numeric; v_p numeric;
  v_tj numeric := 0; v_tm numeric := 0; v_tp numeric := 0; v_meses date[] := '{}';
begin
  perform 1 from lojas where id = p_loja for update;
  if not found then return; end if;
  if exists (select 1 from mensalidade_pagamentos where mp_pagamento_id = p_mp_id) then return; end if;

  for r in select * from _mensalidade_itens(p_loja, v_dia) loop
    exit when v_resto <= 0;
    v_j := least(v_resto, r.juros);  v_resto := v_resto - v_j;
    v_m := least(v_resto, r.multa);  v_resto := v_resto - v_m;
    v_p := least(v_resto, r.aberto); v_resto := v_resto - v_p;
    update mensalidades_lancadas
       set valor_pago = valor_pago + v_p, multa_paga = multa_paga + v_m, juros_pago = juros_pago + v_j,
           pago_em = case when valor_pago + v_p >= valor - 0.004 then now() else pago_em end
     where loja_id = p_loja and mes = r.mes;
    v_tj := v_tj + v_j; v_tm := v_tm + v_m; v_tp := v_tp + v_p; v_meses := v_meses || r.mes;
  end loop;

  insert into mensalidade_pagamentos (loja_id, mp_pagamento_id, valor, principal, multa, juros, sobra, meses, dia_base)
  values (p_loja, p_mp_id, round(coalesce(p_valor, 0), 2), v_tp, v_tm, v_tj, greatest(v_resto, 0), v_meses, v_dia);

  -- Pago a mais (ex.: Pix antigo pago depois do novo): vira crédito da loja
  if v_resto > 0.004 then
    perform set_config('sambafood.mov_desc', 'Pix da mensalidade pago a mais: virou crédito', true);
    update lojas set saldo_carteira = coalesce(saldo_carteira, 0) + v_resto where id = p_loja;
    perform set_config('sambafood.mov_desc', '', true);
  end if;

  delete from mensalidade_pix where loja_id = p_loja;

  -- Solta a trava se ela era só pela mensalidade (comissão quitada e nada vencido em aberto)
  update lojas set acerto_marcado_em = null, bloqueada_acerto = false,
                   acerto_pix_copia_cola = null, acerto_pix_qr = null, acerto_pix_valor = null,
                   acerto_pix_expira = null, acerto_pix_mp_id = null
   where id = p_loja and (acerto_marcado_em is not null or bloqueada_acerto)
     and coalesce(saldo_carteira, 0) > -0.01 and _mensalidade_vencida_total(p_loja) < 0.01;
end $$;
revoke all on function public.registrar_mensalidade_pix(uuid, numeric, text, date) from public, anon, authenticated;
grant execute on function public.registrar_mensalidade_pix(uuid, numeric, text, date) to service_role;

-- 7) Migração das mensalidades antigas em aberto que estão dentro do saldo:
--    o valor em aberto volta para o saldo e a mensalidade continua em aberto (fora do saldo), para pagar por Pix.
--    Multa e juros delas só a partir de amanhã. Roda só uma vez por mensalidade (fora_carteira = false -> true).
do $$
declare r record; v_amanha date := public._dia_comercial() + 1;
begin
  for r in select m.loja_id, sum(m.valor - m.valor_pago) as aberto
             from public.mensalidades_lancadas m
            where not m.fora_carteira and m.valor_pago < m.valor
            group by m.loja_id loop
    update public.mensalidades_lancadas
       set fora_carteira = true, encargos_desde = greatest(mes + 10, v_amanha)
     where loja_id = r.loja_id and not fora_carteira and valor_pago < valor;
    if r.aberto > 0 then
      perform set_config('sambafood.mov_desc', 'Mensalidade saiu do saldo: agora é paga pelo Pix da mensalidade', true);
      update public.lojas set saldo_carteira = coalesce(saldo_carteira, 0) + r.aberto where id = r.loja_id;
      perform set_config('sambafood.mov_desc', '', true);
    end if;
  end loop;
end $$;

-- Mensalidades novas nascem fora do saldo
alter table public.mensalidades_lancadas alter column fora_carteira set default true;

commit;
