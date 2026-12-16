-- Áreas do CNIC e edifícios das OM, conforme a planilha da proposta (aba Matriz_NOVO).
-- Idempotente: a área é sempre a da planilha; o edifício só é preenchido onde está vazio.
-- Áreas: 1 parte baixa interna · 2 parte alta · 3 parte baixa externa · 4 Ilha Fiscal · 5 CIAW (fora do CNIC)
update public.oms set area_cnic = 1 where codigo in ('41000','40015','11101','44021','40030','40002','40005','40031');
update public.oms set area_cnic = 2 where codigo in ('31050','65730','65701','81940');
update public.oms set area_cnic = 3 where codigo in ('18000','23000','49001','71000','20300','79000','10200','73200','44000','10300')
  and nome not ilike '%ILHA FISCAL%';
update public.oms set area_cnic = 3 where codigo = '81100' and nome ilike 'Comando do Grupamento%';
update public.oms set area_cnic = 4 where codigo = '79000' and nome ilike '%ILHA FISCAL%';
update public.oms set area_cnic = 5, fora_da_ilha = true where codigo = '62200';

with ed(codigo, nome_like, edificio) as (values
  ('11101', '%', 'Ed.8'), ('44021', '%', 'Ed.7 e Ed.26'), ('40002', '%', 'Ed.26 – 3º e 4º andar'), ('40005', '%', 'Ed.8 – 2º andar e Ed.16'),
  ('18000', '%', 'Ed.23'), ('23000', '%', 'Ed.23'), ('81100', 'Comando do Grupamento%', 'Ed.22'), ('49001', '%', 'Ed.23 – 3º andar'),
  ('71000', '%', 'Ed.Gastão Motta – Ed.28'), ('20300', '%', '2º andar Ed.23'), ('10200', '%', 'Ed.39'), ('73200', '%', 'Ed.23 – 4º andar'),
  ('44000', '%', 'Ed.7A'), ('10300', '%', 'Ed.23'))
update public.oms o set edificio = ed.edificio
from ed where o.codigo = ed.codigo and o.nome ilike ed.nome_like and coalesce(o.edificio, '') = '';
