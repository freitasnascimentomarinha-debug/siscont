-- SISCONT - 057: tipo de conta "Manutenção (MN)" em fontes_recurso (idempotente)
alter table public.fontes_recurso drop constraint if exists fontes_recurso_familia_check;
alter table public.fontes_recurso add constraint fontes_recurso_familia_check
  check (familia in ('R90116', 'FUNCIONAMENTO', 'MANUTENCAO', 'RANCHO', 'SOBRAS', 'OUTROS'));
update public.fontes_recurso set familia = 'MANUTENCAO' where familia in ('OUTROS', 'FUNCIONAMENTO') and chave ~ '^[A-Z0-9]\.[A-Z0-9]{3}\.MN$';
