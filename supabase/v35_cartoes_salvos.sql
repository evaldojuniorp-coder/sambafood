-- v35: cartões salvos no Mercado Pago (Customers & Cards)
-- O cartão fica guardado no Mercado Pago. Aqui guardamos só o id do "cliente" no MP.
-- Como o pagamento é criado na conta MP de cada loja (split), o cliente MP também é da conta da loja:
-- por isso o id é guardado por (cliente, loja). Nada de número, validade ou CVV no banco.
create table if not exists public.mp_clientes (
  cliente_id uuid not null references auth.users(id) on delete cascade,
  loja_id uuid not null references public.lojas(id) on delete cascade,
  mp_customer_id text not null,
  criado_em timestamptz not null default now(),
  primary key (cliente_id, loja_id)
);
alter table public.mp_clientes enable row level security;
revoke all on public.mp_clientes from anon, authenticated;
-- sem policies: só as funções do servidor (service_role) leem e gravam
