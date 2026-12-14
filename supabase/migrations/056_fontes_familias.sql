-- SISCONT - 056: tipos de conta Rancho e Sobras lícitas em fontes_recurso (idempotente)
alter table public.fontes_recurso drop constraint if exists fontes_recurso_familia_check;
alter table public.fontes_recurso add constraint fontes_recurso_familia_check
  check (familia in ('R90116', 'FUNCIONAMENTO', 'RANCHO', 'SOBRAS', 'OUTROS'));
-- classifica o que já existe pela regra automática (só contas ainda em OUTROS)
update public.fontes_recurso set familia = 'RANCHO' where familia = 'OUTROS' and chave like 'B.441.01%';
update public.fontes_recurso set familia = 'SOBRAS' where familia = 'OUTROS' and chave like 'Z.4C3.SL%';
