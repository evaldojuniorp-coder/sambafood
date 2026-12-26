-- =====================================================================
-- SambaFood v30: conversa do pedido "lida" por quem abriu.
-- Antes, o aviso de mensagem nova da loja só sumia quando a loja respondia.
-- Agora cada pessoa marca a conversa como lida ao abrir, e o app conta
-- quantas mensagens chegaram depois disso.
-- Só acrescenta (tabela nova + função). Pode rodar mais de uma vez.
-- =====================================================================

create table if not exists public.mensagens_lidas (
  pedido_id uuid not null references public.pedidos(id) on delete cascade,
  usuario_id uuid not null default auth.uid(),
  lido_em timestamptz not null default now(),
  primary key (pedido_id, usuario_id)
);
create index if not exists mensagens_lidas_usuario on public.mensagens_lidas(usuario_id);
alter table public.mensagens_lidas enable row level security;

-- Cada um só vê e mexe na própria marca de leitura, e só em pedido que pode ver
drop policy if exists msglida_ler on public.mensagens_lidas;
create policy msglida_ler on public.mensagens_lidas for select to authenticated
  using (usuario_id = auth.uid());
drop policy if exists msglida_criar on public.mensagens_lidas;
create policy msglida_criar on public.mensagens_lidas for insert to authenticated
  with check (usuario_id = auth.uid() and pode_ver_pedido(pedido_id));
drop policy if exists msglida_editar on public.mensagens_lidas;
create policy msglida_editar on public.mensagens_lidas for update to authenticated
  using (usuario_id = auth.uid()) with check (usuario_id = auth.uid() and pode_ver_pedido(pedido_id));

grant select, insert, update on public.mensagens_lidas to authenticated;
grant all on public.mensagens_lidas to service_role;

-- Marca a conversa do pedido como lida agora (chamada ao abrir e ao sair da conversa)
create or replace function public.marcar_conversa_lida(p_pedido uuid)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare v timestamptz := now();
begin
  if auth.uid() is null or not pode_ver_pedido(p_pedido) then return null; end if;
  insert into mensagens_lidas (pedido_id, usuario_id, lido_em)
  values (p_pedido, auth.uid(), v)
  on conflict (pedido_id, usuario_id) do update set lido_em = excluded.lido_em;
  return v;
end $$;
revoke all on function public.marcar_conversa_lida(uuid) from public, anon;
grant execute on function public.marcar_conversa_lida(uuid) to authenticated, service_role;

-- Ponto de partida igual ao de hoje: para a loja, o que veio antes da última
-- resposta dela já conta como lido (não aparece um monte de "não lidas" de uma vez).
insert into public.mensagens_lidas (pedido_id, usuario_id, lido_em)
select m.pedido_id, l.dono_id, max(m.criado_em)
from public.mensagens_pedido m
join public.pedidos p on p.id = m.pedido_id
join public.lojas l on l.id = p.loja_id
where m.autor_tipo = 'loja' and l.dono_id is not null
group by m.pedido_id, l.dono_id
on conflict (pedido_id, usuario_id) do nothing;
