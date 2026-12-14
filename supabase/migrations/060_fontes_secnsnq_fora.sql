-- SECNSNQ é OM apoiada pela BNIC: as contas G.484.FC e G.484.MN (despesas dela) saem do controle. Reversível: ativo = true.
update public.fontes_recurso set ativo = false where chave in ('G.484.FC','G.484.MN');
