-- =====================================================================
-- SISCONT - 053: histórico das simulações da taxa condominial
-- ---------------------------------------------------------------------
-- Idempotente. Guarda o "original" da proposta (foto antes de aplicar cenários), quando e por quem
-- cada cenário foi aplicado e o estado anterior, para poder desfazer a aplicação.
-- =====================================================================
alter table public.simulacoes_tc add column if not exists tipo text not null default 'CENARIO';
alter table public.simulacoes_tc add column if not exists aplicado_em timestamptz;
alter table public.simulacoes_tc add column if not exists aplicado_por text;
alter table public.simulacoes_tc add column if not exists antes_valores jsonb;
alter table public.simulacoes_tc add column if not exists antes_lotacoes jsonb;
alter table public.simulacoes_tc add column if not exists antes_modos jsonb;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'simulacoes_tc_tipo_ck') then
    alter table public.simulacoes_tc add constraint simulacoes_tc_tipo_ck check (tipo in ('CENARIO', 'ORIGINAL'));
  end if;
end $$;
