# Revisão do Registro de Consumo

Data: 17/12/2026. Branch: `features/google_drive_manager`.

## Conclusão

A interface tem uma estrutura funcional, com consumo/doação, variantes e estados de pagamento. Entretanto, **a camada de segurança e a integridade de estoque/valores não são adequadas para tratar o fluxo como financeiramente confiável**.

Prioridade: autenticação no servidor e limitação da leitura de dados; depois validação financeira e operações atômicas/idempotentes. Refatoração visual deve vir depois dessas correções.

**Esta entrega é uma investigação, não uma correção do Registro de Consumo.** Não alterei suas rotas nem os serviços financeiros/estoque. Os testes abaixo usam dependências em memória; não executei transações, cancelamentos ou exploração contra produção.

## Escopo e método

- `app/routes/recursos-independentes.registrar-consumo.tsx`
- `app/routes/recursos-independentes.meus-consumos.tsx`
- `app/routes/recursos-independentes.gerenciar.tsx`
- `app/routes/recursos-independentes.historico.tsx`
- `app/api/firebaseConnection.server.js` (vendas, doações, estoque e estados)
- `app/utils/authMiddleware.ts`, `useAuth.ts`, `devContext.tsx`, `users.ts`, `types.ts` e `app/root.tsx`

Leitura estática, typecheck e **11 testes de caracterização** em `tests/consumption-audit.test.mjs`. Eles reproduzem defeitos atuais; passarem **não significa que esses defeitos foram resolvidos**. Não são uma prova de exploração externa do deployment nem um teste de carga do Firebase real.

## Achados, em ordem de prioridade

### 1. Crítico — gravação sem autenticação e identidade controlada pelo formulário

**Evidência:** `app/routes/recursos-independentes.registrar-consumo.tsx:14-69`.

- A action não consulta sessão, não valida `initData` e não verifica role.
- `userId`, `userName`, `registeredById`, `registeredByName` e `isForOther` vêm do POST.
- A opção de registrar por terceiros/doação é restringida apenas visualmente por `isCoordinator` (`:97`, `:140`, `:188`).
- O loader raiz (`app/root.tsx:24-27`) só lê a sessão; não bloqueia a action.

**Impacto:** uma requisição sem sessão pode registrar consumo/doação atribuído a outra pessoa e forjar o responsável, se não existir uma proteção externa ao app.

**Confirmado em memória:** uma action sem cookies aceita identidade arbitrária e retorna redirect de sucesso.

**Recomendação:** guard server-side para todas as operações; identidade do autor derivada da sessão validada. Operação própria usa o usuário autenticado; registro para terceiros exige coordenação. Não usar `initDataUnsafe` como autorização.

### 2. Crítico — valores, produtos e quantidades não são validados no backend

**Evidência:** `registrar-consumo.tsx:24-28`, `:45-53`; campos ocultos em `:179-186`; `firebaseConnection.server.js:273-304`.

- O preço, o total e o nome do produto vêm do cliente.
- A action nem consulta o cadastro do produto para confirmar preço, existência e variante.
- Não exige quantidade inteira positiva, nem valores finitos/positivos.
- `actionType` desconhecido cai no ramo de consumo (`else`), em vez de retornar 400.
- Doações negativas passam pela action; `min="1"` existe apenas no HTML.
- Quantidade negativa chega ao serviço e **aumenta** o estoque, pois a baixa aplica `-quantity`.

**Confirmado em memória:** preço/total negativos, produto inventado, doação negativa, tipo de ação desconhecido e estoque incrementado por quantidade negativa.

**Recomendação:** aceitar do cliente apenas IDs e quantidade; buscar cadastro canônico no backend, validar variante e disponibilidade, calcular valores no servidor. Usar centavos inteiros e uma política explícita para preços zero, descontos e serviços. Rejeitar entradas inválidas com 400, sem nenhuma gravação.

### 3. Alto — dados de todos os usuários e transações são entregues sem autorização

**Evidência:**

- `meus-consumos.tsx:11-18`
- `historico.tsx:9-16`
- `gerenciar.tsx:14-22`
- Filtro de “meus” dados só no navegador: `meus-consumos.tsx:94-101`.

Os loaders retornam todas as vendas, doações e o objeto inteiro de subscribers. Ocultar o menu, filtrar React ou checar permissão após renderizar não protege os dados serializados no HTML/JSON. As leituras usam Firebase Admin; regras do cliente Firebase não substituem a autorização dessas rotas.

**Confirmado em memória:** os três loaders retornam transações de outra pessoa e dados pessoais de um subscriber sem cookies.

**Recomendação:** autenticar antes da leitura. Na área pessoal, consultar/devolver só transações próprias e registradas pelo autor conforme política. Gestão/histórico exigem a role adequada. Selecionar explicitamente os campos devolvidos; não enviar todos os subscribers. Adicionar paginação e filtros no servidor.

