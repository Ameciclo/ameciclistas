# Estrutura organizacional e catálogo de projetos

## O que foi implementado

- `/grupos-de-trabalho`: organograma como filtro, cores/nomes nas unidades e projetos vinculados.
- `/grupos-de-trabalho/gestao`: o mesmo filtro, classificação editável e vínculo com o cadastro correspondente do Strapi.
- `/projetos`: catálogo real do Strapi, busca, situação, GT, diretriz/eixo, links para o site e edição do GT responsável para coordenação.
- Entrada Projetos no menu principal.

Os filtros ficam na URL, são aplicados localmente sem recarregar o catálogo a cada clique e são compartilháveis. Submissões de edição continuam revalidando os loaders.

## Fontes e limites

Consultas públicas realizadas em 17/12/2026:

- `https://strapi.ameciclo.org/api/projects`: 45 projetos publicados no catálogo consultado.
- `https://strapi.ameciclo.org/api/workgroups`: 21 grupos no catálogo consultado.
- Existe relação nativa `project.workgroup` (`manyToOne`) ↔ `workgroup.projects` (`oneToMany`).
- Todos os 45 projetos consultados retornaram `workgroup: null`; não foi inferida associação por nome do projeto, objetivo ou descrição.
- O Strapi possui `workgroup.directive`: `incidir`, `articular`, `cultuar`, `fortalecer`.

Reutilizamos essa relação existente: **um GT responsável por projeto**. Não foi criada cópia de projetos ou vínculos projeto–GT no Firebase, nem alterado o schema do Strapi. Múltiplos GTs por projeto exigem evolução posterior do schema.

Os projetos desta página são o catálogo editorial do Strapi, **não** o cadastro financeiro de `projects` no Firebase usado em Solicitação de Pagamento. Esses identificadores não foram misturados.

Não foram realizadas gravações reais de associações ou classificações durante a implementação/testes.

## Estrutura e cores

Definições compartilhadas em `app/utils/organization.ts`, baseadas no organograma fornecido:

| Posição | Cor | Unidades de referência |
|---|---|---|
| Incidência Política | Verde | Incidência, Pesquisa |
| Articulação Institucional | Ciano | Formação Externa, Interpautas |
| Cultura da Bicicleta | Vermelho/rosa | Cultura, Escola de Cicloativismo |
| Fortalecimento Institucional | Amarelo | Diretriz transversal aos eixos abaixo |
| Funcionamento / Direções | Cinza | Coordenação, Secretaria, Financeiro |
| Ampliação / Propulsores | Roxo | Captação, Comunicação, Tecnologia |
| Participação / Movimentos | Âmbar | Conselho Político, Mulheres, Ciclopreta |

As cores são acompanhadas de texto e seleção acessível (`aria-pressed`); não são a única indicação de pertencimento. O filtro Fortalecimento inclui os três eixos.

A gestão pode confirmar/corrigir a posição do grupo. Registros sem configuração usam uma sugestão do organograma, sem gravação automática. Para unidades não reconhecidas pelo organograma, a diretriz já existente no Strapi é aproveitada quando disponível.

Isso evita reproduzir divergências do cadastro antigo: por exemplo, Mulheres/Ciclopreto estavam como `cultuar` no Strapi, mas no organograma pertencem ao eixo Participação. O cadastro editorial antigo não foi sobrescrito.

Projetos só recebem a posição/cor de seu **GT efetivamente associado**. Sem relação no Strapi, permanecem Sem classificação.

## Metadados aditivos por grupo no Firebase

Em `workgroups/{firebaseKey}`:

```ts
organizationSection?: "incidir" | "articular" | "cultuar" | "fortalecer"
  | "funcionamento" | "ampliacao" | "participacao" | "unclassified";
strapiWorkgroupId?: string | null; // documentId do grupo no Strapi
```

