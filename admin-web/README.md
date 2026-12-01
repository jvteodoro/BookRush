# LabSoft Admin Web

Console administrativa em React/TypeScript para operar a plataforma de livros: importação de catálogo, execução de analytics e calibração inicial do algoritmo de feed com usuários administrativos do Keycloak.

## Quick start

```bash
cp .env.example .env
npm install
npm run dev
```

Por padrão `VITE_USE_MOCKS=true`, permitindo validar toda a UI sem backend.

## Produção

1. Configure um client público no realm administrativo do Keycloak.
2. Habilite Authorization Code + PKCE, sem client secret no browser.
3. Cadastre as URLs de redirect/origins da aplicação.
4. Defina `VITE_USE_MOCKS=false` e os URLs dos serviços.
5. Garanta que os microserviços validem o JWT diretamente contra o issuer/JWKS do realm. O frontend apenas transporta o bearer token; não deve existir um “endpoint para validar token” a cada request.

## Módulos

- **Overview**: estado resumido do corpus, analytics e training.
- **Catalog & Import**: seleção de obras candidatas e disparo da ingestão.
- **Analytics**: execução por livro e inspeção dos resultados/versionamento.
- **Feed Lab**: sessão de treino com scroll, sinais explícitos e tuning de parâmetros.

Veja `docs/ARCHITECTURE.md`, `docs/API-CONTRACTS.md` e `docs/KEYCLOAK.md`.

### Estatísticas de publicador

A rota `/author` (publicada em `/admin/author`) mostra os livros da conta de
leitor no realm produto. Ela inicializa o client bookrush-web por PKCE, em uma
entrada própria sem a sidebar administrativa. `/admin/publisher` mantém a sessão
editorial, exibe o botão para abrir a área de autor e a fila de revisão. Selecione uma publicação e o período de 7, 30, 90 ou 365 dias para consultar totais e tabela diária. Ausência de publicação confirmada, falta de atividade e falha de consulta têm estados distintos. A consulta sempre usa o HTTP client autenticado, sem dados de demonstração. O publisher-service precisa da identidade S2S descrita em `services/publisher-service/docs/api.md`.

Teste do fluxo no Chromium: `node --test tests/publisher-statistics.e2e.mjs` (CHROMIUM_PATH pode selecionar um executável instalado). O teste usa API simulada e confirma bearer, troca de livro/período, totais, ausência de atividade e recuperação de erro; não substitui login e smoke no gateway real.

### Enviar um livro próprio

Em `/admin/author`, use **Publicar um livro**: salve um título, anexe EPUB/PDF e
envie para revisão após a confirmação do arquivo. Rascunhos podem ser retomados
após recarregar. Envio não implica aprovação automática; acompanhe o status na
lista de livros. O storage e a integração de ingestão precisam estar habilitados
conforme `services/publisher-service/docs/api.md`.

Validação da interface: `npm run build`, `npm run lint`, `npm test` e
`node --test tests/publisher-publishing.e2e.mjs tests/publisher-statistics.e2e.mjs`.

### Sessões de autor e edição

O formulário permanece visível se a consulta da lista falhar. A entrada de autor
não consulta a fila administrativa; a página editorial não consulta submissões
pessoais com o token plataforma. Navegação entre as entradas recarrega a página,
separando o cache e os tokens em memória. A autorização do backend é preservada.
O callback PKCE retorna à mesma entrada `/admin/author` e já está coberto pelo
redirect wildcard do client bookrush-web no host do leitor.

Build args opcionais: VITE_AUTHOR_KEYCLOAK_REALM (bookrush),
VITE_AUTHOR_KEYCLOAK_CLIENT_ID (bookrush-web), VITE_PUBLIC_APP_URL (host público do
leitor). A console em outro hostname aponta ao host público para respeitar os
redirects/origens do client produto. O Compose mapeia ADMIN_WEB_AUTHOR_REALM,
ADMIN_WEB_AUTHOR_CLIENT_ID e BOOKRUSH_PUBLIC_URL. O Docker/Jenkins usa os defaults
da instalação BookRush e valida os quatro fluxos Chromium antes do runtime.

Depois de `npm run build`, rode `node --test tests/publisher-*.e2e.mjs`.
O teste de entrada exercita AuthProvider/Router reais com adaptador OIDC fixture,
API que recusa o token editorial na autoria, passagem entre páginas, criação com
sessão produto e falha/retry da lista em desktop/mobile. Isso não substitui o
smoke público com o Keycloak real e a imagem efetivamente implantada.

## Keycloak local na CSP

`security-headers.conf` permite `http://localhost:18088` em `connect-src` e `form-action`, para que a console local troque o código
de login por token com o Keycloak do ambiente de desenvolvimento. O endereço de produção continua permitido.
