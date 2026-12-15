-- v7: SambaFood passa a cobrar MENSALIDADE do lojista (serviço de divulgação digital)
-- e o cartão é pago dentro do app.
-- Pode rodar mais de uma vez. Rode no SQL Editor do Supabase.
-- Depois publique as funções: criar-pagamento-split, mp-oauth, assinatura-loja, mp-assinatura-webhook.

-- 1) Planos por faturamento do mês anterior (pedidos entregues)
create table if not exists public.planos (
  id text primary key,
  nome text not null,
  faturamento_ate numeric,          -- null = sem limite
  preco numeric not null,
  ordem int not null default 1
);
insert into public.planos (id, nome, faturamento_ate, preco, ordem) values
  ('essencial',   'Essencial',   10000, 97,  1),
  ('crescimento', 'Crescimento', 20000, 167, 2),
  ('premium',     'Premium',     null,  247, 3)
on conflict (id) do update set nome = excluded.nome, faturamento_ate = excluded.faturamento_ate,
  preco = excluded.preco, ordem = excluded.ordem;

alter table public.planos enable row level security;
drop policy if exists planos_leitura on public.planos;
create policy planos_leitura on public.planos for select to anon, authenticated using (true);
grant select on public.planos to anon, authenticated;

-- 2) Mensalidade de cada loja
--    status: teste | ativa | atrasada | cancelada
alter table public.lojas add column if not exists plano_id text references public.planos(id) default 'essencial';
alter table public.lojas add column if not exists mensalidade_status text not null default 'teste';
alter table public.lojas add column if not exists teste_ate date default (current_date + 30);
alter table public.lojas add column if not exists mensalidade_paga_ate date;
alter table public.lojas add column if not exists mp_assinatura_id text;
update public.lojas set plano_id = 'essencial' where plano_id is null;
update public.lojas set teste_ate = current_date + 30 where teste_ate is null and mensalidade_status = 'teste';
grant select (plano_id, mensalidade_status, teste_ate, mensalidade_paga_ate, mp_assinatura_id) on public.lojas to anon, authenticated;

-- 3) Chave pública do Mercado Pago de cada loja (para o formulário de cartão dentro do app)
alter table public.lojas_mp add column if not exists public_key text;

-- 4) Fim da comissão: nada é descontado dos pedidos. Sem taxa de conveniência no cartão.
alter table public.config_app add column if not exists modelo_cobranca text not null default 'mensalidade';
update public.config_app
   set taxa_pix_entrega = 0, taxa_cartao_online = 0, taxa_conveniencia_cartao = 0,
       repassar_taxa_mp = true, modelo_cobranca = 'mensalidade'
 where id = 1;
-- O acerto da carteira continua igual: cupom do SambaFood é devolvido ao lojista na entrega.

-- 4b) Chave do admin: cobrança da mensalidade ligada ou desligada.
--     Desligada (padrão): todas as lojas usam de graça, ninguém sai do app.
--     Ao ligar: toda loja que ainda não assinou ganha 30 dias, contados do dia em que ligou, para assinar.
alter table public.config_app add column if not exists cobrar_mensalidade boolean not null default false;
alter table public.config_app add column if not exists cobranca_ligada_em timestamptz;

create or replace function public.ligar_cobranca_mensalidade(p_ligar boolean)
 returns void language plpgsql security definer set search_path to 'public'
as $$
begin
  if not eh_admin() then raise exception 'Só o administrador pode mudar a cobrança'; end if;
  update config_app
     set cobrar_mensalidade = p_ligar,
         cobranca_ligada_em = case when p_ligar then now() else cobranca_ligada_em end
   where id = 1;
  if p_ligar then
    update lojas set teste_ate = greatest(coalesce(teste_ate, current_date), current_date + 30)
     where mensalidade_status = 'teste';
  end if;
end;
$$;
revoke all on function public.ligar_cobranca_mensalidade(boolean) from public, anon;
grant execute on function public.ligar_cobranca_mensalidade(boolean) to authenticated;

-- 4c) Client ID do Mercado Pago lido pelo app (trocar de conta, ex.: CNPJ, sem APK novo)
alter table public.config_app add column if not exists mp_client_id text;
update public.config_app set mp_client_id = coalesce(mp_client_id, '7641405556616639') where id = 1;

-- 5) Faturamento do mês anterior (horário de Brasília) e plano correspondente
create or replace function public.faturamento_mes_anterior(p_loja uuid)
 returns numeric language sql stable security definer set search_path to 'public'
as $$
  select coalesce(sum(total_cliente), 0)
    from pedidos
   where loja_id = p_loja and status = 'entregue'
     and criado_em >= ((date_trunc('month', now() at time zone 'America/Sao_Paulo') - interval '1 month') at time zone 'America/Sao_Paulo')
     and criado_em <  (date_trunc('month', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo');
$$;

create or replace function public.plano_por_faturamento(p_valor numeric)
 returns text language sql stable set search_path to 'public'
as $$
  select id from planos
   where faturamento_ate is null or p_valor <= faturamento_ate
   order by ordem limit 1;
$$;

-- 6) (Opcional) Reenquadrar todo dia 1, às 06:00 de Brasília (09:00 UTC).
--    Precisa das extensões pg_cron e pg_net ligadas (Database > Extensions).
--    Troque SEU_SEGREDO pelo mesmo valor do secret CRON_SEGREDO das funções.
-- select cron.schedule('reenquadrar-planos', '0 9 1 * *', $$
--   select net.http_post(
--     url := 'https://jpitwlosmrvkgdlveawt.supabase.co/functions/v1/assinatura-loja',
--     headers := '{"Content-Type":"application/json","x-cron-segredo":"SEU_SEGREDO"}'::jsonb,
--     body := '{"acao":"reenquadrar"}'::jsonb
--   );
-- $$);
