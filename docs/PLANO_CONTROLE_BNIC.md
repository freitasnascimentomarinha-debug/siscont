# Plano de trabalho — controle total do que entra e sai da BNIC

> RASCUNHO para validação. Nada foi alterado no sistema; só este documento.

## 1. Como entendi o funcionamento

A BNIC é ao mesmo tempo **emissora/cobradora** (arrecada das OM) e **unidade gestora que paga as contas**.
O dinheiro que passa por ela tem origens e donos diferentes:

| Origem do recurso | Exemplo | Para que serve | Hoje no SISCONT |
|---|---|---|---|
| **A. Recursos das OM clientes** (ALTCRED/GRU, R.901.16) | taxa condominial, energia, água, telefonia, rebocadores, expediente | pagar a despesa **daquela** finalidade; não é dinheiro da BNIC | Controlado: recebimentos, baixas de faturas, Fluxo de caixa por categoria/rubrica, tela Gastos da BNIC |
| **B. Recursos de funcionamento vindos de outros PI** (descentralização/ALT de crédito de outros comandos) | custeio da própria BNIC | pagar o funcionamento da BNIC | **Não controlado**: o importador do SIPLAD ignora o que "não credita a BNIC" e o que entra sem fatura cai em "Outros" sem PI |
| **C. Orçamento próprio da BNIC** | PI próprio da UG | completar o que A e B não cobrem | **Não aparece** |

Saídas hoje: notas de empenho (NE) no Fluxo de caixa, com rubrica ou categoria, **sem indicação de qual PI/fonte pagou**.

**O que "sai do bolso da BNIC"** = despesa total da BNIC − o que foi pago com recurso de terceiros (A) e de funcionamento recebido (B).
Inclui: a cota da BNIC no rateio da taxa, a inadimplência das OM que a base cobre, o consumo da própria base e o estouro acima do previsto.

## 2. O que já existe e será reaproveitado
- `received_documents.celulas` já guarda PTRES, FR, ND, PI, UGR, UGE de cada ALTCRED importada do SIPLAD.
- `utils/gastosBNIC.ts` já separa previsto × empenhado × recebido por rubrica, cota BNIC e inadimplência.
- Livro de créditos por OM (`creditos_om`), `finalidade` da ALTCRED, auditoria, Fluxo de caixa por categoria.

## 3. Fases

**Fase 0 — Validar o entendimento (sem código).** Responder as perguntas da seção 4.

**Fase 1 — Cadastro de fontes (PI / PTRES / FR / ND).** Tabela `fontes_recurso` (PI, PTRES, FR, ND, descrição, tipo: TERCEIROS / FUNCIONAMENTO / PRÓPRIO, ativo). Script `054`, idempotente.

**Fase 2 — Entradas com fonte.** Toda entrada (ALTCRED/GRU/outros) passa a ter a fonte: lida automaticamente das células de crédito quando houver; escolhida no lançamento manual. Importar do PDF do SIPLAD também o que hoje é ignorado, quando for recurso de funcionamento recebido, com opção de "não é da BNIC".

**Fase 3 — Saídas com fonte pagadora.** Cada empenho/pagamento recebe o PI/ND pelo qual saiu. Ligação com a rubrica/categoria que já existe. Empenho misto: dividir em partes por fonte.

**Fase 4 — Razão da BNIC (tela e relatório).**
- Por fonte e por mês/exercício: entrou, saiu, saldo.
- **Custo líquido da BNIC** = saídas − recursos de terceiros aplicados, aberto em: cota no rateio, inadimplência, consumo próprio, estouro, funcionamento sem cobertura.
- Quadro "recurso de terceiros usado em outra finalidade" (alerta) e "recurso recebido sem despesa".
- PDF e Excel no mesmo padrão dos demais relatórios.

**Fase 5 — Conferências e alertas.** Empenho sem fonte; saldo negativo por fonte; ALTCRED sem destino; diferença entre o que o SIPLAD mostra e o que o SISCONT soma. Entrada em Pontos de Atenção.

**Fase 6 — Carga inicial e histórico.** Classificar o que já existe (exercício corrente primeiro), com tela de "classificar em lote" e trilha na auditoria.

**Fase 7 — Testes e publicação.** Testes unitários das regras, e2e das telas, conforme o CLAUDE.md.

## 4. Perguntas que preciso que você responda
1. Quais são os "outros PI" e de onde vêm (comandos/setores)? Chegam por ALTCRED no SIPLAD, descentralização (NC/TED) ou outro caminho?
2. Para as saídas: de onde sai a informação de PI/ND do empenho — digitada no Fluxo de caixa, ou existe extrato do SIAFI/Tesouro Gerencial que possamos importar?
3. "O que sai do bolso" deve contar quais itens? (cota da BNIC na taxa; inadimplência; consumo da base; estouro de rubrica; funcionamento sem recurso recebido) — algum fica de fora?
4. O recurso de funcionamento (B) tem destino fixo (tipo de despesa) ou cobre qualquer despesa da BNIC?
5. A visão é por exercício, por mês ou ambos? Precisa de comparar com exercícios anteriores?
6. Sobra de recurso de terceiros: fica parada na BNIC, é devolvida ou vira adiantamento (como já funciona)?
