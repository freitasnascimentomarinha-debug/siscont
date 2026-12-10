-- =====================================================================
-- SISCONT - 052: cenários de simulação da taxa condominial
-- ---------------------------------------------------------------------
-- Idempotente. Guarda só o que foi mudado na simulação (valores de rubricas e lotação);
-- não altera a proposta, não aprova e não publica nada.
-- =====================================================================
create table if not exists public.simulacoes_tc (
  id uuid primary key default gen_random_uuid(),
  ano integer not null,
  nome text not null check (length(btrim(nome)) > 0),
  valores jsonb not null default '{}'::jsonb,
  lotacoes jsonb not null default '{}'::jsonb,
  reajuste text,
  criado_por text,
  created_at timestamptz not null default now()
);
create index if not exists simulacoes_tc_ano_idx on public.simulacoes_tc (ano, created_at);
alter table public.simulacoes_tc enable row level security;
drop policy if exists simulacoes_tc_select on public.simulacoes_tc;
drop policy if exists simulacoes_tc_insert on public.simulacoes_tc;
drop policy if exists simulacoes_tc_update on public.simulacoes_tc;
drop policy if exists simulacoes_tc_delete on public.simulacoes_tc;
create policy simulacoes_tc_select on public.simulacoes_tc for select to authenticated using (public.is_active_user());
create policy simulacoes_tc_insert on public.simulacoes_tc for insert to authenticated with check (public.can_write());
create policy simulacoes_tc_update on public.simulacoes_tc for update to authenticated using (public.can_write()) with check (public.can_write());
create policy simulacoes_tc_delete on public.simulacoes_tc for delete to authenticated using (public.can_write());
