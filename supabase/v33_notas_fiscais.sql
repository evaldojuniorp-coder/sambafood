-- v33 (27/12/2026): aba "Notas" do admin (notas fiscais de serviço para as lojas).
-- Conta por loja e por mês (horário de Brasília), só com as regras que já existem:
-- - Comissão: soma de pedidos.comissao_app dos pedidos ENTREGUES criados no mês
--   (comissão só sobre produtos, calculada no criar_pedido pelo plano da loja; mesmo recorte
--   de mês da aba Extrato do lojista e do Geral do admin, por criado_em).
-- - Mensalidade do plano: mensalidades_lancadas do mês (lançada no dia 1 pela aplicar_troca_planos,
--   ex.: Parceiro R$ 79). O sistema não separa qual acerto pagou qual mensalidade, então vale a do mês.
-- - Estornos descontados: ocorrências resolvidas no mês com estorno (total ou parcial) em pedido
--   entregue; desconta a comissão do valor devolvido, com a mesma conta do _aplicar_resolucao (v24):
--   round(comissao_app * least(valor devolvido, subtotal_produtos) / subtotal_produtos, 2).
-- - Total da nota = comissão + mensalidade - estornos (nunca negativo).
-- CPF ou CNPJ: não existia campo no banco. Fica em lojas_fiscal (só admin lê e grava),
-- separado de lojas porque a tabela lojas é legível por qualquer usuário logado.
-- Admin = eh_admin() (perfis.tipo = 'admin'), a mesma regra das outras migrações.

begin;

create table if not exists public.lojas_fiscal (
  loja_id uuid primary key references public.lojas(id) on delete cascade,
  cpf_cnpj text,
  atualizado_em timestamptz not null default now()
);
alter table public.lojas_fiscal enable row level security;
revoke all on public.lojas_fiscal from anon, authenticated;
drop policy if exists lojas_fiscal_admin on public.lojas_fiscal;
create policy lojas_fiscal_admin on public.lojas_fiscal for all to authenticated
  using (eh_admin()) with check (eh_admin());
grant select, insert, update, delete on public.lojas_fiscal to authenticated;

create table if not exists public.notas_fiscais (
  id uuid primary key default gen_random_uuid(),
  loja_id uuid not null references public.lojas(id) on delete cascade,
  mes date not null,                 -- dia 1 do mês da nota
  numero text not null,
  data_emissao date not null,
  valor numeric not null,            -- total da nota quando foi marcada como emitida
  criado_por uuid default auth.uid(),
  criado_em timestamptz not null default now(),
  unique (loja_id, mes)
);
alter table public.notas_fiscais enable row level security;
revoke all on public.notas_fiscais from anon, authenticated;
drop policy if exists notas_fiscais_admin on public.notas_fiscais;
create policy notas_fiscais_admin on public.notas_fiscais for all to authenticated
  using (eh_admin()) with check (eh_admin());
grant select, insert, update, delete on public.notas_fiscais to authenticated;

