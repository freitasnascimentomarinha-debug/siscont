-- Mais contas que não são da BNIC (ICN/submarinos, diárias e cursos de OM apoiadas, escola técnica): saem do controle.
-- G.471.FC (energia e água do CNIC) é da BNIC e continua no controle. Reversível: ativo = true.
update public.fontes_recurso set ativo = false
where chave in ('M.119.AC','P.3MG.NE','P.3X2.TO','E.4A2.DP','K.412.DP','S.456.03','S.409.RN','K.407.01','K.407.02','U.3Y0.MG','R.901.13');
