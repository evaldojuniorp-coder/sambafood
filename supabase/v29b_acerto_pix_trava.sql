-- (Ja aplicado no Supabase em 2026-12-26. Arquivo adicionado depois para registro.)
-- v29: acerto automático da comissão pendente (lojas que vendem muito na entrega)
-- Regra: nunca trava com a loja aberta. Todo dia às 05:00 (Brasília) olha a dívida.
-- Passou do teto (R$ 100): a loja fica "para travar" e, assim que estiver fechada, não abre mais até pagar o Pix de acerto.
-- Aviso a partir de R$ 70, com Pix para pagar quando quiser.

alter table public.config_app add column if not exists teto_acerto numeric not null default 100;
alter table public.config_app add column if not exists aviso_acerto numeric not null default 70;
grant select (teto_acerto, aviso_acerto) on public.config_app to anon, authenticated;

alter table public.lojas add column if not exists acerto_marcado_em timestamptz;   -- passou do teto no fechamento do dia
alter table public.lojas add column if not exists bloqueada_acerto boolean not null default false; -- travada (só abre depois do Pix)
alter table public.lojas add column if not exists acerto_pix_copia_cola text;
alter table public.lojas add column if not exists acerto_pix_qr text;
alter table public.lojas add column if not exists acerto_pix_valor numeric;
alter table public.lojas add column if not exists acerto_pix_expira timestamptz;
alter table public.lojas add column if not exists acerto_pix_mp_id text;
grant select (bloqueada_acerto, acerto_marcado_em) on public.lojas to anon, authenticated;

alter table public.acertos add column if not exists mp_pagamento_id text;
create unique index if not exists acertos_mp_unico on public.acertos (mp_pagamento_id) where mp_pagamento_id is not null;

-- Aberta agora: além de horário e pausa, respeita a trava do acerto
create or replace function public.loja_aberta_agora(p_loja uuid)
returns boolean language plpgsql stable security definer set search_path = public as $$
begin
  if exists (select 1 from lojas where id = p_loja and bloqueada_acerto) then return false; end if;
  return _loja_aberta_horario(p_loja);
end $$;

create or replace function public._loja_aberta_horario(p_loja uuid)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare l record; agora timestamp := now() at time zone 'America/Sao_Paulo'; dia int; minutos int; h jsonb; ontem jsonb;
begin
  select aberta, horario_auto, horarios, horario_abre, horario_fecha, pausada_ate into l from lojas where id = p_loja;
  if not found then return false; end if;
  if l.pausada_ate is not null and l.pausada_ate > now() then return false; end if;
  if not coalesce(l.horario_auto, false) then return coalesce(l.aberta, false); end if;
  dia := extract(dow from agora)::int;
  minutos := extract(hour from agora)::int * 60 + extract(minute from agora)::int;
  if l.horarios is null or l.horarios = '{}'::jsonb then
    h := jsonb_build_object('abre', l.horario_abre, 'fecha', l.horario_fecha);
    ontem := h;
  else
    h := l.horarios -> dia::text;
    ontem := l.horarios -> ((dia + 6) % 7)::text;
  end if;
  return _dentro_horario(h, minutos, false) or _dentro_horario(ontem, minutos, true);
end $$;

-- Fechamento do dia (05:00): marca quem passou do teto
create or replace function public.acerto_fechamento_dia()
returns void language plpgsql security definer set search_path = public as $$
declare v_teto numeric; r record;
begin
  select coalesce(teto_acerto, 100) into v_teto from config_app where id = 1;
  for r in select id, dono_id from lojas where acerto_marcado_em is null and divida_para_abater(id) > v_teto loop
    update lojas set acerto_marcado_em = now() where id = r.id;
    perform _avisar_usuario(r.dono_id, 'loja', 'Acerto com o SambaFood',
      'A comissão pendente passou de R$ ' || to_char(v_teto, 'FM999990') || '. Pague o Pix de acerto no app para abrir a loja no próximo turno.',
      '/sambafood/app/lojista');
  end loop;
end $$;

-- A cada 10 min: loja marcada que já está fechada (e não só pausada) passa a ficar travada
create or replace function public.acerto_travar_fechadas()
returns void language plpgsql security definer set search_path = public as $$
begin
  update lojas l set bloqueada_acerto = true
   where l.acerto_marcado_em is not null and not l.bloqueada_acerto
     and not _loja_aberta_horario(l.id)
     and not (l.pausada_ate is not null and l.pausada_ate > now());
end $$;

-- Dívida quitada (Pix, acerto do admin ou abatimentos): solta a trava
create or replace function public._acerto_soltar() returns trigger language plpgsql as $$
begin
  if (new.acerto_marcado_em is not null or new.bloqueada_acerto) and coalesce(new.saldo_carteira, 0) > -0.01 then
    new.acerto_marcado_em := null;
    new.bloqueada_acerto := false;
    new.acerto_pix_copia_cola := null; new.acerto_pix_qr := null; new.acerto_pix_valor := null;
    new.acerto_pix_expira := null; new.acerto_pix_mp_id := null;
  end if;
  return new;
end $$;
drop trigger if exists trg_acerto_soltar on public.lojas;
create trigger trg_acerto_soltar before update of saldo_carteira on public.lojas for each row execute function public._acerto_soltar();

-- Pix de acerto pago (chamado pela Edge Function acerto-pix com a chave de serviço)
create or replace function public.registrar_acerto_pix(p_loja uuid, p_valor numeric, p_mp_id text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from acertos where mp_pagamento_id = p_mp_id) then return; end if;
  insert into acertos (loja_id, valor, mp_pagamento_id) values (p_loja, -p_valor, p_mp_id);
  update lojas set saldo_carteira = coalesce(saldo_carteira, 0) + p_valor where id = p_loja;
end $$;
revoke all on function public.registrar_acerto_pix(uuid, numeric, text) from public, anon, authenticated;

-- Situação do acerto para o lojista (dívida, teto, aviso, trava e Pix gerado)
create or replace function public.minha_situacao_acerto(p_loja uuid)
returns table(divida numeric, teto numeric, aviso numeric, marcado boolean, bloqueada boolean,
              pix_copia_cola text, pix_qr text, pix_valor numeric, pix_expira timestamptz)
language sql stable security definer set search_path = public as $$
  select greatest(-coalesce(l.saldo_carteira, 0), 0), c.teto_acerto, c.aviso_acerto, l.acerto_marcado_em is not null, l.bloqueada_acerto,
         case when l.acerto_pix_expira > now() then l.acerto_pix_copia_cola end,
         case when l.acerto_pix_expira > now() then l.acerto_pix_qr end,
         case when l.acerto_pix_expira > now() then l.acerto_pix_valor end,
         case when l.acerto_pix_expira > now() then l.acerto_pix_expira end
    from lojas l, config_app c
   where l.id = p_loja and c.id = 1 and (l.dono_id = auth.uid() or eh_admin());
$$;
revoke all on function public.minha_situacao_acerto(uuid) from public, anon;
grant execute on function public.minha_situacao_acerto(uuid) to authenticated;

select cron.unschedule('acerto-fechamento-dia') where exists (select 1 from cron.job where jobname = 'acerto-fechamento-dia');
select cron.unschedule('acerto-travar') where exists (select 1 from cron.job where jobname = 'acerto-travar');
select cron.schedule('acerto-fechamento-dia', '0 8 * * *', 'select public.acerto_fechamento_dia()');
select cron.schedule('acerto-travar', '*/10 * * * *', 'select public.acerto_travar_fechadas()');
