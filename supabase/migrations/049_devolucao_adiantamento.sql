-- =====================================================================
-- SISCONT - 049: Devolução de sobra de adiantamento à OM
-- ---------------------------------------------------------------------
-- Idempotente: pode ser executado novamente.
-- A sobra de adiantamento só é devolvida se a OM solicitar. Cada devolução guarda
-- a data da solicitação, o documento/ofício, o valor, quem autorizou e o status
-- (SOLICITADA -> DEVOLVIDA; CANCELADA se a OM desistir). O saldo do adiantamento
-- só diminui quando a devolução passa para DEVOLVIDA.
-- Leitura: usuários ativos. Escrita: administrador e operador.
-- Também inclui as devoluções na view vw_movimentacoes (tipo DEVOLUCAO).
-- =====================================================================
create table if not exists public.devolucoes_adiantamento (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.received_documents(id) on delete restrict,
  valor numeric not null check (valor > 0),
  solicitada_em date not null,
  documento text,                 -- ofício / documento em que a OM pediu a devolução
  autorizada_por text,
  status text not null default 'SOLICITADA' check (status in ('SOLICITADA', 'DEVOLVIDA', 'CANCELADA')),
  devolvida_em date,
  observacao text,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists devolucoes_adiantamento_doc_idx on public.devolucoes_adiantamento(document_id);

alter table public.devolucoes_adiantamento enable row level security;
drop policy if exists devolucoes_adiantamento_select on public.devolucoes_adiantamento;
create policy devolucoes_adiantamento_select on public.devolucoes_adiantamento for select to authenticated using (public.is_active_user());
drop policy if exists devolucoes_adiantamento_insert on public.devolucoes_adiantamento;
create policy devolucoes_adiantamento_insert on public.devolucoes_adiantamento for insert to authenticated with check (public.can_write());
drop policy if exists devolucoes_adiantamento_update on public.devolucoes_adiantamento;
create policy devolucoes_adiantamento_update on public.devolucoes_adiantamento for update to authenticated using (public.can_write()) with check (public.can_write());
drop policy if exists devolucoes_adiantamento_delete on public.devolucoes_adiantamento;
create policy devolucoes_adiantamento_delete on public.devolucoes_adiantamento for delete to authenticated using (public.can_write());

drop trigger if exists devolucoes_adiantamento_touch on public.devolucoes_adiantamento;
create trigger devolucoes_adiantamento_touch before update on public.devolucoes_adiantamento for each row execute function public.touch_updated_at();
drop trigger if exists devolucoes_adiantamento_auditoria on public.devolucoes_adiantamento;
create trigger devolucoes_adiantamento_auditoria after insert or update or delete on public.devolucoes_adiantamento for each row execute function public.registrar_auditoria();

create or replace view public.vw_movimentacoes with (security_invoker = true) as
  -- faturas
  select i.created_at as data_hora, i.issue_date as data_ref,
         case when i.lote_id is not null then 'FATURA_EMITIDA' else 'FATURA_CADASTRADA' end as tipo,
         null::text as natureza, i.client as om, i.command as comando,
         i.invoice_number || coalesce(' · ' || nullif(i.service_acronym, ''), '') || case when coalesce(i.is_canceled, false) then ' (cancelada)' else '' end as descricao,
         round((i.value + coalesce(i.adjustment_addition, 0) - coalesce(i.adjustment_deduction, 0))::numeric, 2) as valor,
         null::numeric as aplicado, null::numeric as sobra, u.usuario, i.id::text as id_origem, 'invoices'::text as tabela_origem
  from public.invoices i
  left join lateral (select a.usuario_email as usuario from public.auditoria a
                     where a.tabela = 'invoices' and a.registro_id = i.id::text and a.acao = 'INSERT' order by a.em limit 1) u on true
  union all
  -- baixas de fatura (recebimento por ALTCRED/GRU) e uso de adiantamento (abatimento)
  select p.created_at, p.date,
         case when upper(coalesce(p.tipo_baixa, '')) like 'ADIANT%' then 'ABATIMENTO' else 'RECEBIMENTO' end,
         case when upper(coalesce(p.tipo_baixa, '')) like 'ADIANT%' then 'Abatimento' else 'Pagamento' end,
         i.client, i.command,
         coalesce(d.document_number, 'sem documento') || ' → ' || i.invoice_number,
         round(p.amount::numeric, 2), null::numeric, null::numeric, u.usuario, p.id::text, 'payment_allocations'
  from public.payment_allocations p
  join public.invoices i on i.id = p.invoice_id
  left join public.received_documents d on d.id = p.document_id
  left join lateral (select a.usuario_email as usuario from public.auditoria a
                     where a.tabela = 'payment_allocations' and a.registro_id = p.id::text and a.acao = 'INSERT' order by a.em limit 1) u on true
  union all
  -- ALTCRED / GRU lançadas
  select d.created_at, d.date, 'ALTCRED',
         case when upper(d.operation) like 'ADIANT%' then 'Adiantamento'
              when upper(d.operation) = 'PAGAMENTO' and coalesce(d.sobra_adiantamento, false) then 'Pagamento + sobra'
              when upper(d.operation) = 'PAGAMENTO' then 'Pagamento' else 'Outros' end,
         d.client, d.command, d.document_number || coalesce(' · ' || nullif(d.document_type, ''), ''),
         round(d.total_value::numeric, 2),
         round(coalesce(ap.usado, 0)::numeric, 2), round((d.total_value - coalesce(ap.usado, 0))::numeric, 2),
         u.usuario, d.id::text, 'received_documents'
  from public.received_documents d
  left join lateral (select sum(p.amount) as usado from public.payment_allocations p where p.document_id = d.id) ap on true
  left join lateral (select a.usuario_email as usuario from public.auditoria a
                     where a.tabela = 'received_documents' and a.registro_id = d.id::text and a.acao = 'INSERT' order by a.em limit 1) u on true
  union all
  -- contestações
  select c.created_at, c.aberta_em, 'CONTESTACAO', initcap(lower(coalesce(c.status, ''))), i.client, i.command,
         coalesce(c.numero_fatura, i.invoice_number) || coalesce(' · ' || nullif(c.origem, ''), ''),
         round((i.value + coalesce(i.adjustment_addition, 0) - coalesce(i.adjustment_deduction, 0))::numeric, 2),
         null::numeric, null::numeric, coalesce(c.aberta_por, u.usuario), c.id::text, 'contestacoes'
  from public.contestacoes c
  left join public.invoices i on i.id = c.invoice_id
  left join lateral (select a.usuario_email as usuario from public.auditoria a
                     where a.tabela = 'contestacoes' and a.registro_id = c.id::text and a.acao = 'INSERT' order by a.em limit 1) u on true
  union all
  -- cadastros (OM e comandos)
  select o.created_at, o.created_at::date, 'CADASTRO', 'OM', o.nome, cm.nome,
         'OM ' || o.nome || coalesce(' (' || nullif(o.sigla, '') || ')', ''), null::numeric, null::numeric, null::numeric,
         u.usuario, o.id::text, 'oms'
  from public.oms o
  left join public.comandos cm on cm.id = o.comando_id
  left join lateral (select a.usuario_email as usuario from public.auditoria a
                     where a.tabela = 'oms' and a.registro_id = o.id::text and a.acao = 'INSERT' order by a.em limit 1) u on true
  union all
  select m.created_at, m.created_at::date, 'CADASTRO', 'Comando', null::text, m.nome,
         'Comando ' || m.nome || coalesce(' (' || nullif(m.sigla, '') || ')', ''), null::numeric, null::numeric, null::numeric,
         u.usuario, m.id::text, 'comandos'
  from public.comandos m
  left join lateral (select a.usuario_email as usuario from public.auditoria a
                     where a.tabela = 'comandos' and a.registro_id = m.id::text and a.acao = 'INSERT' order by a.em limit 1) u on true
  union all
  -- devoluções de adiantamento à OM (solicitada → devolvida)
  select dv.created_at, coalesce(dv.devolvida_em, dv.solicitada_em), 'DEVOLUCAO', initcap(lower(dv.status)), d.client, d.command,
         d.document_number || coalesce(' · ' || nullif(dv.documento, ''), ''), round(dv.valor::numeric, 2), null::numeric, null::numeric,
         coalesce(nullif(dv.created_by, ''), u.usuario), dv.id::text, 'devolucoes_adiantamento'
  from public.devolucoes_adiantamento dv
  join public.received_documents d on d.id = dv.document_id
  left join lateral (select a.usuario_email as usuario from public.auditoria a
                     where a.tabela = 'devolucoes_adiantamento' and a.registro_id = dv.id::text and a.acao = 'INSERT' order by a.em limit 1) u on true;

grant select on public.vw_movimentacoes to authenticated;
