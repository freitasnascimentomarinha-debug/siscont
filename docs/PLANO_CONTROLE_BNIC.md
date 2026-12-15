# Plano de trabalho — controle total do que entra e sai da BNIC

> RASCUNHO v2 (com as respostas do usuário). Nada foi alterado no sistema; só este documento.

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

## 2-B. Regra central (confirmada pelo usuário): dois livros com o mesmo dinheiro

O recurso é **um só** (conta R.901.16): tudo que entra paga as despesas da BNIC, qualquer que seja a OM que mandou. A **fatura não é o dinheiro**: é o controle de **quem pagou e quem está devendo** a parte de cada OM nas contas que a BNIC já paga/recolhe.

| Livro | Pergunta que responde | Itens |
|---|---|---|
| **1. Caixa (real)** | O que entrou e o que saiu de verdade? | Entradas ALTCRED/GRU (qualquer finalidade, inclusive adiantamento e funcionamento de outros PI) e saídas (empenhos/pagamentos) |
| **2. Controle (faturas)** | Quem pagou, quem deve, quem tem crédito? | Faturas emitidas, baixas, **adiantamentos** (OM sem fatura em aberto que mandou recurso) e créditos de acerto |

Consequência: **adiantamento é dinheiro já gasto** (entra no caixa e paga despesa), mas continua registrado como **crédito da OM** para abater faturas futuras. Ou seja, a BNIC "empresta" o caixa dela para cobrir a diferença até a OM ser faturada.

**O que sai do bolso da BNIC** (a medir, por mês e por exercício):
- *Resultado de caixa* = entradas − saídas (negativo = a BNIC bancou com recurso próprio/funcionamento).
- *Obrigações com as OM* = adiantamentos + créditos ainda não abatidos (recurso que já foi gasto mas pertence a OM).
- *A receber das OM* = faturas em aberto (inadimplência que a base cobre).
- **Custo líquido da BNIC** = despesas totais − recursos recebidos de terceiros + obrigações com as OM (adiantamentos usados) − a receber quando virar pagamento. Itens que contam por enquanto: cota da BNIC no rateio, inadimplência, consumo da base, estouro de rubrica, funcionamento sem recurso recebido.

Respostas já dadas: outros PI = por ALTCRED por enquanto (origens ainda sendo descobertas); origem do PI/ND do empenho = ainda a definir; recurso B = despesa de funcionamento; visão por mês e por exercício; sobra de recurso é usada para pagar despesas.

## 2-C. Decisão do usuário: o 901.16 fica separado dos outros PI

O caixa é dividido em **contas separadas por fonte**, sem misturar saldos:

| Conta | O que entra | O que sai | Observação |
|---|---|---|---|
| **901.16** (recursos das OM) | ALTCRED/GRU de taxa, serviços e adiantamentos das OM | Despesas pagas com esse recurso (as rubricas e categorias de hoje) | É a conta que o sistema já controla (Fluxo de caixa, Gastos da BNIC). Continua como está. |
| **Cada outro PI** (funcionamento etc.) | ALTCRED vinda de outros PI | Despesas de funcionamento da BNIC | Uma conta por PI, cada uma com o seu saldo. |

Regras que decorrem disso:
- Saldo de uma conta **nunca cobre** a outra automaticamente. Se uma despesa que é da conta 901.16 sair de outro PI (ou o contrário), isso aparece como **transferência entre fontes**, não some no total.
- **O que sai do bolso da BNIC** = tudo que a BNIC pagou **com os outros PI** (ou com a conta 901.16 acima do que as OM mandaram) para cobrir despesa que era das OM: cota da BNIC, inadimplência, consumo da base e estouro de rubrica, mais o funcionamento sem recurso recebido.
- Os relatórios têm sempre dois blocos: **901.16** e **Outros PI** (por PI), e um quadro-resumo que mostra a ligação entre eles.
- A separação vale nas entradas (ALTCRED) e nas saídas (empenho precisa dizer em qual conta saiu: o PI/ND). Sem a fonte informada, o empenho fica em "sem fonte" até ser classificado, e o sistema assume 901.16 só se você mandar.

## 2-D. GRU fica fora das contas (decisão do usuário)

