-- v36 (28/12/2026): Dados fiscais do lojista.
-- - O lojista preenche CPF ou CNPJ em Loja > Dados fiscais (pela edge function dados-fiscais,
--   que confere na Receita (CNPJ) ou no Mercado Pago (CPF) e grava com service_role).
-- - Dígitos verificadores conferidos aqui no banco também (check em lojas_fiscal), recusando
--   sequências repetidas (111.111.111-11 etc).
-- - Depois de salvo o lojista só vê; só o admin corrige (aba Notas).
-- - Sem dados fiscais a loja não abre para pedidos: lojas novas na hora, lojas antigas reais a partir
--   de 2027-01-01 00:00 (Brasília). Lojas de teste (lojas.teste) ficam isentas.
-- - CPF/CNPJ continua invisível para clientes: lojas_fiscal só o dono da loja (leitura) e o admin.

begin;

-- Validação de CPF e CNPJ (dígitos verificadores; recusa todos os dígitos iguais)
create or replace function public.cpf_valido(p text) returns boolean
language plpgsql immutable set search_path = public as $$
declare v text := regexp_replace(coalesce(p, ''), '\D', '', 'g'); s int; d1 int; d2 int; i int;
begin
  if length(v) <> 11 or v ~ '^(\d)\1{10}$' then return false; end if;
  s := 0; for i in 1..9 loop s := s + substr(v, i, 1)::int * (11 - i); end loop;
  d1 := (s * 10) % 11; if d1 = 10 then d1 := 0; end if;
  s := 0; for i in 1..10 loop s := s + substr(v, i, 1)::int * (12 - i); end loop;
  d2 := (s * 10) % 11; if d2 = 10 then d2 := 0; end if;
  return d1 = substr(v, 10, 1)::int and d2 = substr(v, 11, 1)::int;
end $$;

create or replace function public.cnpj_valido(p text) returns boolean
language plpgsql immutable set search_path = public as $$
declare v text := regexp_replace(coalesce(p, ''), '\D', '', 'g');
  w1 int[] := array[5,4,3,2,9,8,7,6,5,4,3,2]; w2 int[] := array[6,5,4,3,2,9,8,7,6,5,4,3,2];
  s int; d1 int; d2 int; i int;
begin
  if length(v) <> 14 or v ~ '^(\d)\1{13}$' then return false; end if;
  s := 0; for i in 1..12 loop s := s + substr(v, i, 1)::int * w1[i]; end loop;
  d1 := case when s % 11 < 2 then 0 else 11 - s % 11 end;
  s := 0; for i in 1..13 loop s := s + substr(v, i, 1)::int * w2[i]; end loop;
  d2 := case when s % 11 < 2 then 0 else 11 - s % 11 end;
  return d1 = substr(v, 13, 1)::int and d2 = substr(v, 14, 1)::int;
end $$;

create or replace function public.doc_fiscal_valido(p text) returns boolean
language sql immutable set search_path = public as $$
  select case length(regexp_replace(coalesce(p, ''), '\D', '', 'g'))
    when 11 then cpf_valido(p) when 14 then cnpj_valido(p) else false end
$$;

-- Novos campos
alter table public.lojas add column if not exists teste boolean not null default false;
update public.lojas set teste = true
 where nome in ('Brasa Burger', 'Forno da Nonna', 'Sabor de Casa', 'Doce Encanto');

alter table public.lojas_fiscal add column if not exists tipo text;            -- 'cpf' | 'cnpj'
alter table public.lojas_fiscal add column if not exists nome text;            -- nome completo (CPF) ou razão social (CNPJ)
alter table public.lojas_fiscal add column if not exists situacao text;        -- situação na Receita (CNPJ)
alter table public.lojas_fiscal add column if not exists verificado boolean not null default false;
alter table public.lojas_fiscal add column if not exists verificado_por text;  -- 'receita' | 'mercado_pago' | null
alter table public.lojas_fiscal add column if not exists salvo_por text;       -- 'lojista' | 'admin'
update public.lojas_fiscal set tipo = case length(cpf_cnpj) when 11 then 'cpf' when 14 then 'cnpj' end where tipo is null and cpf_cnpj is not null;
alter table public.lojas_fiscal drop constraint if exists lojas_fiscal_doc_valido;
alter table public.lojas_fiscal add constraint lojas_fiscal_doc_valido
  check (cpf_cnpj is null or (cpf_cnpj ~ '^\d+$' and doc_fiscal_valido(cpf_cnpj)
         and tipo = case length(cpf_cnpj) when 11 then 'cpf' else 'cnpj' end));

