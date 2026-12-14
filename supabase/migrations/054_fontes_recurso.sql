-- =====================================================================
-- SISCONT - 054: fontes de recurso (funcionamento e outros PI) da BNIC
-- ---------------------------------------------------------------------
-- Idempotente. Não altera faturas, ALTCRED nem o Fluxo de caixa do 901.16.
-- fontes_recurso: uma conta por PI (três primeiras partes do PI: B.4D0.FC, B.441.01...) com a descrição dada pelo usuário.
-- movimentos_fonte: entradas e saídas dessas contas, lidas das ALTCRED do SIPLAD (célula de crédito/débito com UGR e UGE 40015).
-- O 901.16 (PI R.901.16...) continua só em received_documents; aqui ficam as demais famílias.
-- =====================================================================
create table if not exists public.fontes_recurso (
  chave text primary key,
  familia text not null check (familia in ('R90116', 'FUNCIONAMENTO', 'OUTROS')),
  descricao text,
  ativo boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.movimentos_fonte (
  id uuid primary key default gen_random_uuid(),
  numero text not null,
  natureza text not null check (natureza in ('ENTRADA', 'SAIDA')),
  fonte_chave text not null references public.fontes_recurso (chave) on update cascade,
  pi text,
  ptres text,
  fr text,
  nd text,
  valor numeric(14, 2) not null check (valor <> 0),
  data date,
  ug_contraparte text,
  situacao_siplad text,
  tipo_alteracao text,
  observacao text,
  criado_por text,
  created_at timestamptz not null default now(),
  unique (numero, natureza, fonte_chave)
);
create index if not exists movimentos_fonte_fonte_idx on public.movimentos_fonte (fonte_chave, data);

alter table public.fontes_recurso enable row level security;
alter table public.movimentos_fonte enable row level security;
do $$
declare t text;
begin
  foreach t in array array['fontes_recurso', 'movimentos_fonte'] loop
    execute format('drop policy if exists %1$s_select on public.%1$s', t);
    execute format('drop policy if exists %1$s_insert on public.%1$s', t);
    execute format('drop policy if exists %1$s_update on public.%1$s', t);
    execute format('drop policy if exists %1$s_delete on public.%1$s', t);
    execute format('create policy %1$s_select on public.%1$s for select to authenticated using (public.is_active_user())', t);
    execute format('create policy %1$s_insert on public.%1$s for insert to authenticated with check (public.can_write())', t);
    execute format('create policy %1$s_update on public.%1$s for update to authenticated using (public.can_write()) with check (public.can_write())', t);
    execute format('create policy %1$s_delete on public.%1$s for delete to authenticated using (public.can_write())', t);
  end loop;
end $$;

-- a conta 901.16 sempre existe
insert into public.fontes_recurso (chave, familia, descricao) values ('R.901.16', 'R90116', 'Recursos das OM (ALTCRED em Créditos recebidos)')
on conflict (chave) do nothing;

-- trilha de auditoria (quem lançou ou mudou o quê)
do $$
declare t text;
begin
  foreach t in array array['fontes_recurso', 'movimentos_fonte'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_auditoria', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.registrar_auditoria()', t || '_auditoria', t);
  end loop;
end $$;
