-- =====================================================================
-- SambaFood v3: corrige adicionais, WhatsApp da loja e do cliente,
-- conversa do pedido (cliente <-> loja <-> motoboy) e aviso da loja.
-- Rode este arquivo inteiro no Supabase: SQL Editor > New query > Run.
-- Pode rodar mais de uma vez sem problema.
-- =====================================================================

-- 1) PERMISSÕES (corrige o erro ao salvar adicional)
--    As tabelas criadas pelo SQL Editor ficaram sem permissão para o app.
--    As regras de quem pode o quê continuam nas políticas (RLS).
grant select on public.produto_adicionais to anon, authenticated;
grant insert, update, delete on public.produto_adicionais to authenticated;
grant select, insert, update on public.reclamacoes to authenticated;
grant select, insert on public.mensagens_reclamacao to authenticated;
grant execute on function public.salvar_push_token(text) to authenticated;

-- 2) WHATSAPP DA LOJA (o cliente pode chamar a loja direto)
alter table public.lojas add column if not exists whatsapp text;

-- 3) CLIENTE TROCA O PRÓPRIO WHATSAPP
create or replace function public.atualizar_meu_telefone(p_telefone text)
returns boolean language plpgsql security definer set search_path = public as $$
declare v text := regexp_replace(coalesce(p_telefone, ''), '\D', '', 'g');
begin
  if auth.uid() is null then return false; end if;
  if length(v) < 10 or length(v) > 13 then
    raise exception 'Número inválido. Use DDD + número, ex.: 21 99999-9999';
  end if;
  update perfis set telefone = trim(p_telefone) where id = auth.uid();
  return found;
end $$;
revoke all on function public.atualizar_meu_telefone(text) from public, anon;
grant execute on function public.atualizar_meu_telefone(text) to authenticated;

-- 4) CONVERSA DO PEDIDO (dentro do app)
create table if not exists public.mensagens_pedido (
  id uuid primary key default gen_random_uuid(),
  pedido_id uuid not null references public.pedidos(id) on delete cascade,
  autor_id uuid,
  autor_tipo text not null check (autor_tipo in ('cliente','loja','entregador')),
  texto text not null check (length(trim(texto)) between 1 and 1000),
  criado_em timestamptz not null default now()
);
create index if not exists mensagens_pedido_pedido on public.mensagens_pedido(pedido_id, criado_em);
alter table public.mensagens_pedido enable row level security;

drop policy if exists msgped_ler on public.mensagens_pedido;
create policy msgped_ler on public.mensagens_pedido for select to authenticated
  using (pode_ver_pedido(pedido_id));
drop policy if exists msgped_criar on public.mensagens_pedido;
create policy msgped_criar on public.mensagens_pedido for insert to authenticated
  with check (pode_ver_pedido(pedido_id));
grant select, insert on public.mensagens_pedido to authenticated;

-- Quem escreveu é decidido pelo banco (ninguém se passa por outro)
create or replace function public.definir_autor_msg_pedido()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_cliente uuid;
begin
  if current_setting('sambafood.autor', true) = 'entregador' then
    new.autor_tipo := 'entregador';
    new.autor_id := null;
    return new;
  end if;
  select cliente_id into v_cliente from pedidos where id = new.pedido_id;
  new.autor_id := auth.uid();
  new.autor_tipo := case when v_cliente = auth.uid() then 'cliente' else 'loja' end;
  return new;
end $$;
drop trigger if exists autor_msg_pedido on public.mensagens_pedido;
create trigger autor_msg_pedido before insert on public.mensagens_pedido
for each row execute function public.definir_autor_msg_pedido();

-- Motoboy (sem conta, entra pelo link do pedido): lê e manda mensagem ao cliente.
-- Ele NÃO vê telefone de ninguém.
create or replace function public.entregador_mensagens(p_token text)
returns table (id uuid, autor_tipo text, texto text, criado_em timestamptz)
language sql stable security definer set search_path = public as $$
  select m.id, m.autor_tipo, m.texto, m.criado_em
  from mensagens_pedido m join pedidos p on p.id = m.pedido_id
  where p.token_entregador::text = p_token
    and p.status in ('preparo','saiu_entrega','entregue')
  order by m.criado_em;
$$;

create or replace function public.entregador_enviar_mensagem(p_token text, p_texto text)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_pedido uuid;
begin
  if coalesce(trim(p_texto), '') = '' then return false; end if;
  select id into v_pedido from pedidos
  where token_entregador::text = p_token and status in ('preparo','saiu_entrega');
  if v_pedido is null then return false; end if;
  perform set_config('sambafood.autor', 'entregador', true);
  insert into mensagens_pedido (pedido_id, autor_tipo, texto)
  values (v_pedido, 'entregador', left(trim(p_texto), 1000));
  perform set_config('sambafood.autor', '', true);
  return true;
end $$;
grant execute on function public.entregador_mensagens(text) to anon, authenticated;
grant execute on function public.entregador_enviar_mensagem(text, text) to anon, authenticated;

-- Tempo real para a conversa
do $$ begin
  begin alter publication supabase_realtime add table public.mensagens_pedido; exception when others then null; end;
end $$;

-- 5) AVISO DE PEDIDO NOVO: ao sair da conta, o celular para de receber
--    os avisos daquela loja (antes, quem usava o mesmo celular continuava recebendo).
create or replace function public.limpar_push_token()
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.lojas set push_token = null where dono_id = auth.uid();
end $$;
revoke all on function public.limpar_push_token() from public, anon;
grant execute on function public.limpar_push_token() to authenticated;

-- O mesmo celular só fica ligado a uma loja: ao salvar, tira das outras.
create or replace function public.salvar_push_token(p_token text)
returns void language plpgsql security definer set search_path = public as $$
declare v text := nullif(trim(p_token), '');
begin
  if v is not null then
    update public.lojas set push_token = null where push_token = v and dono_id <> auth.uid();
  end if;
  update public.lojas set push_token = v where dono_id = auth.uid();
end $$;
revoke all on function public.salvar_push_token(text) from public, anon;
grant execute on function public.salvar_push_token(text) to authenticated;