A GRU **não é recurso que entra de fato** no caixa da BNIC (o usuário ainda vai explicar como é o recebimento). Portanto:
- Não soma no 901.16 nem em nenhum outro PI; não entra em "resultado de caixa" nem em "custo líquido".
- Segue como hoje: registrada à parte (página Extra-Marinha), sem criar saldo.
- No Razão da BNIC aparece só como quadro **informativo** ("GRU recebidas, fora do caixa"), para não se perder.
- Pergunta aberta: como a GRU chega à BNIC (pagamento direto ao Tesouro? vira crédito depois? paga fatura?) — decidir quando o usuário explicar.

## 2-E. O que os dados reais mostram (levantamento de 14/12/2026)

**Como ler o PI.** No SIPLAD aparece com pontos (`R.901.16.0.0.1.B4`, `G.424.FC.N.0.1.B4`); no SIAFI vem junto (`G424FCA01B4`, `B4D0FC402DD`, `G471FC101L0`). **"FC" = funcionamento** (confirmado pelo usuário). Os dois últimos caracteres (B4, L0, DD...) acompanham o PTRES (B4 = 174672, L0 = 236885, DD = 174713).

**Mesma dotação, dois PI.** O mesmo PTRES e a mesma fonte aparecem com PI diferentes: `R.901.16...B4` (recurso das OM) e `G424FCA01B4` (funcionamento), ambos no PTRES 174672. Então **PTRES e fonte não separam as contas; o PI separa.**

**Regra de classificação (proposta):**
| PI | Conta |
|---|---|
| começa com `R.901.16` | **901.16** (recursos das OM) |
| tem `FC` (G.424.FC..., B4D0FC..., G471FC...) | **Funcionamento**, uma conta por PI |
| qualquer outro (ex.: `R.901.51`) | **A classificar** (usuário decide) |

**ALTCRED recebidas em 2026 (créditos, por PI):** praticamente tudo é 901.16 (dezenas de PI, mesma família R.901.16, com mudança de fonte 1050000144 → 3050000144 a partir de 22/10). Fora do 901.16, só duas:
- `G.424.FC.N.0.1.B4`: R$ 63.378,68, 1 ALTCRED (16/11), PTRES 174672, FR 3050000144, ND 339030.
- `R.901.51.0.0.1.B4`: R$ 3.396,92, 1 ALTCRED (09/12), PTRES 174672, FR 3050000144, ND 339039. **Precisa ser classificada.**

**Empenhos vistos no SIAFI (UG 740015, favorecida Águas do Rio 4 SPE S.A., ND 339039), todos pagos com PI de funcionamento e ainda não lançados no SISCONT (último empenho lá é de 30/11):**
| NE | Valor | PTRES | Fonte | PI |
|---|---|---|---|---|
| 2026NE001538 | 150.000,00 | 174713 | 1000000000 | B4D0FC402DD |
| 2026NE001545 | 251.557,04 | 174672 | 3050000144 | G424FCA01B4 |
| 2026NE001555 | 600.158,50 | 236885 | 3050000144 | G471FC101L0 |

Lacuna: B4D0FC402DD e G471FC101L0 pagaram empenho, mas **não há ALTCRED deles** no SISCONT. O recurso de funcionamento está chegando por outro caminho (ou é ignorado pelo importador do PDF). A tela do Razão deve mostrar exatamente isso: empenho em PI de funcionamento sem entrada correspondente.

**Consequência:** a água (categoria ÁGUA) pode ser paga com 901.16 **ou** com PI de funcionamento; só o PI diz de onde saiu. Sem o PI no empenho, o custo da BNIC fica invisível.

## 2-F. Decisões de 14/12/2026 sobre os PI encontrados

