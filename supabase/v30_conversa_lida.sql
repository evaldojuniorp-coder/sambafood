-- =====================================================================
-- SambaFood v30: conversa "lida" de verdade.
-- A loja (e quem mais abrir a conversa) marca até que mensagem já leu.
-- O contador da aba Contato some quando a loja ABRE a conversa, sem precisar responder,
-- e vale em todos os aparelhos da mesma conta.
-- Rode este arquivo inteiro no Supabase: SQL Editor > New query > Run.
-- Pode rodar mais de uma vez sem problema.
-- Antes de rodar, o app já funciona: guarda a leitura só no aparelho.
-- =====================================================================

create table if not exists public.conversas_lidas (
  pedido_id uuid not null references public.pedidos(id) on delete cascade,
  usuario_id uuid not null default auth.uid(),
  lido_em timestamptz not null,
  atualizado_em timestamptz not null default now(),
  primary key (pedido_id, usuario_id)
);
alter table public.conversas_lidas enable row level security;

-- Cada um só vê as próprias leituras
drop policy if exists conversas_lidas_ler on public.conversas_lidas;
create policy conversas_lidas_ler on public.conversas_lidas for select to authenticated
  using (usuario_id = auth.uid());
grant select on public.conversas_lidas to authenticated;
-- Gravação só pela função abaixo (confere se a pessoa pode ver o pedido)
revoke insert, update, delete on public.conversas_lidas from anon, authenticated;

create or replace function public.marcar_conversa_lida(p_pedido uuid, p_ate timestamptz default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_ate timestamptz;
begin
  if auth.uid() is null or p_pedido is null then return; end if;
  if not pode_ver_pedido(p_pedido) then return; end if;
  -- nunca marca além da última mensagem que existe (nem no futuro)
  select max(criado_em) into v_ate from mensagens_pedido where pedido_id = p_pedido;
  if v_ate is null then return; end if;
  v_ate := least(coalesce(p_ate, v_ate), v_ate);
  insert into conversas_lidas (pedido_id, usuario_id, lido_em, atualizado_em)
  values (p_pedido, auth.uid(), v_ate, now())
  on conflict (pedido_id, usuario_id)
  do update set lido_em = greatest(conversas_lidas.lido_em, excluded.lido_em), atualizado_em = now();
end $$;
revoke all on function public.marcar_conversa_lida(uuid, timestamptz) from public, anon;
grant execute on function public.marcar_conversa_lida(uuid, timestamptz) to authenticated;

-- Tempo real: outro aparelho da mesma conta zera o contador quando a conversa é lida aqui
do $$ begin
  begin alter publication supabase_realtime add table public.conversas_lidas; exception when others then null; end;
end $$;

notify pgrst, 'reload schema';