-- Valores do mês por loja (todas as lojas; as sem valor vêm com total 0)
create or replace function public.admin_notas_mes(p_mes date)
returns table (loja_id uuid, loja_nome text, cpf_cnpj text, plano_id text, pedidos int,
  comissao numeric, mensalidade numeric, estornos numeric, total numeric,
  nota_numero text, nota_data date, nota_valor numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_mes date := date_trunc('month', p_mes)::date;
  v_ini timestamptz := (v_mes::timestamp at time zone 'America/Sao_Paulo');
  v_fim timestamptz := ((v_mes + interval '1 month')::timestamp at time zone 'America/Sao_Paulo');
begin
  if not eh_admin() then raise exception 'Só admin'; end if;
  return query
  with com as (
    select p.loja_id, count(*)::int n, sum(coalesce(p.comissao_app, 0)) v
      from pedidos p
     where p.status = 'entregue' and p.criado_em >= v_ini and p.criado_em < v_fim
     group by p.loja_id
  ), men as (
    select m.loja_id, sum(m.valor) v from mensalidades_lancadas m where m.mes = v_mes group by m.loja_id
  ), est as (
    select p.loja_id,
           sum(round(coalesce(p.comissao_app, 0) * least(coalesce(r.resolucao_valor, 0), p.subtotal_produtos) / p.subtotal_produtos, 2)) v
      from reclamacoes r join pedidos p on p.id = r.pedido_id
     where r.status = 'resolvida' and r.resolucao_tipo in ('estorno_total', 'estorno_parcial')
       and coalesce(r.resolucao_valor, 0) > 0 and p.status = 'entregue' and coalesce(p.subtotal_produtos, 0) > 0
       and r.resolvido_em >= v_ini and r.resolvido_em < v_fim
     group by p.loja_id
  )
  select l.id, l.nome, f.cpf_cnpj, l.plano_id, coalesce(com.n, 0),
         round(coalesce(com.v, 0), 2), round(coalesce(men.v, 0), 2), round(coalesce(est.v, 0), 2),
         greatest(round(coalesce(com.v, 0) + coalesce(men.v, 0) - coalesce(est.v, 0), 2), 0),
         n.numero, n.data_emissao, n.valor
    from lojas l
    left join com on com.loja_id = l.id
    left join men on men.loja_id = l.id
    left join est on est.loja_id = l.id
    left join lojas_fiscal f on f.loja_id = l.id
    left join notas_fiscais n on n.loja_id = l.id and n.mes = v_mes
   order by 9 desc, l.nome;
end $$;
revoke all on function public.admin_notas_mes(date) from public, anon;
grant execute on function public.admin_notas_mes(date) to authenticated;

-- Marcar nota emitida (grava número, data e o valor do momento). Pode corrigir depois.
create or replace function public.admin_marcar_nota(p_loja uuid, p_mes date, p_numero text, p_data date)
returns notas_fiscais language plpgsql security definer set search_path = public as $$
declare v_mes date := date_trunc('month', p_mes)::date; v_total numeric; n notas_fiscais;
begin
  if not eh_admin() then raise exception 'Só admin'; end if;
  if coalesce(trim(p_numero), '') = '' then raise exception 'Informe o número da nota'; end if;
  if p_data is null then raise exception 'Informe a data de emissão'; end if;
  select x.total into v_total from admin_notas_mes(v_mes) x where x.loja_id = p_loja;
  if v_total is null then raise exception 'Loja não encontrada'; end if;
  insert into notas_fiscais (loja_id, mes, numero, data_emissao, valor)
  values (p_loja, v_mes, left(trim(p_numero), 60), p_data, v_total)
  on conflict (loja_id, mes) do update set numero = excluded.numero, data_emissao = excluded.data_emissao,
    valor = excluded.valor, criado_por = auth.uid(), criado_em = now()
  returning * into n;
  return n;
end $$;
revoke all on function public.admin_marcar_nota(uuid, date, text, date) from public, anon;
grant execute on function public.admin_marcar_nota(uuid, date, text, date) to authenticated;

-- CPF ou CNPJ da loja (só números, 11 ou 14 dígitos; vazio apaga)
create or replace function public.admin_salvar_documento(p_loja uuid, p_doc text)
returns text language plpgsql security definer set search_path = public as $$
declare v text := regexp_replace(coalesce(p_doc, ''), '\D', '', 'g');
begin
  if not eh_admin() then raise exception 'Só admin'; end if;
  if v <> '' and length(v) not in (11, 14) then raise exception 'CPF tem 11 dígitos e CNPJ tem 14'; end if;
  insert into lojas_fiscal (loja_id, cpf_cnpj, atualizado_em) values (p_loja, nullif(v, ''), now())
  on conflict (loja_id) do update set cpf_cnpj = excluded.cpf_cnpj, atualizado_em = now();
  return nullif(v, '');
end $$;
revoke all on function public.admin_salvar_documento(uuid, text) from public, anon;
grant execute on function public.admin_salvar_documento(uuid, text) to authenticated;

commit;