- **`R.901.51` não é da BNIC.** É a ALTCRED R.2026.AC.04168 (R$ 3.396,92, 09/12), da SecNSNQ (UG 18000): "Atender despesas de RETELMA da SecNSNQ". É dinheiro de terceiro para pagar despesa dele. Fica numa conta própria **"Terceiros — outros PI"**, fora do 901.16, fora do funcionamento e **fora do custo da BNIC**. Regra: PI começando por `R.901` que não seja `R.901.16` cai nessa conta, para o usuário confirmar.
- **Funcionamento chega por ALTCRED, por enquanto.** Novos caminhos (NC, TED) serão acrescentados quando descobertos; o cadastro de fontes tem de aceitar um tipo novo sem mudar o sistema.
- **A verificar:** por que não há ALTCRED dos PI `B4D0FC402DD` e `G471FC101L0` (empenhos de 01 e 02/12 já existem no SIAFI). Hipótese: as ALTCRED de funcionamento não foram importadas do SIPLAD ou foram ignoradas pelo filtro "não credita a BNIC". Conferir com o PDF atual do SIPLAD.

## 2-G. REGRA DAS CÉLULAS (do usuário) — corrige o que está acima

Cada ALTCRED tem uma **Célula de Débito (CDD)** (de onde sai) e uma **Célula de Crédito (CDC)** (para onde vai). Só é da BNIC o que envolve a **UGR 40015 e a UGE 40015**:

| Situação | Como o sistema classifica |
|---|---|
| **CDC** com UGR 40015 e UGE 40015 | **ENTRADA** da BNIC, na conta do PI da CDC |
| **CDD** com UGR 40015 e UGE 40015 e a CDC em outra UG | **SAÍDA** (repasse da BNIC) |
| CDD e CDC ambas da BNIC (UGR/UGE 40015) | **Remanejamento interno** (ex.: troca de ND): não é entrada nem saída, líquido zero |
| Nenhuma célula da BNIC | Não é da BNIC: ignorar |

**Correções ao levantamento anterior (conferido nas células reais):**
1. A ALTCRED `G424.2026.AC.00552` (R$ 63.378,68), PI `G.424.FC.N.0.1.B4`, **não é funcionamento recebido**: débito e crédito são da BNIC, mesmo PI, só muda a ND (339039 → 339030). É remanejamento interno.
2. A `R.2026.AC.04168` (R$ 3.396,92), PI `R.901.51`, **não é entrada**: o débito é do 901.16 da BNIC e o crédito vai para o Com1ºDN (UG 81000). É **saída (repasse)** e o sistema já a cadastra assim (operação SAIDA). Não precisa de conta "Terceiros – outros PI".
3. Nas 380+ ALTCRED de recurso das OM, a CDD é o PI **de funcionamento da OM pagadora** (ex.: `G.424.FC.C.0.1.B4`, UGE CLogMat) e a CDC é o `R.901.16...` da BNIC. O "FC" que aparece nessas ALTCRED é da **origem**, não da BNIC.
4. Consequência: **nas ALTCRED hoje cadastradas não existe nenhuma entrada de funcionamento da BNIC** (CDC da BNIC com PI `FC`). O funcionamento (`B4D0FC402DD`, `G471FC101L0`...) chega por outro caminho ou ainda não foi importado do SIPLAD. Falta descobrir (ver 2-F).

Totais de 2026 pela regra (créditos da BNIC no 901.16): R$ 41,82 milhões em 380 documentos (+ 2 docs de R$ 1.182,01 com UGR da BNIC mas UGE outra, a conferir).

**Mudança no sistema decorrente:** a classificação de cada ALTCRED passa a ser calculada pelas células (função pura, testada), com UGR e UGE comparadas pelo código (`40015 - BNIC` → 40015), e o resultado fica visível na tela de Recebimentos como etiqueta (Entrada 901.16 / Entrada funcionamento / Saída / Remanejamento).

## 2-H. PDF completo do SIPLAD (14/12/2026, 706 páginas, 653 solicitações) lido pela regra das células

Só ALTCRED **Processadas**, só entradas (CDC com UGR e UGE 40015, e a CDD em outra UG; remanejamento interno fora). Conferência: o 901.16 do PDF (381 docs, R$ 41.855.537,61) bate com o que já está no SISCONT (380 docs, R$ 41.823.821,19; falta 1 documento recente).

