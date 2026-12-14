-- E.4A2.DV (despesas variadas da SECNSNQ) e U.499.DV (obra e armários para a SECNSNQ): OM apoiada, saem do controle. Reversível: ativo = true.
update public.fontes_recurso set ativo = false where chave in ('E.4A2.DV','U.499.DV');