-- Dono da loja lê os próprios dados fiscais (gravar só pela edge function / admin)
drop policy if exists lojas_fiscal_dono_le on public.lojas_fiscal;
create policy lojas_fiscal_dono_le on public.lojas_fiscal for select to authenticated
  using (exists (select 1 from lojas l where l.id = loja_id and l.dono_id = auth.uid()));

-- Regra do bloqueio
-- Lojas criadas a partir desta migração: bloqueio na hora. Antigas: a partir de 2027-01-01 00:00 Brasília.
create or replace function public.fiscal_corte_lojas_novas() returns timestamptz
language sql immutable as $$ select '2026-12-28 18:30:00+00'::timestamptz $$;
create or replace function public.fiscal_prazo_antigas() returns timestamptz
language sql immutable as $$ select '2027-01-01 00:00:00-03'::timestamptz $$;

create or replace function public.loja_sem_fiscal_bloqueia(p_loja uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select not l.teste
       and not exists (select 1 from lojas_fiscal f where f.loja_id = l.id and f.cpf_cnpj is not null)
       and (l.criado_em >= fiscal_corte_lojas_novas() or now() >= fiscal_prazo_antigas())
      from lojas l where l.id = p_loja), false)
$$;
revoke all on function public.loja_sem_fiscal_bloqueia(uuid) from public, anon;
grant execute on function public.loja_sem_fiscal_bloqueia(uuid) to authenticated, service_role;

-- Para pedir, a loja precisa estar aberta: sem dados fiscais (quando já vale o bloqueio) fica fechada
create or replace function public.loja_aberta_agora(p_loja uuid)
 returns boolean language plpgsql stable security definer set search_path to 'public' as $function$
begin
  if exists (select 1 from lojas where id = p_loja and bloqueada_acerto) then return false; end if;
  if loja_sem_fiscal_bloqueia(p_loja) then return false; end if;
  return _loja_aberta_horario(p_loja);
end $function$;

-- Trigger: não deixa abrir (aberta = true) loja sem dados fiscais; só admin muda "teste"
create or replace function public._fiscal_trava_loja() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_criado timestamptz;
begin
  if auth.uid() is not null and not eh_admin() then
    if tg_op = 'INSERT' then new.teste := false; else new.teste := old.teste; end if;
  end if;
  if new.aberta and not new.teste then
    v_criado := coalesce(new.criado_em, now());
    if (v_criado >= fiscal_corte_lojas_novas() or now() >= fiscal_prazo_antigas())
       and (tg_op = 'INSERT' or not exists (select 1 from lojas_fiscal f where f.loja_id = new.id and f.cpf_cnpj is not null)) then
      new.aberta := false;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_fiscal_trava_loja on public.lojas;
create trigger trg_fiscal_trava_loja before insert or update on public.lojas
  for each row execute function public._fiscal_trava_loja();

-- No dia 1/1 fecha as lojas antigas reais que ainda estiverem sem dados fiscais
select cron.unschedule(jobid) from cron.job where jobname = 'fiscal-fechar-sem-dados';
select cron.schedule('fiscal-fechar-sem-dados', '1 3 1 1 *',
  $$update public.lojas l set aberta = false where l.aberta and public.loja_sem_fiscal_bloqueia(l.id)$$);