| Conta | Docs | Valor 2026 | Está no SISCONT? |
|---|---|---|---|
| **901.16** | 381 | 41.855.537,61 | Sim |
| **Funcionamento (FC)**: `B.4D0.FC…DD` (PTRES 174713, FR 1000000000), vindo de UG 40001/40000 | 11 | 6.275.000,00 | **Não** |
| **Funcionamento (FC)**: `G.424.FC.N…B4` (PTRES 174672), vindo de UG 40001 | 12 | 3.160.718,62 | **Não** (só um remanejamento interno) |
| **Funcionamento (FC)**: `G.471.FC…L0` (PTRES 236885) | 1 | 1.200.494,92, Não processada | Não |
| **Outros PI**, nem 901.16 nem FC: `B.441` 9,27 mi; `Y.167…PZ` 2,28 mi; `Z.4C3` 1,39 mi; `U.499` 0,6 mi; `E.4A2` 0,58 mi; `B.440`, `B.422`, `B.403`, `B.417`, `K.412`, `G.424…` (soma menor) | ~100 | ~R$ 14,8 milhões | **Não** |

Total de **funcionamento recebido processado: R$ 9.435.718,62** (23 documentos). Foi o que faltava para explicar os empenhos de água de dezembro pagos com `B4D0FC402DD` e `G471FC101L0`.

**Atenção:** a leitura rápida do texto do PDF (fora do importador do sistema) deixa UGE em branco quando a célula quebra em duas linhas; os números acima precisam ser repetidos pelo importador do SISCONT antes de virar regra.

**Pergunta ao usuário:** o que são os "outros PI" (`B.441`, `Y.167`, `Z.4C3`, `E.4A2`, `U.499`...)? São créditos para a BNIC executar (descentralização de programas/projetos) e devem ter conta própria; entram nesta mesma regra de células.

## 2-I. Segundo PDF do SIPLAD (187 solicitações): saídas e remanejamentos

Complemento do PDF anterior: aqui estão as ALTCRED em que a CDD é da BNIC. Resultado, só **Processadas**:

| Tipo | Docs | Valor | Está no SISCONT? |
|---|---|---|---|
| **SAÍDA** com débito no **901.16** (repasse a outra UG) | 30 | **R$ 7.975.876,13** | **Não** (o sistema só tem 1 saída) |
| SAÍDA com débito em outros PI (Z.4C3 701 mil, Y.167 118 mil, B.403 73 mil, B.422 50 mil, FC 42 mil...) | 39 | R$ 988.402,67 | Não |
| **Total de saídas processadas** | 69 | **R$ 8.964.278,80** | Só R$ 3.396,92 |
| Remanejamento interno (débito e crédito da BNIC) | 89 | R$ 5.555.796,12 | Não (e não deve entrar: líquido zero) |

Principais destinos das saídas: UG 41000 (4 docs, R$ 5.971.845,35), UG 91010 (R$ 733.151,00), UG 71300, 71600, 79000 e 40005. Há ainda saídas em estado "Não processada" (13) e "Devolvido à origem" (7), que **não contam**.

**Efeito no caixa do 901.16:** as entradas processadas de 2026 batem com o sistema (R$ 41,86 milhões), mas as saídas por repasse (R$ 7,98 milhões) **não estão lançadas**. Sem elas, o caixa do 901.16 aparece R$ 7,98 milhões maior que o real.

**Ressalva:** leitura direta do texto do PDF; confirmar pelo importador antes de gravar.

## 2-J. Decisão do usuário: os outros PI são "outra coisa", não funcionamento

`B.441`, `Y.167`, `Z.4C3`, `E.4A2`, `U.499` (e os menores `B.440`, `B.422`, `B.403`, `B.417`, `K.412`) **não são funcionamento**. Ficam em uma terceira família de contas:

| Família | Regra pelo PI | Conta |
|---|---|---|
| **901.16** | começa com `R.901.16` | Recursos das OM (já existe) |
| **Funcionamento** | tem `.FC.` | Uma conta por PI (`B.4D0.FC`, `G.424.FC`, `G.471.FC`) |
| **Outros (a nomear)** | qualquer outro PI | **Uma conta por PI, com nome dado pelo usuário** (ex.: "B.441 — ..."), sem somar com as demais |

