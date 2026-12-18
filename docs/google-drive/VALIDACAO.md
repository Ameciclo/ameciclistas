# Validação do fluxo Drive

Branch: `features/google_drive_manager`.

## Fluxo

1. **Criar**: selecionar GT (ou vir com `group` no link), informar título e clicar em Criar pasta/documento/planilha/apresentação/formulário.
2. O item fica na raiz institucional do GT e entra em **Pendências** do usuário autenticado.
3. Clicar na pendência preenche o ID e o GT de origem na aba **Mover arquivo**.
4. Navegar para uma subpasta (ou trocar de GT) e confirmar. Alternativamente, **Manter na raiz** verifica a pasta atual no Drive antes de concluir.

O nó aditivo `drive_pending_moves` não modifica o cache nem a sincronização do bot. Registros antigos sem `createdBy` não são atribuídos automaticamente a ninguém. O bot precisa adotar o contrato do prompt para suas criações aparecerem nessa lista.

## Pastas e busca

- O namespace compartilhado usa o `chatId`: `folders/workgroup_${chatId}/levels/${folderId}`. A chave Firebase do GT não é o ID do chat.
- A busca percorre recursivamente os níveis já carregados no Firebase, inclusive descendentes; resultados mostram o caminho e permitem navegar.
- **Não é uma busca exaustiva do Drive**: o cache do bot é lazy e não contém necessariamente todos os níveis. Pastas nunca carregadas não são encontradas. Não foi adicionado outro sincronizador/crawler.
- Atualizar busca novamente as subpastas do nível atual no Drive. Lista vazia não confirma escrita nem ausência de pastas invisíveis à identidade institucional.
- Clicar no nome da pasta atual volta ao pai (exceto na raiz); nomes ancestrais navegam diretamente para o nível correspondente.

## Autenticação

- Web: reaproveita a sessão existente e consulta a role atual do subscriber no backend.
- Mini App: POST de `initData`, validação HMAC `WebAppData`/idade e sessão httpOnly assinada de até oito horas. O backend consulta novamente a role em cada requisição.
- `userId`, `telegram_user_id` e `initDataUnsafe` não autorizam as rotas novas do Drive em produção.
- Personas do menu de desenvolvimento são aceitas apenas em `NODE_ENV=development`.
- Configurar `WEB_SESSION_SECRET` em produção e `TELEGRAM_BOT_TOKEN` (ou `BOT_TOKEN`) para o mesmo bot que abre o Mini App.

## Permissões Google — ainda precisam ser homologadas por GT

O papel AMECICLISTAS no site não concede permissão no Google Drive. O navegador pode estar logado numa conta diferente da que o servidor impersona.

Confirmar:

1. `GOOGLE_SUBJECT` institucional `@ameciclo.org`, preferencialmente o mesmo do bot.
2. Service account/delegação de domínio e escopos Drive, Docs, Sheets e Slides aprovados no Workspace.
3. Identidade impersonada com edição na raiz de cada GT e acesso aos arquivos de origem/destino.
4. Em ambiente de homologação, criar e mover um item descartável por GT; verificar proprietário e destino na API/Drive. Apagar itens de teste somente com autorização.
5. Validar produção com a mesma configuração efetiva: deploy sozinho não resolve um 403.

Não foi executada criação ou movimentação real de arquivos durante os testes desta revisão. O funcionamento de algumas raízes não prova autorização de escrita nas demais. A investigação por GT ficou para uma etapa posterior, conforme solicitado.

## Testes manuais

- Sem `group` no link: seletor em Selecione; nenhum GT selecionado implicitamente.
- Link com chave/chatId/folderId conhecido: contexto de GT preservado após autenticação.
- Criação sem título/GT: botões desabilitados; erro mantém o título digitado.
- Sucesso na criação: lista revalida, item aparece em Pendências e sobrevive ao reload.
- Pendência: preencher ID/GT e mudar à aba Mover sem usar a área de transferência.
- Destino inválido, carregando ou erro: botão Mover não deve usar uma seleção antiga.
- Busca de descendente cacheado, sem acentos/maiúsculas; clique abre caminho completo.
- Confirmar raiz: rejeitar se o arquivo já estiver fora da raiz.
- Atualização de cache/pendência falha após operação Google: informar resultado parcial e ID, sem pedir recriação.

Testes isolados: `node --test tests/google-drive.test.mjs`.
