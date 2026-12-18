# Prompt para a LLM responsável pelo Ameciclobot

Trabalhe **somente no Ameciclobot**. Primeiro analise o código atual e suas instruções locais; não assuma que um documento antigo descreve o schema em produção.

## Objetivo

Permitir que mudanças de grupos do Telegram (por exemplo, a nova Coordenação) sejam reconhecidas pelo bot a partir do cadastro de GTs já existente no Firebase, sem editar um JSON e fazer deploy a cada troca.

Esta tarefa **não deve implementar uma segunda interface de gestão no bot**. A Ameciclistas já tem `/grupos-de-trabalho/gestao`; os campos de chat/ativação nessa interface serão uma evolução separada. Não alegue que essa interface já permite editar esses campos.

## Código a investigar

- `functions/src/services/folderService.ts`: `getWorkgroupConfig`, `getOrCacheFolderLevel`, `forceUpdateFolderTree`, `clearFolderCache`.
- `functions/src/credentials/workgroupsfolders.json`: configuração estática atual.
- `functions/src/services/firebase.ts` e `functions/src/config/firebaseInit.ts`.
- Todos os imports diretos de `workgroupsfolders.json`, inclusive comandos, callbacks, fluxos financeiros e schedulers.
- `functions/src/commands/novo_arquivo.ts`, `commands/criar_pasta.ts`, `callbacks/novoArquivoCallback.ts`, `callbacks/folderNavigationCallback.ts`.
- `functions/src/scheduler/updateFolderStructures.ts` e os schedulers que o chamam.
- `functions/src/index.ts`, credenciais Google e modelo de roles em `subscribers`.

## Contrato de configuração

Reutilize `workgroups/{firebaseKey}`, sem renomear chaves existentes:

```ts
{
  chatId: string;          // ID do chat do Telegram, incluindo sinal negativo
  title?: string;
  emoji?: string;          // emoji configurado pela gestão web
  organizationSection?: string; // posição no organograma, configurada na gestão web
  strapiWorkgroupId?: string | null; // documentId do cadastro correspondente no Strapi
  folderId?: string;
  folderUrl?: string;
  labels?: { [name: string]: boolean }; // já existem oculto e financeiro
  driveEnabled?: boolean; // campo opcional, a ser adotado de forma compatível
}
```

- **Não trate `labels.oculto` automaticamente como grupo inválido**: hoje significa ocultar da listagem web, não necessariamente desligar comandos do bot. Defina/documente a distinção.
- Durante a transição, grupo com `folderId` e `chatId` válidos e `driveEnabled !== false` pode manter o comportamento atual; após revisão da coordenação, uma política opt-in pode ser adotada.
- `driveEnabled: false` deve desativar explicitamente o Drive para aquele chat. Não contorne isso consultando o JSON.
- Preservar o `emoji` personalizado e demais metadados da gestão ao sincronizar dados do Telegram. `iconUrl` e `description` continuam vindos do Telegram e são somente leitura na gestão web.
- Preservar também `organizationSection` e `strapiWorkgroupId`. Não inferir a estrutura pelo título do Telegram nem duplicar os projetos no Firebase: a relação projeto–GT continua no Strapi (`project.workgroup`).
- Revisar `scheduler/updateWorkgroupsInfo.ts`: evitar que um `set` com snapshot antigo sobrescreva uma edição concorrente da gestão. Preferir atualização apenas dos campos realmente sincronizados.
- IDs duplicados/ambíguos ou configuração inválida devem falhar de forma segura e gerar diagnóstico sem segredos.
- Normalize para o formato de compatibilidade do bot:
  `{ value: chatId, label: title || firebaseKey, folderId, folderUrl, firebaseKey }`.
- O cache de pastas deve continuar em **`folders/workgroup_${chatId}/levels/${folderId}`**. Não troque `chatId` por `firebaseKey`.

### Origem dos campos — preencher sem sobrescrever a gestão

| Campos | Origem e regra |
|---|---|
| `title`, `description`, `iconUrl`, `memberCount`, `lastUpdated` | Atualizar pelo Telegram para cada chat válido; não limpar o dado anterior quando a consulta falhar. A gestão web exibe imagem/descrição somente para consulta/cópia. |
| `emoji`, `organizationSection`, `strapiWorkgroupId`, `labels`, `driveEnabled` | Configuração administrativa; preservar na sincronização, inclusive valores explicitamente desativados/nulos. |
| `folderId`, `folderUrl` | Configuração administrativa/Google Drive; completar campos ausentes pelo mapeamento legado após revisão. Não inferir do nome do chat nem substituir pastas já configuradas. |
| `chatId` | Vínculo explícito com o chat; validar e preservar. A edição desse campo na interface web ainda é um incremento separado. |
| `inviteLink` | Preservar valor configurado pela gestão, inclusive vazio explícito. Somente preencher quando ausente e quando o Telegram fornecer um link que o bot tem permissão de consultar. Não gerar/revogar convites automaticamente. |
| Projetos | Ler do Strapi e sua relação nativa; não copiar catálogo ou vínculo projeto–GT para o Firebase. |