### 4. Crítico — os guards existentes também aceitam identidade Telegram não assinada

**Evidência:** `app/utils/authMiddleware.ts:32-59`; actions de `meus-consumos.tsx:20-25` e `gerenciar.tsx:24-29`.

Essas actions têm uma checagem de coordenação, o que é melhor que nenhuma. Porém, o middleware compartilhado em produção aceita `?userId`, `?user_id` ou o cookie `telegram_user_id` como identidade e lê a role daquele ID, sem verificar assinatura.

**Impacto:** conhecer/obter o ID de um coordenador pode permitir apresentar-se como ele nas rotas que dependem desse guard. Os loaders descritos acima ainda entregam o cadastro de usuários.

**Confiança:** confirmado por leitura do caminho de autenticação; não foi feita impersonação em ambiente real.

**Recomendação:** sessão web assinada ou Mini App validado no backend; reusar/centralizar o padrão forte já introduzido no Drive, sem duplicar verificadores. Planejar a migração do middleware para não quebrar as demais páginas.

### 5. Alto — estoque e venda não são uma operação atômica

**Evidência:** `firebaseConnection.server.js:290-299`, `:488-525`.

- Estoque é lido e atualizado sem `transaction`.
- `Math.max(0, estoque - quantidade)` mascara venda acima do estoque em vez de rejeitá-la.
- A baixa ocorre antes de salvar a venda; falha da segunda gravação não desfaz a primeira.
- Dois compradores podem consumir a mesma última unidade.
- Reenvio de POST não tem chave de idempotência; `push()` sempre gera outra venda.

**Confirmado em memória:** venda de 100 unidades com estoque 1; duas vendas concorrentes para a última unidade; estoque reduzido mesmo quando a gravação da venda falha.

**Recomendação:** definir uma unidade transacional para reserva/baixa e registro, com chave idempotente por operação, validação do saldo e resultado consistente em retries. Uma simples atualização multipath baseada em saldo lido anteriormente **não** resolve concorrência; `transaction` apenas no estoque, seguida de uma gravação independente da venda, também não resolve toda a atomicidade. Usar transação no ancestral adequado ou protocolo de reservas/compensação persistente e testado, considerando a escala e todos os escritores, inclusive o bot.

### 6. Alto — cancelamento não é idempotente e apaga o histórico

**Evidência:** `firebaseConnection.server.js:336-381` e `:385-420`.

- Cancelar uma venda devolve estoque e depois remove o registro.
- Se remover falhar e houver retry, o mesmo estoque pode ser devolvido duas vezes.
- Não há validação da transição anterior: até uma venda confirmada pode ser cancelada e apagada.
- Atualizar status de ID inexistente cria um registro parcial via `update`.
- Doações canceladas também são removidas.

**Confirmado em memória:** retry de cancelamento após falha de remoção retorna estoque duas vezes; confirmação cria venda inexistente; cancelamento apaga venda já confirmada.

**Recomendação:** manter registro e evento auditável; máquina de estados, ator/data/motivo, transição atômica e idempotente. Uma regra específica deve definir estorno de operações confirmadas; não tratá-lo como exclusão comum.

### 7. Alto/funcional — a área pessoal oferece ações que o próprio usuário não pode executar

**Evidência:** `meus-consumos.tsx:20-25`, `:189-198`, `:269-290`.

A UI oferece “Marcar como Pago” e “Cancelar” para o usuário comum, mas a action exige `PROJECT_COORDINATORS` para tudo. Ela não verifica propriedade do registro, apenas a role. A página também não utiliza `useActionData` para exibir o erro retornado.

**Impacto:** o fluxo pessoal fica bloqueado/confuso; um coordenador pode atuar sobre qualquer ID informado, sem validação de estado/propriedade na action. “Pago, aguardando confirmação” é diferente de “Confirmado”; as permissões deveriam refletir isso.

**Recomendação:** política explícita: usuário sinaliza pagamento próprio; coordenação confirma. Definir cancelamento próprio antes de confirmação e registro por terceiros. Validar dono/estado no backend e mostrar erros e pendências de submissão na interface.

### 8. Médio — variantes, preço zero e estoque têm regras inconsistentes

**Evidência:** `registrar-consumo.tsx:100`, `:103-114`, `:248-268`, `:274-290`; `firebaseConnection.server.js:494-519`.

