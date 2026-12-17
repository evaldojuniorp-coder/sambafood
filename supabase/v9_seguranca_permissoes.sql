-- v9: endurecer permissões (17/12/2026)
-- 1) Funções de gatilho e de rotina: ninguém chama pela API (os gatilhos e o cron continuam funcionando)
revoke execute on function public.avisar_cliente_status(), public.avisar_loja_pedido_novo(), public.avisar_msg_pedido(),
  public.criar_perfil_novo_usuario(), public.cupom_movimentar(), public.definir_autor_mensagem(), public.definir_autor_msg_pedido(),
  public.processar_financeiro_pedido(), public.travar_campos_loja(), public.travar_campos_pedido(), public.travar_campos_perfil(),
  public.validar_cupom_pedido(), public.validar_loja_pedido(), public.validar_retirada(),
  public.cancelar_pedidos_sem_pagamento()
  from public, anon, authenticated;

-- 2) Política de adicionais: só usuários logados podem gerenciar (antes valia também para visitantes)
alter policy adicional_gerir on public.produto_adicionais to authenticated;

-- 3) Funções que exigem login: tirar do visitante (anon)
revoke execute on function public.confirmar_recebimento(uuid), public.faturamento_mes_anterior(uuid), public.gerar_estado_mp(),
  public.eh_admin(), public.eh_dono_loja(uuid), public.pode_ver_pedido(uuid), public.pode_ver_reclamacao(uuid)
  from public, anon;
grant execute on function public.confirmar_recebimento(uuid), public.faturamento_mes_anterior(uuid), public.gerar_estado_mp(),
  public.eh_admin(), public.eh_dono_loja(uuid), public.pode_ver_pedido(uuid), public.pode_ver_reclamacao(uuid)
  to authenticated;

-- 4) search_path fixo
alter function public._dentro_horario(jsonb, integer, boolean) set search_path = public, pg_temp;

-- 5) Faturamento de loja: só o servidor (Edge Function com service role) consulta
revoke execute on function public.faturamento_mes_anterior(uuid) from public, anon, authenticated;
grant execute on function public.faturamento_mes_anterior(uuid) to service_role;
