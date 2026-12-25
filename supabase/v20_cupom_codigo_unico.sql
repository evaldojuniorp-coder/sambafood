-- Impede cupons com o mesmo código ignorando maiúsculas/minúsculas e espaços (PROMO = promo = " Promo ").
create unique index if not exists cupons_codigo_unico_ci on public.cupons (upper(trim(codigo)));
