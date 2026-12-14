-- Tempo real (avisos de cupom novo e status de pedido)
alter publication supabase_realtime add table public.cupons, public.pedidos;
