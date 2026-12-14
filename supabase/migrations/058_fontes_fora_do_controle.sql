-- Contas de programas de terceiros que a UG da BNIC apenas executa (empenha) com crédito de outra organização
-- (manutenção de submarinos pela ICN, despesas administrativas da DGMM/COMOPNAV): não são da BNIC e saem do controle.
-- É só marcar ativo = false (reversível pela tela Outras fontes de recurso); nenhum movimento é apagado.
update public.fontes_recurso set ativo = false
where chave in ('P.3DR.RI','P.3DR.HU','P.3X4.HU','P.3X4.RI','P.3X2.TK','M.120.AC','P.4CC.EB','P.4CC.ZZ','K.412.DV','X.488.MM');
