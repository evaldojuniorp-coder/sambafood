-- Carteira do lojista (saldo positivo = SambaFood deve ao lojista; negativo = lojista deve ao SambaFood)
-- Regra: 5% só dos produtos; R$ 1 do cartão é do app; cupom e taxa do Mercado Pago saem da parte do app.
create or replace function public.processar_financeiro_pedido()
 returns trigger language plpgsql security definer set search_path to 'public'
as $function$
declare
  v_cupom numeric := coalesce(new.desconto_cupom,0);
  v_perc numeric;
  v_taxa_mp numeric;
  v_parte_app numeric;
begin
  if not (new.status = 'entregue' and old.status <> 'entregue') then
    return new;
  end if;

  if new.metodo_pagamento = 'entrega' then
    -- Lojista recebeu tudo na mão: deve a comissão, menos o cupom que o app banca
    update lojas set saldo_carteira = saldo_carteira - (new.comissao_app - v_cupom) where id = new.loja_id;

  elsif new.metodo_pagamento in ('pix_online','cartao_online') then
    select case when new.metodo_pagamento = 'pix_online' then coalesce(taxa_mp_pix_percent,0.99)
                else coalesce(taxa_mp_cartao_percent,4.98) end
      into v_perc from config_app where id = 1;
    v_taxa_mp := round(new.total_cliente * coalesce(v_perc,0) / 100, 2);
    v_parte_app := new.comissao_app + coalesce(new.taxa_conveniencia,0) - v_cupom - v_taxa_mp;
    -- Se a parte do app ficou negativa, o split não cobriu: o app deve a diferença ao lojista
    if v_parte_app < 0 then
      update lojas set saldo_carteira = saldo_carteira + (-v_parte_app) where id = new.loja_id;
    end if;
  end if;
  return new;
end $function$;