Regras:
- Cada PI da família "Outros" entra pelo mesmo critério das células (CDC da BNIC = entrada; CDD da BNIC = saída; os dois = remanejamento).
- Esses valores **nunca** entram no 901.16 nem no funcionamento, e **não entram no "sai do bolso"** enquanto o usuário não disser a que se destinam. Aparecem em quadro próprio ("Outros recursos recebidos, por PI") com entrou, saiu e saldo.
- Tela de cadastro de fontes com a coluna "Descrição" para o usuário registrar o que é cada PI quando descobrir.
- Valores já lidos (2026, processadas, fora remanejamento): B.441 R$ 9,27 mi; Y.167 R$ 2,28 mi; Z.4C3 R$ 1,39 mi; U.499 R$ 0,6 mi; E.4A2 R$ 0,58 mi; demais pequenos. Z.4C3 e Y.167 também têm saídas (R$ 701 mil e R$ 118 mil).

## 2-K. Saídas por ALTCRED × NE (corrigido pelo usuário)

**As saídas do PDF NÃO foram lançadas como NE.** A informação anterior ("algumas já foram lançadas como NE") estava errada. Portanto não há sobreposição: as 69 saídas processadas (R$ 8.964.278,80) são **repasses** que ainda não estão em lugar nenhum do SISCONT (só R$ 3.396,92 está) e entram todas como saída da conta de origem. Os 4 valores iguais a empenhos encontrados por acaso (R$ 20.000,00, R$ 15.000,00, R$ 6.800,00) são coincidência.

Salvaguarda mantida, de custo baixo: o importador só avisa quando uma saída tem valor igual ao de uma NE do mesmo período, sem vincular nem descontar nada sozinho.

## 2-L. Relatório "Despesas empenhadas" do Tesouro Gerencial (xlsx do usuário, 2026)

Planilha com uma aba por mês (jan a dez/2026), NE com **PI**, **descrição do PI**, favorecido, valor e saldo. As abas repetem as NE com saldo ainda a liquidar; sem repetição são **1.353 NE, R$ 91,63 milhões**. É a fonte do PI de cada empenho (resposta à pergunta 2 do plano).

| Conta | NE | Valor | No SISCONT? |
|---|---|---|---|
| 901.16 (`R901…`) | 261 | R$ 33,84 mi | Sim (o Fluxo de caixa tem ~253 NE: só as do 901.16) |
| **Fora do 901.16** (funcionamento e outros) | **1.092** | **R$ 57,79 mi** | **Não** |

A descrição do PI identifica os "outros" PI: `B441…DD` = alimentação de militares em rancho (361 NE, R$ 11,09 mi); `P3DR…PX` docagem de rotina (R$ 10,95 mi); `P3X4…PX` manutenção do submarino (R$ 7,02 mi); `Y167…PZ` Protamandaré; `M120…GI` atividades complementares; `K412…B4` Diretoria Industrial da Marinha; `E4A2…B4` despesas administrativas das OMSCM apoiadas; `U499…68` tecnologia; `Z4C3…B4` sobras de licitações. Funcionamento: `B4D0…DD` "ODS DGMM" (NE R$ 6,29 mi × entradas R$ 6,275 mi), `G424…B4` "Funcionamento e manutenção - DGMM" (R$ 4,06 mi), `G471…L0` COMOPNAV.
As NE 1538, 1545 e 1555 (água) aparecem com os PI `B4D0FC402DD`, `G424FCA01B4` e `G471FC101L0`, como no SIAFI.

**Efeito no plano:** o SISCONT passa a importar essa planilha como movimento `EMPENHO` da conta do PI (script 055), preenchendo a descrição da conta com a descrição do PI da planilha. Empenho nunca se soma a repasse (ALTCRED de saída): são lançamentos diferentes.

## 3. Fases

**Fase 0 — Validar o entendimento (sem código).** Responder as perguntas da seção 4.

**Fase 1 — Cadastro de fontes (PI / PTRES / FR / ND).** Tabela `fontes_recurso` (PI, PTRES, FR, ND, descrição, tipo: **901.16** / FUNCIONAMENTO / PRÓPRIO, ativo). O 901.16 é uma fonte própria e fixa; as demais são cadastradas. Script `054`, idempotente.

