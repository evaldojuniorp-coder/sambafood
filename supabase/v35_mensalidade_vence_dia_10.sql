-- v35 (2026-12-28)
-- 1) Mensalidade do Parceiro vence no dia 10: até lá ela NÃO conta para a trava do acerto
--    (só a comissão conta). Se sobrar algo depois do dia 10, passa a contar.
--    O abatimento de até 30% nas vendas pelo app continua desde o dia 1.
-- 2) Troca de plano: pode mudar a escolha quantas vezes quiser no mês; vale sempre no dia 1.

-- quanto da mensalidade já foi pago
alter table public.mensalidades_lancadas add column if not exists valor_pago numeric not null default 0;

-- pagamentos (saldo subindo) quitam primeiro a mensalidade em aberto, da mais antiga para a mais nova
create or replace function public._mensalidade_quitar()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_resto numeric; r record; v_usa numeric;
begin
  if coalesce(new.saldo_carteira, 0) <= coalesce(old.saldo_carteira, 0) or coalesce(old.saldo_carteira, 0) >= 0 then
    return new;
  end if;
  v_resto := least(coalesce(new.saldo_carteira, 0), 0) - coalesce(old.saldo_carteira, 0);
  for r in select loja_id, mes, valor, valor_pago from mensalidades_lancadas
            where loja_id = new.id and valor_pago < valor order by mes loop
    exit when v_resto <= 0;
    v_usa := least(v_resto, r.valor - r.valor_pago);
    update mensalidades_lancadas set valor_pago = valor_pago + v_usa where loja_id = r.loja_id and mes = r.mes;
    v_resto := v_resto - v_usa;
  end loop;
  return new;
end $$;
drop trigger if exists trg_mensalidade_quitar on public.lojas;
create trigger trg_mensalidade_quitar after update of saldo_carteira on public.lojas
  for each row execute function public._mensalidade_quitar();

-- mensalidades antigas já quitadas (saldo >= 0) ficam pagas
update public.mensalidades_lancadas m set valor_pago = m.valor
  from public.lojas l where l.id = m.loja_id and coalesce(l.saldo_carteira, 0) >= 0 and m.valor_pago < m.valor;

-- dia do "fechamento" em Brasília (o dia comercial vira às 05:00)
create or replace function public._dia_comercial()
returns date language sql stable as $$
  select ((now() at time zone 'America/Sao_Paulo') - interval '5 hours')::date;
$$;

-- mensalidade em aberto e quanto dela ainda está no prazo (fora da trava)
create or replace function public.mensalidade_aberta(p_loja uuid, out aberta numeric, out no_prazo numeric, out vence date)
language sql stable security definer set search_path = public as $$
  select coalesce(sum(m.valor - m.valor_pago), 0),
         coalesce(sum(m.valor - m.valor_pago) filter (where _dia_comercial() <= m.mes + 9), 0),
         min(m.mes + 9) filter (where m.valor_pago < m.valor)
    from mensalidades_lancadas m where m.loja_id = p_loja and m.valor_pago < m.valor;
$$;
revoke all on function public.mensalidade_aberta(uuid) from public, anon;

-- dívida que conta para a trava: tudo, menos a mensalidade ainda no prazo
create or replace function public.divida_para_trava(p_loja uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select greatest(divida_para_abater(p_loja) - (select no_prazo from mensalidade_aberta(p_loja)), 0);
$$;
revoke all on function public.divida_para_trava(uuid) from public, anon;

create or replace function public.acerto_fechamento_dia()
returns void language plpgsql security definer set search_path = public as $$
declare v_teto numeric; r record;
begin
  select coalesce(teto_acerto, 100) into v_teto from config_app where id = 1;
  for r in select id, dono_id from lojas where acerto_marcado_em is null and divida_para_trava(id) > v_teto loop
    update lojas set acerto_marcado_em = now() where id = r.id;
    perform _avisar_usuario(r.dono_id, 'loja', 'Acerto com o SambaFood',
      'O valor pendente passou de R$ ' || to_char(v_teto, 'FM999990') || '. Pague o Pix de acerto no app para abrir a loja no próximo turno.',
      '/sambafood/app/lojista');
  end loop;
end $$;

-- situação do acerto para o painel (agora com a mensalidade separada)
drop function if exists public.minha_situacao_acerto(uuid);
create function public.minha_situacao_acerto(p_loja uuid)
returns table(divida numeric, teto numeric, aviso numeric, marcado boolean, bloqueada boolean,
              pix_copia_cola text, pix_qr text, pix_valor numeric, pix_expira timestamptz,
              mensalidade_aberta numeric, mensalidade_no_prazo numeric, mensalidade_vence date, divida_trava numeric)
language sql stable security definer set search_path = public as $$
  select greatest(-coalesce(l.saldo_carteira, 0), 0), c.teto_acerto, c.aviso_acerto, l.acerto_marcado_em is not null, l.bloqueada_acerto,
         case when l.acerto_pix_expira > now() then l.acerto_pix_copia_cola end,
         case when l.acerto_pix_expira > now() then l.acerto_pix_qr end,
         case when l.acerto_pix_expira > now() then l.acerto_pix_valor end,
         case when l.acerto_pix_expira > now() then l.acerto_pix_expira end,
         least(ma.aberta, greatest(-coalesce(l.saldo_carteira, 0), 0)),
         least(ma.no_prazo, greatest(-coalesce(l.saldo_carteira, 0), 0)),
         ma.vence,
         divida_para_trava(l.id)
    from lojas l cross join config_app c cross join lateral mensalidade_aberta(l.id) ma
   where l.id = p_loja and c.id = 1 and (l.dono_id = auth.uid() or eh_admin());
$$;
revoke all on function public.minha_situacao_acerto(uuid) from public, anon;
grant execute on function public.minha_situacao_acerto(uuid) to authenticated;

-- troca de plano sem limite no mês (vale no dia 1)
create or replace function public.escolher_plano(p_plano text)
returns lojas language plpgsql security definer set search_path = public as $$
declare
  l lojas; v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  select * into l from lojas where dono_id = auth.uid() limit 1;
  if not found or not eh_dono_loja(l.id) then raise exception 'Só o dono da loja pode escolher o plano'; end if;
  if not exists (select 1 from planos where id = p_plano and ativo) then raise exception 'Plano inválido'; end if;
  perform aplicar_troca_planos(l.id);
  perform set_config('sambafood.troca_plano', '1', true);
  update lojas set plano_proximo = case when p_plano = plano_id then null else p_plano end,
                   plano_trocado_em = v_hoje
   where id = l.id returning * into l;
  perform set_config('sambafood.troca_plano', '', true);
  return l;
end $$;
