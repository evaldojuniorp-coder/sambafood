-- Desfaz supabase/seguranca.sql (volta ao estado de 13/12/2026)
begin;
update public.lojas l set mp_access_token = m.access_token, mp_user_id = coalesce(m.mp_user_id, l.mp_user_id)
  from public.lojas_mp m where m.loja_id = l.id;
alter table public.config_app disable row level security;
alter table public.perfis disable row level security;
alter table public.lojas disable row level security;
alter table public.produtos disable row level security;
alter table public.cupons disable row level security;
alter table public.pedidos disable row level security;
alter table public.pedido_itens disable row level security;
drop trigger if exists trava_perfil on public.perfis;
drop trigger if exists trava_loja on public.lojas;
drop trigger if exists trava_pedido on public.pedidos;
create or replace function public.processar_financeiro_pedido() returns trigger language plpgsql as $f$
BEGIN
  IF NEW.status = 'entregue' AND OLD.status <> 'entregue' THEN
    IF NEW.metodo_pagamento IN ('pix_online', 'cartao_online') THEN
      UPDATE lojas SET saldo_carteira = saldo_carteira + NEW.repasse_lojista WHERE id = NEW.loja_id;
    ELSE
      UPDATE lojas SET saldo_carteira = saldo_carteira - NEW.comissao_app WHERE id = NEW.loja_id;
    END IF;
  END IF;
  RETURN NEW;
END;
$f$;
update public.pedidos set status = 'cancelado' where status = 'aguardando_pagamento';
alter table public.pedidos drop constraint if exists pedidos_status_check;
alter table public.pedidos add constraint pedidos_status_check
  check (status = any (array['pendente','preparo','saiu_entrega','entregue','cancelado']));
commit;