**Fase 2 — Entradas com fonte.** Toda entrada (ALTCRED/GRU/outros) passa a ter a fonte: lida automaticamente das células de crédito quando houver; escolhida no lançamento manual. Importar do PDF do SIPLAD também o que hoje é ignorado, quando for recurso de funcionamento recebido, com opção de "não é da BNIC".

**Fase 3 — Saídas com fonte pagadora.** O PI/PTRES/FR/ND do empenho pode ser lido da tela *Consultar Nota de Empenho - CONNE* do SIAFI (importar por PDF/print ou colar o texto, com o número da NE no formato 740015000012026NE001538), em vez de digitar. Cada empenho/pagamento recebe o PI/ND pelo qual saiu. Ligação com a rubrica/categoria que já existe. Empenho misto: dividir em partes por fonte.

**Fase 4 — Razão da BNIC (tela e relatório).**
- Por fonte e por mês/exercício: entrou, saiu, saldo.
- **Custo líquido da BNIC** = saídas − recursos de terceiros aplicados, aberto em: cota no rateio, inadimplência, consumo próprio, estouro, funcionamento sem cobertura.
- Quadro "recurso de terceiros usado em outra finalidade" (alerta) e "recurso recebido sem despesa".
- PDF e Excel no mesmo padrão dos demais relatórios.

**Fase 5 — Conferências e alertas.** Empenho sem fonte; saldo negativo por fonte; ALTCRED sem destino; diferença entre o que o SIPLAD mostra e o que o SISCONT soma. Entrada em Pontos de Atenção.

**Fase 6 — Carga inicial e histórico.** Classificar o que já existe (exercício corrente primeiro), com tela de "classificar em lote" e trilha na auditoria.

**Fase 7 — Testes e publicação.** Testes unitários das regras, e2e das telas, conforme o CLAUDE.md.

## 4. Ainda em aberto (descobrir durante a Fase 0)
1. Lista dos outros PI e de quem manda cada um (a ser levantada nas ALTCRED já importadas: o sistema pode listar os PI/PTRES/FR/ND distintos das células de crédito para você confirmar).
2. De onde vem o PI/ND dos empenhos (digitar no Fluxo de caixa, ou importar extrato do SIAFI/Tesouro Gerencial).
3. Como tratar um empenho pago com recurso misto.

**Primeiro passo proposto (só leitura, sem mudar nada):** levantar nas ALTCRED já cadastradas todos os PI, PTRES, FR e ND dos créditos recebidos, com valor por mês, e mostrar para você marcar "isso é taxa/serviço de OM" ou "isso é funcionamento". Com isso a Fase 1 sai pronta.


## Andamento

**Fase 1 entregue (14/12/2026):** scripts 054 e 055 aplicados; tela *Outras fontes de recurso* (importa o PDF do SIPLAD e o Excel de NE do Tesouro Gerencial, uma conta por PI, nome editável); etiqueta pelas células em *Créditos recebidos*; ALTCRED de outra conta deixa de entrar no 901.16 pelo importador.

**Conferência com os arquivos reais** (parser do sistema): `B.441.01` (rancho) entrou R$ 9.270.889,88 e foi empenhado R$ 9.270.889,79, saldo R$ 0,09; `Y.167.MT` fecha em R$ 0,00; `B.4D0.FC` entrou R$ 6.275.000,00 × empenhado R$ 6.290.000,00. Contas com empenho e **sem entrada por ALTCRED** (docagem `P.3DR`, `P.3X4`, `M.120`, `P.4CC`, `G.471.FC`...) chegam por outro caminho (provável NC/descentralização): a descobrir.

### Andamento — Fase 2 (custo suportado pela BNIC) entregue
Tela **Custos** (antes "Custo suportado pela BNIC") (menu Contabilidade de custos), com exercício e período mensal e PDF:
- **Composição do custo suportado** (cada item com caixa de seleção; o total soma só os marcados): cota da BNIC no rateio, inadimplência das OM, consumo da base, estouro de rubricas e funcionamento sem recurso recebido (por conta FC: gasto − entrou, nunca negativo).
- **Caixa do 901.16**: entrou (ALTCRED processadas, sem GRU nem pendência) − NE − repasses = resultado; menos o devido às OM = caixa livre.
- **Devido às OM**: adiantamentos com saldo + créditos de acerto. **A receber**: faturas em aberto e a parte vencida.
- Regra em `utils/bolso.ts` (testes em `tests/bolso.test.ts`); cenário e2e "Quanto sai do bolso".
- Os itens podem se sobrepor (ex.: estouro e cota); por isso a seleção é do usuário.

