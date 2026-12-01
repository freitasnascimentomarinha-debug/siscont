-- =====================================================================
-- SISCONT - 050: categoria "Rebocadores" no lugar de "Condomínio/diária/viatura"
-- ---------------------------------------------------------------------
-- Idempotente: pode ser executado novamente.
-- A categoria CONDOMINIO deixa de existir como classificação de empenho e de
-- finalidade de ALTCRED: o que era dela e é da Camorim (rebocadores) vira
-- REBOCADORES; o resto (as rubricas numeradas continuam pela rubrica) vira OUTROS.
-- =====================================================================
alter table public.cash_flow_exits drop constraint if exists cash_flow_exits_categoria_ck;
alter table public.cash_flow_exits add constraint cash_flow_exits_categoria_ck
  check (categoria is null or categoria in ('ENERGIA', 'AGUA', 'TELEFONIA', 'CONDOMINIO', 'EXPEDIENTE', 'OUTROS', 'REBOCADORES'));
alter table public.received_documents drop constraint if exists received_documents_finalidade_ck;
alter table public.received_documents add constraint received_documents_finalidade_ck
  check (finalidade is null or finalidade in ('ENERGIA', 'AGUA', 'TELEFONIA', 'CONDOMINIO', 'EXPEDIENTE', 'REBOCADORES'));

update public.cash_flow_exits set categoria = 'REBOCADORES' where categoria = 'CONDOMINIO' and client ilike 'CAMORIM%';
update public.cash_flow_exits set categoria = 'OUTROS' where categoria = 'CONDOMINIO';
update public.received_documents set finalidade = null where finalidade = 'CONDOMINIO';
