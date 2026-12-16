-- Saldos de adiantamento de 2025 que só existiam na "Planilha de Adiantamento" (ODS DGDNTM e DGMM).
-- O valor lançado é o SALDO em aberto na planilha (as baixas anteriores já foram feitas nela). Idempotente pelo número do documento.
-- Não importados: R.2025.AC.01407 (CMS) — vale o R.2026.AC.01407 que já está no sistema; saldos de 2023/2024 (R$ 192,81 e R$ 18,34).
insert into public.received_documents
  (ug, sector, command, client, document_number, document_type, total_value, date, operation, observation, comando_id, origem, exercicio, data_criacao, situacao_siplad, ug_cliente, valor_original, valor_estornado, om_id, tipo_alteracao)
select v.ug, v.sector, v.command, v.client, v.document_number, 'ALTCRED', v.saldo, v.date::date, 'ADIANTAMENTO',
       v.observation, o.comando_id, 'Planilha de Adiantamento (saldo de 2025)', 2025, v.date::date, 'Processada', v.ug_cliente, v.saldo, 0, o.id, 'Adiantamento'
from (values
  ('23000', 'DGDNTM', '23000 - Centro de Análises de Sistemas Navais', 'Centro de Análises de Sistemas Navais', '2025NC093251', 283907.75::numeric, '2025-11-25', '23000 - CASNAV',
   'Saldo de adiantamento de 2025 importado da Planilha de Adiantamento (NC; valor original R$ 499.887,84; as baixas anteriores já estavam na planilha).'),
  ('23000', 'DGDNTM', '23000 - Centro de Análises de Sistemas Navais', 'Centro de Análises de Sistemas Navais', '2025NC031072', 225712.16::numeric, '2025-11-25', '23000 - CASNAV',
   'Saldo de adiantamento de 2025 importado da Planilha de Adiantamento (NC; sem baixas na planilha).'),
  ('40031', 'DGMM', 'Escola Técnica do Arsenal de Marinha', 'Escola Técnica do Arsenal de Marinha', 'Z4C3.2025.AC.11326', 54795.17::numeric, '2025-11-27', '40031 - ETAM',
   'Saldo de adiantamento de 2025 importado da Planilha de Adiantamento (valor original R$ 150.000,00; as baixas anteriores já estavam na planilha).')
) as v(ug, sector, command, client, document_number, saldo, date, ug_cliente, observation)
join public.oms o on o.codigo = v.ug and o.ativo
where not exists (select 1 from public.received_documents d where d.document_number = v.document_number);