### Andamento — Rancho e Sobras lícitas (script 056)
Tipos de conta fora do 901.16: **Funcionamento** (PI com FC), **Rancho** (B.441.01, "alimentação de militares em rancho"), **Sobras lícitas** (Z.4C3.SL*, "sobras lícitas do município") e **Outros PI**. A classificação é automática pelo PI e pode ser trocada por conta na tela Outras fontes de recurso (B.441.MR* e demais ficam em Outros PI até o usuário decidir). Aba Custo suportado mostra entrou × gasto × saldo por tipo; rancho e sobras ainda não compõem o custo suportado.

### Ajuste de menu
"Custos" e "Outras fontes de recurso" são abas da página Gastos da BNIC (não há mais itens próprios no menu).

### Andamento — importação dos arquivos reais (14/12/2026)
Gravados no banco a partir dos 2 PDFs do SIPLAD e da planilha 00121 do Tesouro Gerencial (tudo menos o que paga fatura, isto é, as entradas do 901.16 ficaram de fora):
- 42 contas em `fontes_recurso` (nome = descrição do PI no Tesouro Gerencial);
- 138 entradas (R$ 26.610.023,27) e 39 repasses (R$ 1.230.949,86) de outros PI, pelas ALTCRED processadas;
- 985 empenhos (R$ 57.785.399,87) das NE fora do 901.16 (a NE 740015000012026NE001204, R$ 1.582,50, veio com o PI "'-8" e ficou de fora);
- 29 repasses do 901.16 como Saída em Créditos recebidos (R$ 7.972.479,21) e 2 documentos já existentes (R.2026.AC.03410 e .03411, R$ 1.182,01) reclassificados de Outros para Saída; total de saídas do 901.16: 30 documentos, R$ 7.975.876,13.
Correção no leitor da planilha: a data da NE vem em células mescladas (só a 1ª linha do grupo traz a data); agora vale a data acima.

### Tipo Manutenção (MN) (script 057)
Contas com "MN" no PI (G.424.MN, G.484.MN) ficam no tipo próprio **Manutenção (MN)**, à parte do Funcionamento (FC), e não entram no custo suportado até o usuário decidir juntar.

### Custo suportado: o fluxo (recebeu × gastou)
A aba mostra primeiro o fluxo por origem (901.16 e cada tipo de conta): recebeu (ALTCRED de entrada), empenhado (NE), repassado e saldo. Retirados o "devido às OM" e o "caixa livre": o sistema não sabe se o adiantamento já foi gasto (caixa único); o controle por OM fica em Créditos recebidos.

## Andamento: como a BNIC paga as contas (sem duplicidade)

- **ALTCRED nas duas telas:** o mesmo número em Créditos recebidos e em Outras fontes de recurso (caso real: B4D0.2026.AC.00824 e .01043, R$ 3,6 mi) são dois controles do mesmo crédito: lá, o pagamento da fatura pela OM; aqui, o crédito que entrou na conta (B.4D0.FC) e foi usado. O crédito conta uma vez, na conta em que entrou: o 901.16 não o soma (`caixa901` recebe os números), e o documento segue em Créditos recebidos. Os dois lugares mostram alerta (`separarDuplicadas`); a prévia da importação avisa.
- **Dinheiro de passagem:** ALTCRED OUTROS que entra no 901.16 e sai na mesma quantia (SAIDA) é retirada das duas pontas (`caixa901`).
- **Aba Custos:** virou o quadro "Como a BNIC paga as contas": por conta, entrou − repassado − empenhado (NE). Repasse a outra UG não é gasto. "Faltou" soma as contas negativas; conta com empenho e sem entrada registrada fica à parte. Cota, inadimplência, consumo e estouro viraram "Referências de controle" (cálculos sobre as rubricas, não gasto real).