- `organizationSection` é a posição administrativa local; não é escrita no campo legado `directive` do CMS.
- `strapiWorkgroupId` liga dois cadastros de grupo, não duplica a relação de projetos.
- O filtro e a gestão de projetos oferecem apenas grupos atuais do Firebase com correspondência única no Strapi, além dos movimentos Mulheres e Ciclopreto, ainda não cadastrados no Firebase. Grupos ocultos e DEVTEST não são oferecidos. Os registros editoriais antigos e suas relações permanecem no Strapi.
- Mulheres e Ciclopreto são exceções temporárias nessa seleção; ao cadastrá-los no Firebase, revisar a lista para eliminar essa regra. Criar ou editar um GT em um dos sistemas ainda não sincroniza automaticamente o outro.
- Sem ponte salva, uma correspondência exata/inequívoca de nomes pode ser sugerida, com aliases explícitos como Tecnologia ↔ Tecnologia da Informação.
- A gestão mostra essa correspondência como sugestão. Ao salvar, pode confirmá-la ou escolher outro registro.
- `null` significa Sem vínculo explícito: não refazer a correspondência automaticamente.
- Um `documentId` salvo que não existe mais não é silenciosamente substituído por heurísticas.
- O backend valida os valores e impede duas pontes explícitas para o mesmo registro do CMS.
- Campos Telegram, emoji e configuração Drive são preservados; o cache `folders/workgroup_${chatId}/levels` não muda.

## Associação de projetos na Ameciclistas

Configurar no **servidor**:

```dotenv
STRAPI_URL=https://strapi.ameciclo.org
STRAPI_API_TOKEN=<token com permissão de atualizar projetos>
```

`STRAPI_URL` é opcional; o domínio institucional acima é o padrão. O token é enviado somente do backend ao Strapi. Não usar variáveis `VITE_*` nem inserir credenciais no frontend.

O token deve ter o menor escopo possível: `update` em Project e `find` em Workgroup, necessário ao validar a relação no Strapi. Não é necessário dar acesso ao painel administrativo ou expor operações de criação/exclusão.

Sem token, o catálogo e filtros continuam funcionando, mas os controles de edição ficam desabilitados. Há link para a gestão original do Strapi.

Para associar:

1. Entrar com uma identidade da coordenação de projetos ou da coordenação da Ameciclo.
2. Em `/projetos/gestao`, localizar o projeto. A página `/projetos` é somente para consulta.
3. Escolher o GT responsável e salvar. Sem GT associado remove explicitamente a relação.
4. O servidor busca o catálogo atual, valida ambos os IDs, compara a associação anterior e envia somente:

```json
{ "data": { "workgroup": "<documentId-do-GT ou null>" } }
```

Não altera título, conteúdo, imagens, situação ou publicação. A comparação anterior detecta uma edição já desatualizada, mas não é um compare-and-swap transacional contra duas edições simultâneas no Strapi.

As novas gravações validam sessão web/Telegram assinado e role atual no backend, não `userId`/cookie Telegram não assinado. A edição local dos metadados de GT também passou a usar essa verificação. O Mini App envia `initData` no POST.

Para login web em produção, configurar `WEB_SESSION_SECRET`; para Mini App, `TELEGRAM_BOT_TOKEN`/`BOT_TOKEN` do bot correspondente. Atalhos de personas só são aceitos em desenvolvimento.

## Falhas, cache e testes

- Leituras do CMS são paginadas, projetam apenas os campos utilizados e têm timeout.
- Cache curto de 60 segundos por processo; escrita bem-sucedida invalida o cache. Uma leitura antiga em andamento não pode repopulá-lo após uma escrita.
- Falha de consulta é exibida, não tratada silenciosamente como catálogo vazio.
- A gestão continua disponível para os outros metadados quando o CMS falha, mas não apaga o vínculo existente.
- Token ausente ou sem permissão não aciona fallback de associação no Firebase.

Testes isolados, sem credenciais/gravações reais:

```sh
node --test tests/organization-projects.test.mjs tests/payments-and-workgroups.test.mjs
```

Cobrem hierarquia, cores/labels, correspondência, normalização, paginação, cache, autorização, IDs inválidos, versão desatualizada e payload mínimo de vínculo/desvínculo.
