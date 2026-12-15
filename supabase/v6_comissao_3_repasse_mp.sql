-- v6: comissão de 3% e taxa do Mercado Pago paga pelo lojista.
-- Pode rodar mais de uma vez. Rode no SQL Editor do Supabase.
-- Depois, publique de novo a função criar-pagamento-split (supabase functions deploy criar-pagamento-split).

-- 1) Interruptor: true = taxa do MP fica com o lojista; false = o app absorve (como era antes).
alter table public.config_app add column if not exists repassar_taxa_mp boolean not null default true;

-- 2) Comissão de 3% (Pix, cartão e pagamento na entrega). R$ 1 de conveniência no cartão continua.
update public.config_app set taxa_pix_entrega = 3, taxa_cartao_online = 3, repassar_taxa_mp = true where id = 1;

-- 3) Quando o lojista aceitou a forma de cobrança no cadastro.
alter table public.lojas add column if not exists aceite_cobranca_em timestamptz;
grant select (aceite_cobranca_em) on public.lojas to authenticated;

-- 4) Carteira: só devolve a taxa do MP ao lojista se o app estiver absorvendo.
create or replace function public.processar_financeiro_pedido()
 returns trigger language plpgsql security definer set search_path to 'public'
as $function$
declare
  v_cupom_app numeric := case when new.cupom_pago_por = 'loja' then 0 else coalesce(new.desconto_cupom,0) end;
  v_perc numeric;
  v_repassa boolean;
  v_taxa_mp numeric;
  v_parte_app numeric;
begin
  if not (new.status = 'entregue' and old.status <> 'entregue') then
    return new;
  end if;

  if new.metodo_pagamento = 'entrega' then
    update lojas set saldo_carteira = saldo_carteira - (new.comissao_app - v_cupom_app) where id = new.loja_id;

  elsif new.metodo_pagamento in ('pix_online','cartao_online') then
    select case when new.metodo_pagamento = 'pix_online' then coalesce(taxa_mp_pix_percent,0.99)
                else coalesce(taxa_mp_cartao_percent,4.98) end,
           coalesce(repassar_taxa_mp, true)
      into v_perc, v_repassa from config_app where id = 1;
    v_taxa_mp := case when v_repassa then 0
                 else round(greatest(new.total_cliente - coalesce(new.valor_entrega,0), 0) * coalesce(v_perc,0) / 100, 2) end;
    v_parte_app := new.comissao_app + coalesce(new.taxa_conveniencia,0) - v_cupom_app - v_taxa_mp;
    if v_parte_app < 0 then
      update lojas set saldo_carteira = saldo_carteira + (-v_parte_app) where id = new.loja_id;
    end if;
  end if;
  return new;
end $function$;
