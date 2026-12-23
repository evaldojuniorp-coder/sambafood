-- v16: histórico de acertos (Pix) entre o SambaFood e as lojas.
-- O saldo da carteira continua sendo a fonte da verdade do que está pendente;
-- cada "Pix feito — marcar como pago" grava aqui o valor acertado, para a loja
-- ver o que já foi pago e o admin ter o histórico por data.

create table if not exists public.acertos (
  id uuid primary key default gen_random_uuid(),
  loja_id uuid not null references public.lojas(id) on delete cascade,
  valor numeric not null, -- positivo: o SambaFood pagou a loja; negativo: a loja pagou o SambaFood
  criado_em timestamptz not null default now()
);

create index if not exists acertos_loja_data on public.acertos (loja_id, criado_em desc);

alter table public.acertos enable row level security;
revoke all on public.acertos from anon;

drop policy if exists acerto_ler on public.acertos;
create policy acerto_ler on public.acertos for select to authenticated
  using (
    eh_admin()
    or exists (select 1 from public.lojas l where l.id = loja_id and l.dono_id = auth.uid())
  );

drop policy if exists acerto_criar on public.acertos;
create policy acerto_criar on public.acertos for insert to authenticated
  with check (eh_admin());

-- Registra o acerto e zera o saldo na mesma transação.
create or replace function public.registrar_acerto(p_loja uuid)
returns numeric language plpgsql security definer set search_path = public as $$
declare v_saldo numeric;
begin
  if not eh_admin() then raise exception 'Só o admin pode registrar acertos'; end if;
  select saldo_carteira into v_saldo from lojas where id = p_loja;
  if v_saldo is null then raise exception 'Loja não encontrada'; end if;
  insert into acertos (loja_id, valor) values (p_loja, v_saldo);
  update lojas set saldo_carteira = 0 where id = p_loja;
  return v_saldo;
end $$;
revoke all on function public.registrar_acerto(uuid) from public, anon;
grant execute on function public.registrar_acerto(uuid) to authenticated;