-- Situação para a tela do lojista (dono ou admin)
create or replace function public.loja_fiscal_situacao(p_loja uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l lojas; f lojas_fiscal;
begin
  select * into l from lojas where id = p_loja;
  if not found or (l.dono_id is distinct from auth.uid() and not eh_admin()) then raise exception 'Loja não encontrada'; end if;
  select * into f from lojas_fiscal where loja_id = p_loja and cpf_cnpj is not null;
  return jsonb_build_object(
    'teste', l.teste,
    'preenchido', f.loja_id is not null,
    'tipo', f.tipo, 'documento', f.cpf_cnpj, 'nome', f.nome, 'situacao', f.situacao,
    'verificado', coalesce(f.verificado, false), 'verificado_por', f.verificado_por,
    'bloqueada', loja_sem_fiscal_bloqueia(p_loja),
    'loja_nova', l.criado_em >= fiscal_corte_lojas_novas(),
    'prazo', fiscal_prazo_antigas());
end $$;
revoke all on function public.loja_fiscal_situacao(uuid) from public, anon;
grant execute on function public.loja_fiscal_situacao(uuid) to authenticated;

-- Gravação (chamada só pela edge function dados-fiscais com service_role).
-- p_admin = false: o lojista só grava se ainda não tem dados (depois só o admin corrige).
create or replace function public.fiscal_gravar(p_loja uuid, p_doc text, p_nome text, p_situacao text,
  p_verificado boolean, p_verificado_por text, p_admin boolean)
returns lojas_fiscal language plpgsql security definer set search_path = public as $$
declare v text := regexp_replace(coalesce(p_doc, ''), '\D', '', 'g'); f lojas_fiscal;
begin
  if not doc_fiscal_valido(v) then raise exception 'Número inválido'; end if;
  if coalesce(trim(p_nome), '') = '' then raise exception 'Informe o nome'; end if;
  if not p_admin and exists (select 1 from lojas_fiscal where loja_id = p_loja and cpf_cnpj is not null) then
    raise exception 'Dados fiscais já salvos. Para corrigir, fale com o suporte.';
  end if;
  insert into lojas_fiscal (loja_id, cpf_cnpj, tipo, nome, situacao, verificado, verificado_por, salvo_por, atualizado_em)
  values (p_loja, v, case length(v) when 11 then 'cpf' else 'cnpj' end, left(trim(p_nome), 200), p_situacao,
          coalesce(p_verificado, false), case when p_verificado then p_verificado_por end,
          case when p_admin then 'admin' else 'lojista' end, now())
  on conflict (loja_id) do update set cpf_cnpj = excluded.cpf_cnpj, tipo = excluded.tipo, nome = excluded.nome,
    situacao = excluded.situacao, verificado = excluded.verificado, verificado_por = excluded.verificado_por,
    salvo_por = excluded.salvo_por, atualizado_em = now()
  returning * into f;
  return f;
end $$;
revoke all on function public.fiscal_gravar(uuid, text, text, text, boolean, text, boolean) from public, anon, authenticated;
grant execute on function public.fiscal_gravar(uuid, text, text, text, boolean, text, boolean) to service_role;

-- Admin: CPF/CNPJ direto (antigo, v33) agora valida os dígitos; fica "Não verificado"
create or replace function public.admin_salvar_documento(p_loja uuid, p_doc text)
returns text language plpgsql security definer set search_path = public as $$
declare v text := regexp_replace(coalesce(p_doc, ''), '\D', '', 'g');
begin
  if not eh_admin() then raise exception 'Só admin'; end if;
  if v <> '' and not doc_fiscal_valido(v) then raise exception 'Número inválido'; end if;
  insert into lojas_fiscal (loja_id, cpf_cnpj, tipo, verificado, verificado_por, salvo_por, atualizado_em)
  values (p_loja, nullif(v, ''), case length(v) when 11 then 'cpf' when 14 then 'cnpj' end, false, null, 'admin', now())
  on conflict (loja_id) do update set cpf_cnpj = excluded.cpf_cnpj, tipo = excluded.tipo, verificado = false,
    verificado_por = null, situacao = null, salvo_por = 'admin', atualizado_em = now();
  return nullif(v, '');
end $$;

-- Admin: marcar/desmarcar loja de teste
create or replace function public.admin_marcar_teste(p_loja uuid, p_teste boolean)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if not eh_admin() then raise exception 'Só admin'; end if;
  update lojas set teste = coalesce(p_teste, false) where id = p_loja;
  if not found then raise exception 'Loja não encontrada'; end if;
  return coalesce(p_teste, false);
end $$;
revoke all on function public.admin_marcar_teste(uuid, boolean) from public, anon;
grant execute on function public.admin_marcar_teste(uuid, boolean) to authenticated;

-- Notas do mês: agora com nome/razão social, selo e teste
drop function if exists public.admin_notas_mes(date);
create function public.admin_notas_mes(p_mes date)
returns table (loja_id uuid, loja_nome text, cpf_cnpj text, plano_id text, pedidos int,
  comissao numeric, mensalidade numeric, estornos numeric, total numeric,
  nota_numero text, nota_data date, nota_valor numeric,
  fiscal_nome text, fiscal_situacao text, verificado boolean, teste boolean)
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
         n.numero, n.data_emissao, n.valor,
         f.nome, f.situacao, coalesce(f.verificado, false), l.teste
    from lojas l
    left join com on com.loja_id = l.id
    left join men on men.loja_id = l.id
    left join est on est.loja_id = l.id
    left join lojas_fiscal f on f.loja_id = l.id
    left join notas_fiscais n on n.loja_id = l.id and n.mes = v_mes
   order by l.teste, 9 desc, l.nome;
end $$;
revoke all on function public.admin_notas_mes(date) from public, anon;
grant execute on function public.admin_notas_mes(date) to authenticated;

commit;
