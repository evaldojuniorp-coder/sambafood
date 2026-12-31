-- v44: registra o aceite dos Termos de Uso e da Política de Privacidade. Rode no SQL Editor do Supabase.
alter table public.perfis add column if not exists termos_versao text;
alter table public.perfis add column if not exists termos_aceitos_em timestamptz;
alter table public.pedidos add column if not exists entregador_termos_versao text;
alter table public.pedidos add column if not exists entregador_termos_em timestamptz;

create or replace function public.aceitar_termos(p_versao text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Faça login'; end if;
  update perfis set termos_versao = left(p_versao, 20), termos_aceitos_em = now() where id = auth.uid();
end $$;
revoke all on function public.aceitar_termos(text) from public, anon;
grant execute on function public.aceitar_termos(text) to authenticated;

create or replace function public.entregador_aceitar_termos(p_token text, p_versao text)
returns void language plpgsql security definer set search_path = public as $$
begin
  update pedidos set entregador_termos_versao = left(p_versao, 20), entregador_termos_em = now()
  where token_entregador::text = p_token and entregador_termos_em is null;
end $$;
grant execute on function public.entregador_aceitar_termos(text, text) to anon, authenticated;