Entregar contagem de grupos atualizados, campos ausentes e falhas por grupo. Uma falha em um chat não deve impedir a atualização dos demais. Não registrar URLs de arquivo do Telegram que contenham token em logs/diagnósticos públicos.

## Implementação incremental

1. Criar um serviço único para ler/validar/listar GTs do Firebase, com cache em memória curto (por exemplo, 60 segundos) e invalidação explícita. Um chat desconhecido ou desativado não ganha acesso por fallback.
2. Atualizar todos os consumidores para esse serviço. Se `getWorkgroupConfig` passar a ser assíncrono, atualizar e testar **todos** os callsites com `await`, inclusive os menos óbvios (nome de arquivos, templates e fluxos financeiros).
3. Substituir a enumeração de GTs dos schedulers pela configuração central, mantendo as rotinas de sincronização atuais. Não reescrever o cache nem fazer crawling de todo o Drive.
4. Criar um script **dry-run por padrão** que compare JSON e Firebase e proponha completar apenas campos ausentes. Não sobrescrever `chatId`, pasta, labels ou metadados já cadastrados sem confirmação. Não imprimir tokens/chaves privadas.
5. Se precisar de fallback para o JSON na migração, fazê-lo **explícito, temporário e desligável por configuração**, apenas durante indisponibilidade definida. Não ressuscitar chats removidos/desativados. Explicar como removê-lo.
6. Documentar o procedimento de troca da Coordenação:
   - identificar o novo chat e a mesma pasta institucional, se aplicável;
   - fazer backup e atualizar `chatId` no mesmo registro Firebase (preserva `firebaseKey`);
   - invalidar/aguardar expiração do cache de configuração;
   - confirmar que o novo chat funciona e o antigo é rejeitado;
   - o cache de pastas antigo pode ser abandonado; o novo namespace recarrega pela lógica existente.
7. Documentar o contrato que a futura gestão web deve respeitar: edição de `chatId`, ativação, validação de duplicatas, autorização de coordenação **na action**, auditoria, confirmação de troca e preservação de metadados.

Não altere a autenticação Google, `GOOGLE_SUBJECT`, propriedade institucional dos arquivos ou credenciais. Não exponha permissões de configuração ao frontend nem a usuários comuns do Telegram.

## Integração de pendências com a interface web (incremento separado)

Na Ameciclistas, o fluxo agora é:

- **Criar:** título único e botão por tipo; criação na raiz institucional do GT.
- **Pendências:** itens aguardando escolha de subpasta ou confirmação da raiz, por usuário.
- **Mover arquivo:** ID → GT/subpasta → confirmar. Não precisa informar o tipo.

Se implementar também o registro dos arquivos criados pelo bot, use o nó aditivo `drive_pending_moves/{documentId}`:

```ts
{
  documentId: string,
  title: string,
  documentType: string,         // documento|planilha|apresentacao|formulario|pasta
  url: string,
  workgroupId: string,          // firebaseKey do cadastro central
  destinationFolderId: string,  // folderId da raiz pretendida
  createdBy: string,            // ID de subscriber/ctx.from.id, nunca ID do chat
  createdAt: string,            // ISO 8601
  status: "created"
}
```

- Persistir após obter o ID do arquivo, sem depender do `tempData` de cinco minutos.
- Colocar o arquivo na raiz do GT quando possível. Uma falha posterior não pode esconder um arquivo já criado nem instruir a recriá-lo.
- Não criar registros sem `createdBy`. Pendências antigas sem autoria precisam de migração revisada, não de atribuição arbitrária.
- Adicionar link para `${AMECICLISTAS_WEB_URL}/google-drive?mode=select&group=<firebaseKey ou chatId>&documentId=<id>&documentTitle=<titulo>`, usando `URL`/`URLSearchParams`.
- Em grupos, usar link compatível com abertura de Mini App via Telegram (`t.me/...?...startapp=...`, se configurado) ou URL HTTPS normal com login web. O botão `web_app` tem restrições em chats de grupo: não assumir que funciona em todos os contextos.
- IDs/query params são apenas contexto, **não autenticação**. A web valida `initData` no backend e usa sessão assinada ou login web.
- Conclusão pelo bot também atualiza a pendência para `moved` ou `resolved`, sem quebrar o fluxo atual.
- Não duplicar regras de criação/movimentação. Reutilizar os serviços Google e de cache existentes.

## Critérios de aceite e entrega

- Novo chat ativo reconhecido sem deploy; chat antigo/desativado rejeitado após TTL/invalidação.
- Grupos legados válidos mantêm funcionamento durante migração.
- Casos de ausência, duplicidade, Firebase indisponível e fallback cobertos por testes.
- Comandos, callbacks, templates, financeiro e schedulers sem leituras estáticas esquecidas.
- Nenhuma alteração no schema do cache de pastas nem em sua sincronização.
- `build`/`lint` executados; entregar arquivos tocados, testes, instruções de migração/rollback e limitações.
- Sem modificar produção, fazer deploy, sobrescrever cadastros ou excluir caches/dados em massa sem autorização.
