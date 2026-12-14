-- =====================================================================
-- SISCONT - 055: movimentos_fonte aceita EMPENHO (NE do Tesouro Gerencial)
-- ---------------------------------------------------------------------
-- Idempotente. ENTRADA e SAIDA vêm das ALTCRED do SIPLAD; EMPENHO vem do relatório "Despesas empenhadas" do Tesouro Gerencial
-- (a NE tem o PI de onde saiu o recurso). Uma NE nunca se soma a uma SAIDA: são coisas diferentes (repasse × despesa).
-- =====================================================================
alter table public.movimentos_fonte drop constraint if exists movimentos_fonte_natureza_check;
alter table public.movimentos_fonte add constraint movimentos_fonte_natureza_check check (natureza in ('ENTRADA', 'SAIDA', 'EMPENHO'));
alter table public.movimentos_fonte add column if not exists favorecido text;