### Só o que é da BNIC (058)

As NE de P.3DR.RI, P.3DR.HU, P.3X4.HU, P.3X4.RI, P.3X2.TK, M.120.AC, P.4CC.EB, P.4CC.ZZ, K.412.DV e X.488.MM (≈ R$ 26,4 mi) são manutenção de submarinos (favorecido ICN) e despesas administrativas de outras organizações: a UG da BNIC só executa o empenho com crédito de terceiros, por isso não há ALTCRED de entrada. Essas contas saem do controle (`fontes_recurso.ativo = false`, reversível em Outras fontes de recurso › "Contas fora do controle"): não entram em nenhuma soma, não são oferecidas na prévia da importação e a gravação as ignora. Remanejamento interno (BNIC → BNIC) não explica essas contas: nos PDFs ele troca PTRES/ND dentro do mesmo PI e soma zero.

Segunda leva (059): M.119.AC, P.3MG.NE, P.3X2.TO, E.4A2.DP, K.412.DP, S.456.03, S.409.RN, K.407.01, K.407.02, U.3Y0.MG e R.901.13 (11 contas, ≈ R$ 0,45 mi) também saem do controle. **G.471.FC** (energia da Light e água da Águas do Rio para o CNIC, R$ 1,2 mi, sem ALTCRED de entrada) é da BNIC e fica; o crédito dela provavelmente é dotação inicial, a confirmar pelo relatório de execução orçamentária por PI. Pendente: G.484.FC/G.484.MN (SECNSNQ).

Terceira leva (060): a SECNSNQ é OM apoiada, então G.484.FC e G.484.MN saem do controle. Em aberto: E.4A2.DV ("Despesas variadas - SECNSNQ", com ALTCRED de entrada de R$ 581 mil e R$ 0,81 mi empenhados) e as obras/armários da SECNSNQ em U.499.DV.

Quarta leva (061): E.4A2.DV e U.499.DV também saem do controle (despesas da SECNSNQ, OM apoiada). Ficam no controle: 901.16, Funcionamento (B.4D0.FC, G.424.FC, G.471.FC), Manutenção (G.424.MN), Rancho (B.441.01), Sobras (Z.4C3.SL) e as contas B.441.MR, B.440.AA, Y.167.OP/MT, B.417.01/03, B.403.01/05, B.422.02, Y.3Z1.01.

### Custos: crédito por conta, "A verificar" e "Contas a decidir"

- A aba **Custos** mostra, por conta, crédito recebido (ALTCRED processadas; no 901.16, o que as OM mandaram), repassado, empenhado (NE) e saldo de crédito. O saldo nunca fica negativo: empenho acima do crédito registrado vai para **"A verificar"** (dotação inicial, NC etc.; não é gasto da BNIC). Exemplo: Y.167.OP, R$ 2,0 mi, crédito anterior a dezembro (as ALTCRED internas debitam a ND 44.90.51).
- As contas **"Outros PI"** ficam numa seção própria, **"Contas a decidir"**, fora dos totais do topo e do PDF principal, até o usuário classificá-las (Rancho, outro tipo ou fora do controle). Candidatas: B.441.MR e B.440.AA para Rancho; B.422.02 a confirmar.
- Os PDFs de ALTCRED são dois: um de crédito (BNIC recebe) e um de débito (BNIC cede); as solicitações com as duas pontas na BNIC aparecem nos dois e são unidas pelo número.

- **Abas juntas (Gastos da BNIC):** a aba "Custos" deixou de existir. Em Gastos, o bloco "O que a BNIC gastou (compilado)" (cota + consumo + taxa vencida, que misturava referência com gasto) foi trocado por **Empenhado × pago pelas OM, por serviço** (`quadroServicos`; pago = baixas do período por serviço): resto positivo = a BNIC cobriu; negativo = as OM pagaram mais que o empenhado no período. O **Crédito por conta (PI)** passou a ser uma seção da mesma tela (usa o exercício e o período dela). Saíram "Referências de controle" e "Funcionamento por conta" (repetiam o quadro). O PDF e o Excel de Gastos ainda trazem o compilado antigo. Para voltar ao modelo anterior: reverter o commit desta mudança.