- Atualizar estoque da variante não atualiza `product.stock`, embora a listagem use esse estoque principal para decidir se um produto é vendável.
- A variação não é obrigatória mesmo quando o produto tem variantes; sem selecionar uma, a baixa usa o estoque principal.
- O seletor de variantes não é controlado por `value={selectedVariant}`. Ao trocar entre produtos com variantes, o DOM pode mostrar uma seleção antiga enquanto o estado já foi limpo.
- `variant.price || product.price` perde um preço de variante igual a zero; se zero for permitido, deveria usar `??`.
- Filtro/labels não cobrem `ProductCategory.ALUGUEL`.

**Confirmado em memória:** baixa da variante deixa o estoque principal inalterado. As demais inconsistências foram identificadas por leitura.

**Recomendação:** decidir se estoque principal é independente ou derivado; validar e exigir variante quando aplicável; controlar todos os seletores; testar preço zero e produto com total zero/variantes disponíveis.

### 9. Médio — login web não é integrado à identidade usada pelo consumo

**Evidência:** `registrar-consumo.tsx:80-95`, `:354-356`; `useAuth.ts:26-54`; `devContext.tsx:41-45`; `meus-consumos.tsx:83-101`.

O login web fornece permissões em `useAuth`, mas não preenche `realUser`: esse valor vem do Telegram. Fora do Mini App, `user` pode ficar nulo e o botão de registrar fica desabilitado; “Meus Consumos” também depende diretamente do usuário Telegram no navegador.

**Recomendação:** loader autenticado deve devolver uma representação mínima e unificada da identidade web/Telegram; não depender do SDK para descobrir o dono das transações no cliente. Testar os dois ambientes separadamente.

## Manutenção, testes e UX adicionais

- `registrar-consumo.tsx` mistura loader, action, regras de preço/estoque, identidade e aproximadamente 400 linhas de apresentação. Gestão e histórico repetem lógica de identidade e formatação.
- `new Promise(async ...)` e callbacks sem tratar a rejeição de `once()` complicam tratamento de erro em `firebaseConnection.server.js`. Preferir `async/await` com erro propagado e limites claros de transação.
- Há erros de TypeScript já existentes nesses arquivos: adição de propriedades não tipadas em vendas/doações, filtro que transforma `Sale[]`/`Donation[]` em união e enum incompleto. O build Vite passa, mas isso não substitui o typecheck.
- Valores monetários são `number` decimal e `parseFloat`, não centavos inteiros; o total é confiado ao cliente.
- `isSubmitting` cobre só a fase `submitting`, não toda revalidação, e não fornece idempotência.
- Link para `/recursos-independentes/fazer-doacao` em `meus-consumos.tsx:314` não tem rota correspondente nos arquivos examinados.
- A página promete instruções PIX após o registro (`registrar-consumo.tsx:449-452`), mas “Meus Consumos” não apresenta uma instrução/chave PIX no código revisado. Se a instrução vier exclusivamente por outro canal, explicitar isso e garantir o fluxo.
- Em histórico, categoria é inferida por palavras no nome (`historico.tsx:94-101`), não pelo cadastro/snapshot do produto.
- O fluxo de consumo não tem o bloqueio de persistência em desenvolvimento que existe em Solicitação de Pagamento. Se o ambiente local apontar para Firebase real, uma submissão de teste altera dados reais.

## Pontos aproveitáveis

- Serviços de produtos/vendas já centralizados e enums `ProductCategory`/`SaleStatus`.
- Identificadores de variantes e timestamps já presentes.
- Fluxo `PENDING → PAID → CONFIRMED` expressa uma boa separação conceitual, embora ainda não seja imposto no servidor.
- Uso de `<Form>`/loaders/actions do Remix permite reforçar o backend sem trocar o framework ou recriar a aplicação.
- Já existe trabalho de autenticação forte no Drive que pode ser generalizado, com cuidado para não reutilizar os atalhos legados por ID.

## Plano recomendado, sem implementá-lo nesta etapa

1. **Segurança:** identidade unificada/assinada; guards em loaders/actions; filtrar dados no servidor; revisar todas as rotas irmãs.
2. **Validação:** IDs/quantidade/variante, preço canônico, centavos, doações finitas/positivas e política de terceiros.
3. **Consistência:** reserva/baixa + venda transacional; idempotência; cancelamento/estorno auditável e máquina de estados.
4. **Usabilidade:** alinhar permissões dos botões, mostrar erros, identidade web, PIX e seletores controlados.
5. **Manutenção:** extrair serviço de consumo e schemas/tipos; reduzir componentes; testes de integração e concorrência; paginação.

**Antes de corrigir dados existentes:** backup e reconciliação de vendas/estoque/cancelamentos com o financeiro. Não recalcular estoque nem atribuir autoria automaticamente sem revisão.

## Executar as reproduções

```sh
node --test tests/consumption-audit.test.mjs
```

Os testes com `[AUDIT]` devem ser convertidos para asserções do comportamento correto quando cada correção for implementada. Não usá-los como selo de segurança.
