# Jenkins BookRush

O contrato `scripts/test-book-metadata-e2e.sh` também cobre o ciclo de biblioteca
`PUT /api/v1/reader/library/{bookId}` → `GET /api/v1/reader/library` → `DELETE`
pelo gateway versionado, com PostgreSQL e dois leitores Keycloak descartáveis.
Valida idempotência, isolamento, CORS e persistência após restart. O roteador
Traefik deve incluir tanto a rota exata da listagem quanto o prefixo
`/api/v1/reader/library/` das mutações, ambos para o reader-bff. O deploy lê
`infrastructure/traefik/dynamic.yaml` do workspace da revisão selecionada e
injeta seu conteúdo na variável interna `BOOKRUSH_TRAEFIK_DYNAMIC_CONFIG` do
reverse-proxy. Não configure essa variável no `.env`: ela é gerada pelo deploy.
O entrypoint materializa `/tmp/bookrush-traefik-dynamic.yaml` a cada inicialização
e preserva os demais argumentos do Traefik. Assim, o checkout fixo do host pode
estar antigo sem substituir as rotas da branch. Não há escrita nesse checkout.
O deploy confere o arquivo efetivo no container e executa
`infrastructure/jenkins/probe-reader-library.sh` para validar o preflight
GET/PUT/DELETE pelo gateway. Falha aciona rollback, que também restaura o
conteúdo das rotas anteriores quando disponível. O E2E usa o override real
com arquivo antigo de rotas e reinicia o gateway para cobrir essa regressão.
O smoke público deve salvar um livro, abrir **Biblioteca → Salvos**, recarregar
a página e remover o livro, confirmando isolamento em uma segunda sessão.

O job `bookrush-deploy` é criado no primeiro boot. O Jenkins mantém o assistente
inicial e a autenticação; não há acesso anônimo ao deploy. Somente usuários
confiáveis devem ter acesso ao job, pois ele usa o Docker do servidor.

## Dependências do change gate

O gate roda no agente: `bash scripts/validate-change.sh --ci --offline`, com
limite de cinco minutos. Não há `apt-get`, `pip install` nem container temporário
nessa etapa. A imagem Jenkins inclui Git, Python 3, `python3-yaml` e
`python3-jsonschema`; imagens antigas falham rápido se uma alteração de analytics
exigir módulos ausentes. Atualizar a imagem deve preservar o volume Jenkins e as
credenciais. O detalhe de diagnóstico de `durable task` está no
[runbook do agente](../../docs/operations/jenkins-agent-runbook.md#change-gate-e-falha-de-durable-task).

## Instalação no servidor

Configure `DOCKER_GID` no `.env` com `stat -c '%g' /var/run/docker.sock`.
O `.env` deve ser legível pelo UID 1000 do container Jenkins (padrão da imagem).

```bash
docker compose -f infrastructure/compose.yaml --env-file .env --profile ci up -d --build --no-deps jenkins
sudo bash infrastructure/nginx/install-jenkins.sh
sudo certbot --nginx --redirect -d jenkins-bookrush.jteodoro.tec.br
```

O DNS `jenkins-bookrush` deve apontar para este servidor. No Cloudflare, use
Full (strict) após emitir o certificado. O nome está no primeiro nível de
subdomínios, coberto pelo Universal SSL da zona `jteodoro.tec.br`.

Acesse `https://jenkins-bookrush.jteodoro.tec.br` e conclua o assistente.
Para obter a senha inicial, execute uma única vez no terminal do servidor:

```bash
docker compose -f infrastructure/compose.yaml --env-file .env exec jenkins cat /var/jenkins_home/secrets/initialAdminPassword
```

Crie o administrador e mantenha a URL Jenkins como
`https://jenkins-bookrush.jteodoro.tec.br/`. Os plugins necessários já vêm
instalados na imagem.

### OIDC administrativo (opt-in)

O plugin OIDC, JCasC e Role Strategy são incluídos com versões fixadas, mas a
autenticação OIDC não é ativada automaticamente para não bloquear uma instância
existente. Depois de criar o client `bookrush-jenkins` no realm
`bookrush-platform`, forneça os valores somente no ambiente protegido:

```dotenv
CASC_JENKINS_CONFIG=/opt/bookrush/casc/jenkins-oidc.yaml
JENKINS_OIDC_CLIENT_ID=bookrush-jenkins
JENKINS_OIDC_CLIENT_SECRET=<segredo-do-client>
JENKINS_OIDC_WELL_KNOWN_URL=https://keycloak-bookrush.jteodoro.tec.br/realms/bookrush-platform/.well-known/openid-configuration
```

Recrie o container Jenkins em uma janela controlada e mantenha uma sessão
administrativa de recuperação. O arquivo JCasC é somente leitura e não contém
segredo. Os grupos `platform-admins`, `platform-operators` e
`platform-developers` são concedidos no Keycloak; desenvolvimento não concede
administração. Valide primeiro em um projeto Compose descartável e confirme
que jobs, credenciais e histórico continuam no volume `jenkins_home`.

O client usa os mappers explícitos `preferred_username` e `groups` declarados
em `infrastructure/keycloak/bookrush-platform-realm.json`; o JCasC seleciona
`preferred_username` como nome da conta e solicita somente `openid`. O
procedimento completo, incluindo o diagnóstico de `invalid_code` e usuário
vazio quando um callback é repetido, está em
[`docs/auth/jenkins-oidc.md`](../../docs/auth/jenkins-oidc.md).

## Build e deploy pelo navegador

Para execução automatizada pelo agente, incluindo autenticação OIDC, crumb
CSRF, fila, jobs inline e diagnóstico, use o
[`runbook do agente Jenkins`](../../docs/operations/jenkins-agent-runbook.md).

1. Abra **bookrush-deploy → Build with Parameters**.
2. Informe **BRANCH** (nome exato, como `main` ou `feature/catalogo`).
3. Use **DEPLOY_TARGET=compose** para este servidor.
4. Marque **DEPLOY** para atualizar a aplicação; desmarcado apenas compila/testa.
5. Clique em **Build** e acompanhe **Console Output**.

O checkout usa o GitHub, portanto somente commits enviados para a branch
remota participam do build. Alterações locais deste diretório não são implantadas.
O SHA da revisão aparece na descrição do build e nas tags das imagens.
O backend é testado em um container Maven/Java 21; o frontend é compilado em
seu estágio Docker Node. Não é necessário instalar Maven/Node no Jenkins.
Frontend e admin compartilham `packages/ui`; seus builds usam o repositório
como contexto (`docker build -f frontend/Dockerfile .` e
`docker build -f admin-web/Dockerfile .`). Veja o
[contrato dos componentes compartilhados](../../docs/development/shared-ui.md).
O estágio `Validação Mobile` executa `npm ci`, `npm run typecheck` e
`EXPO_NO_TELEMETRY=1 EXPO_NO_DOCTOR=1 npm run export` em `mobile/` usando
`node:20-bookworm`. O bundle Android em `mobile/dist/` é arquivado como
artefato; a dependência `expo-asset` fica fixada no lockfile para o export do
Expo SDK 52. Isso valida o aplicativo, mas não publica APK nem substitui um
job de distribuição mobile.

Antes dos builds, as pipelines executam `scripts/validate-change.sh --ci`.
Esse gate exige documentação ou contrato para mudanças de código, infraestrutura
e Backstage e valida a consistência dos Jenkinsfiles. A mesma regra pode ser
executada localmente após instalar os hooks com `bash scripts/install-hooks.sh`.

O gate roda localmente no agente com `--offline`, sem instalar pacotes nem
executar `apt`/`pip` durante essa etapa. Há timeout de cinco minutos e o
ambiente Python é preparado na imagem do Jenkins. Os builds que precisam de
containers compartilham o workspace via `--volumes-from "$HOSTNAME"`, pois ele
fica no volume nomeado `jenkins_home`. Não use `-v "$PWD:/repo"`: esse caminho é
resolvido pelo daemon Docker no host e pode resultar em diretório vazio.

### Pipeline dedicada do Backstage

`backstage.Jenkinsfile` valida e empacota somente o Developer Portal. Cadastre
esse arquivo como um segundo job Jenkins multibranch ou Pipeline SCM para que a
documentação possa ser verificada sem reconstruir os microserviços. Por padrão,
ela faz checkout, executa `scripts/test-portal.sh` e cria uma imagem local;
`PUBLISH` e `DEPLOY` são opt-ins.

O Jenkinsfile inclui polling SCM a cada cinco minutos como fallback para
ambientes sem webhook. Assim, alterações em `catalog-info.yaml`, `api/`,
`docs/` ou no próprio portal regeneram o catálogo e o TechDocs. Em instalações
com webhook GitHub, prefira o webhook e mantenha o polling desativado no job
para evitar builds duplicados. O job só publica ou implanta quando os
parâmetros `PUBLISH`/`DEPLOY` estiverem habilitados.

Para publicar, informe `REGISTRY`, habilite `PUBLISH` e configure a credential
`REGISTRY_CREDENTIAL_ID`. Para atualizar o Compose do portal, habilite `DEPLOY`.
Por padrão o job usa `/run/bookrush.env`, que é montado no container Jenkins
pelo Compose principal; altere `BACKSTAGE_ENV_FILE` somente quando o agente usar
outro caminho. O job exige `BACKSTAGE_POSTGRES_PASSWORD`; quando ela não existe,
cria um arquivo temporário a partir de `POSTGRES_PASSWORD` e o remove ao sair.
O deploy usa a imagem gerada no próprio build e aguarda PostgreSQL e Backstage
ficarem saudáveis.

### Pipelines por microserviço e vertical

O bootstrap também cria jobs isolados para os 12 microserviços e para as sete
verticais funcionais. Eles usam os Jenkinsfiles reutilizáveis
`microservice.Jenkinsfile` e `vertical.Jenkinsfile`. Por padrão executam apenas
validação; com `PUBLISH=true` publicam as imagens e com `DEPLOY=true` fazem
deploy Compose ou Kubernetes conforme `DEPLOY_TARGET`. A matriz,
os nomes dos jobs e os comandos locais correspondentes estão em
[`docs/operations/jenkins-pipelines.md`](../../docs/operations/jenkins-pipelines.md).

### Pipeline de observabilidade

O job `bookrush-observability` valida o Compose e pode implantar a stack com
`DEPLOY=true`. O deploy usa o checkout escolhido em `BRANCH` e transmite a
configuração versionada para um volume Docker nomeado; assim, o daemon não
precisa acessar o workspace privado do agente. Antes do primeiro deploy,
o bootstrap reconcilia o script SCM `infrastructure/jenkins/observability.Jenkinsfile`
e materializa `BRANCH`, `DEPLOY` e os IDs das três credentials antes do primeiro
build. Cadastre no Jenkins as credentials Secret text indicadas
pelos parâmetros do job: senha de recuperação do Grafana, DSN read-only do
postgres-exporter e segredo do client OIDC `bookrush-grafana`. O job gera um env-file temporário
com permissão restrita e o remove ao terminar. Grafana usa Keycloak do realm
`bookrush-platform`; o endpoint público também exige DNS, certificado e proxy
Nginx configurados para `grafana-bookrush.jteodoro.tec.br`.
Para adicionar somente o vhost Grafana ao Nginx, execute
`sudo bash infrastructure/nginx/install-bookrush-grafana-vhost.sh`. Esse script
apenas copia o arquivo HTTP para `/etc/nginx/conf.d/`; depois, emita/instale o
certificado separadamente com
`sudo certbot --nginx --redirect -d grafana-bookrush.jteodoro.tec.br`. O
instalador geral `install-bookrush-vhosts.sh` valida todos os vhosts e pode
depender de certificados de outros domínios.

O job `bookrush-admin-web` carrega o script SCM
`infrastructure/jenkins/admin-web.Jenkinsfile`; o bootstrap reconcilia esse
caminho em jobs existentes. Para atualizar o link público do Grafana no hub,
selecione a mesma branch e habilite `DEPLOY`.

Para a pipeline completa de analytics no host com NVIDIA, o deploy deve usar o
override `infrastructure/compose.analytics-gpu.yaml` e manter
`ANALYTICS_NLI_ENABLED=true`, `ANALYTICS_NLI_BATCH_SIZE=8` e
`ANALYTICS_EMBEDDINGS_BATCH_SIZE=4`. A pipeline deve validar a imagem do
`book-analytics-runtime` com CUDA e o serviço Java com as migrations antes de
reativar um lote. O modelo de tópicos permanece experimental e não deve ser
promovido automaticamente.

O ranking analítico do feed é ativado explicitamente pela variável
`FEED_ANALYTICS_RANKING_ENABLED=true` no `recommendation-service`. A pipeline
vertical `bookrush-vertical-analytics` deve publicar/deployar
`book-analytics-service` e `recommendation-service` juntos. A validação pós-
deploy deve chamar o feed autenticado e confirmar `rankingVersion`/
`modelVersion=analytics-aware-v1` quando houver scores elegíveis; em caso de
indisponibilidade do analytics, o fallback esperado é `heuristic-v1`.

Durante os testes, `bookrush-deploy` oferece `RUN_ANALYTICS_SAMPLE=true` para
cancelar jobs analíticos `PENDING/RUNNING` e processar um lote pequeno de
versões de assets existentes antes de validar o feed.

### Pipeline dedicada do SeaweedFS

O bootstrap cria o job `bookrush-seaweedfs` a partir de
`seaweedfs.Jenkinsfile`. A execução normal apenas valida a infraestrutura,
executa `scripts/test-storage.sh` e constrói a imagem customizada. Use
`PUBLISH=true` com `REGISTRY` para publicar a imagem; use `DEPLOY=true` para
recriar somente SeaweedFS, o proxy OIDC e o reverse-proxy no Compose de
produção. O deploy exige que o container atual esteja saudável e possui
rollback automático para a imagem anterior. O volume persistente não é
removido.

O Compose aceita `SEAWEEDFS_IMAGE` para que a pipeline injete a imagem
construída sem alterar o `.env` protegido. O valor padrão continua sendo
`bookrush/seaweedfs:4.46`. O procedimento, parâmetros e limites estão em
[`docs/operations/jenkins-pipelines.md`](../../docs/operations/jenkins-pipelines.md).

Se o container existente estiver parado (`exited`), a pipeline dedicada pode
recuperá-lo preservando o volume persistente; essa exceção é limitada ao job
`bookrush-seaweedfs` e não permite substituir um container `unhealthy`.

### Importação Gutenberg (opt-in)

O estágio **Importação Gutenberg (opt-in)** fica ignorado no fluxo normal. Para
executá-lo, marque `RUN_GUTENBERG_IMPORT`, informe apenas IDs numéricos em
`GUTENBERG_EXTERNAL_IDS` e mantenha `GUTENBERG_DRY_RUN` marcado na primeira
execução. O job usa a credential Jenkins Secret text indicada por
`INGESTION_CREDENTIAL_ID` como segredo do client OIDC
`bookrush-ingestion-admin`, solicita um access token de curta duração a cada
execução e nunca grava o segredo ou o token no relatório. A chave de
idempotência inclui também o identificador da build Jenkins: uma mesma build
continua idempotente, mas uma nova tentativa deliberada pode reprocessar o
mesmo livro sem receber o resultado de uma tentativa anterior que falhou.

O estágio declara Bash como o primeiro byte do script do agente, pois usa
arrays, `[[ ]]` e here-strings para validar os IDs e o JSON.
O agente Jenkins também inclui `jq` na imagem base; ele é usado para validar a
resposta OIDC, montar o payload e acompanhar o job Gutenberg.

Na instalação Compose, essa Secret Text é provisionada idempotentemente pelo
`init.groovy.d/bookrush.groovy`, convertendo o valor para o tipo Secret do
Jenkins e usando o mesmo segredo protegido do client
OIDC do Jenkins. O provisionamento ocorre somente no startup do Jenkins e não
grava o segredo no repositório.

Para reprocessar um livro já importado e atualizar o EPUB, capítulos, TXT e
thumbnail, desmarque `GUTENBERG_DRY_RUN` e mantenha
`GUTENBERG_PROCESS_ASSETS` marcado. Esse modo envia `processAssets=true` e
`reprocess=true`; ele é deliberado e não é executado em deploys normais.

O estágio consulta o job até o limite escolhido em
`GUTENBERG_TIMEOUT_MINUTES`, arquiva `gutenberg-import-report.json` e falha a
pipeline para estados `FAILED`, `COMPLETED_WITH_ERRORS`, `CANCELLED` ou timeout.
Desmarcar `RUN_GUTENBERG_IMPORT` garante que pushes e deploys normais não
disparem importação.

O deploy usa o Compose do servidor montado em `/opt/bookrush/compose.yaml`
e o `.env` em `/run/bookrush.env`, ambos somente leitura. O profile `auth` é
ativado e o Keycloak é iniciado/aguardado junto com o proxy, catálogo,
ingestion-service e frontend. Atualiza as imagens dos serviços da aplicação,
faz um teste HTTP em `/api/status` e tenta restaurar as imagens anteriores se o
deploy falhar. O conjunto atualizado inclui catálogo, ingestão, analytics,
recommendation-service, book-content-service, reader-bff-service, frontend,
perfis de leitores e social; isso garante que contratos usados pelo frontend
sejam implantados na
mesma revisão. Alterações no filtro/ranking do feed exigem as imagens de
recommendation e BFF; deixar esses serviços fora do conjunto mantém um digest
antigo e pode produzir 502 ou itens sem analytics. PostgreSQL, Redis, pgAdmin e
Jenkins são preservados.

Antes de aceitar a revisão, o deploy também obtém um token técnico do realm
administrativo e consulta `/api/v1/admin/users` pelo `admin-service`. Esse smoke
autenticado valida, em uma única chamada, os papéis do operador técnico, o
segredo do cliente de gerenciamento e o acesso ao realm de usuários; qualquer
falha aciona diagnóstico e rollback.

Os smokes aguardam por até um minuto a convergência de DNS, proxy e aplicações
depois dos healthchecks. A verificação de usuários atravessa o proxy de mesma
origem empacotado na própria imagem `admin-web` da revisão. Ela não depende do
`dynamic.yaml` montado no Traefik a partir do checkout estável do host, que pode
estar temporariamente atrás da branch. O console registra somente o status HTTP
de tentativas malsucedidas; bearer, secrets e respostas com usuários não são
expostos. Respostas `401` e `403` encerram as tentativas imediatamente porque
representam contrato de identidade, não atraso de inicialização.

Um job parametrizado pode carregar o Jenkinsfile da `main` antes de fazer o
checkout de uma feature. Enquanto a `main` ainda não conhecer as imagens
administrativas, `deploy-compose.sh` deriva suas tags das imagens de catálogo e
frontend e constrói localmente somente as que estiverem ausentes. Depois que o
Jenkinsfile novo estiver na `main`, as imagens são normalmente construídas e
publicadas no estágio **Imagens**, e esse fallback não executa builds adicionais.
O deploy combina o Compose estável de `/opt/bookrush/compose.yaml` com
`deploy-images.compose.yaml` da revisão selecionada, que aponta os serviços de
recommendation, BFF, perfil, social, `admin-service` e `admin-web` para as
imagens criadas pela construção atual.
Quando a thumbnail é protegida, a imagem do catálogo precisa ser atualizada
junto com o frontend. O Compose configura `CATALOG_PRODUCT_OIDC_ISSUER`,
`CATALOG_PRODUCT_OIDC_JWK_SET_URI` e `CATALOG_PRODUCT_OIDC_AUDIENCE` para que
o `catalog-service` valide o bearer do realm de produto; a pipeline deve
publicar/deployar `catalog-service` e `frontend` da mesma revisão.
O `.env` deve definir `BOOKRUSH_REPO_ROOT` com o caminho absoluto do checkout
visível ao daemon Docker; ele é usado para montar o realm do Keycloak e o
arquivo dinâmico do Traefik quando o Compose é executado de dentro do Jenkins.

Para o acesso público do Keycloak, o `.env` do servidor deve conter
`KEYCLOAK_ADMIN_PASSWORD`, `KEYCLOAK_PUBLIC_URL` e o
`INGESTION_OIDC_ISSUER` HTTPS correspondente ao DNS configurado. Sem essas
variáveis, o serviço pode iniciar com configuração local ou falhar por falta de
credenciais; o domínio e o certificado continuam sendo responsabilidade do
Nginx/DNS conforme [a documentação do Keycloak](../ingestion/keycloak.md).
Não há migração automática de banco neste esqueleto.

Para Compose, **REGISTRY** pode ficar vazio. Para repositório privado, cadastre
uma credencial HTTPS de usuário/token e informe **GIT_CREDENTIAL_ID**.
Kubernetes exige registry e a credencial de kubeconfig descrita em
`../kubernetes/README.md`; o Secret do banco deve existir no cluster.

## Atualizar a definição do job

`Jenkinsfile` é a fonte da pipeline e `bookrush.Jenkinsfile` é a cópia de
bootstrap que deve permanecer idêntica. O job `bookrush-deploy` carrega o
`Jenkinsfile` de `main` via Pipeline from SCM, com Script Path `Jenkinsfile` e
branch `*/${BRANCH}`; **BRANCH** seleciona a definição e o código compilado e
implantado. O bootstrap reconcilia essa definição e os parâmetros do job a cada
startup, incluindo `RUN_INFRA_CONTRACTS`. O gate `scripts/validate-pipelines.sh`
garante que a opção exista tanto na pipeline quanto no bootstrap. Depois de
publicar alterações no bootstrap, aguarde não haver builds ativos e recrie
somente o container Jenkins com `docker compose ... up -d --no-deps
--force-recreate jenkins`; isso atualiza os bind mounts e preserva o job, o
histórico e o volume `jenkins_home`. Confirme definição e parâmetros na API/UI
antes de disparar o deploy.

Se a definição carregada pela `main` (ou um script inline antigo) ainda não
exportar `RECOMMENDATION_IMAGE`, `READER_BFF_IMAGE`, `READER_PROFILE_IMAGE` ou
`SOCIAL_IMAGE`, o deploy deriva as imagens ausentes do registry, namespace e tag
de `BACKEND_IMAGE`. As imagens derivadas que não existirem no daemon são
construídas com os Dockerfiles do checkout selecionado antes de alterar os
containers. Imagens explicitamente fornecidas pela pipeline são preservadas.
Esse mecanismo exige o formato `<prefixo>/bookrush/catalog-service:<tag>`;
nomes personalizados exigem informar as imagens explicitamente. A solução
preferencial continua sendo carregar a definição atual da pipeline da branch
desejada no SCM. Não é necessário apagar jobs ou volumes.

Valide essa compatibilidade sem Docker ou credenciais com
`python3 scripts/test-deploy-compose-images.py` (também executado por
`bash scripts/validate-pipelines.sh`). O teste cobre variáveis ausentes,
registry com porta, imagens explícitas, cache, formato inválido e falha de build.
Quando o agente não possui Python 3, `validate-pipelines.sh` executa esse mesmo
teste em `python:3.12-slim` pelo Docker. Somente os dois arquivos necessários
são enviados por stdin, sem montar o workspace ou acessar credenciais. O
container usa `--rm` e rede desativada; não é preciso instalar Python no Jenkins.

O mesmo preparo cobre `ANALYTICS_RUNTIME_IMAGE` ausente: deriva o nome de
`ANALYTICS_IMAGE` e constrói o runtime do checkout quando necessário, usando
`requirements.cuda.txt` se `ANALYTICS_GPU=true`. Apenas derivar o nome não
garante que a imagem exista. Antes de iniciar ou alterar containers, o deploy
confere as treze imagens no daemon e valida o Compose; imagem explícita ausente
interrompe o processo com o nome da variável, sem iniciar recriação ou rollback.
O override `deploy-images.compose.yaml` fixa as imagens da revisão, inclusive
catálogo, frontend, ingestion e analytics, mesmo se o Compose do host for antigo.
Os testes também cobrem build CPU/GPU do runtime e falhas no preflight das imagens.

O override também repassa as quatro variáveis `KEYCLOAK_ADMIN_*` ao
`admin-service`. Exportá-las no agente não basta quando `/opt/bookrush/compose.yaml`
ainda não declara essas variáveis. O segredo vigente continua sendo resolvido
pelo script de deploy após o reconcile e conferido no container, sem exposição
nos logs. Não substitua essa verificação apenas pelo healthcheck.
O mesmo deploy resolve o segredo vivo do cliente `bookrush-recommendation-s2s`
no realm `bookrush-platform` e o injeta no ranking/snapshot do analytics. Isso
evita que o personalized feed caia em `snapshot-unavailable` por causa de um
segredo antigo ou ausente no `/run/bookrush.env`.
`bash scripts/test-deploy-compose-config.sh` testa o merge real do Compose atual
e de um host antigo, usando somente credenciais fictícias; faz parte da etapa
de contratos do Jenkinsfile atualizado e não inicia a aplicação.

O smoke de usuários solicita o token `client_credentials` do cliente
`bookrush-ingestion-admin` no realm `bookrush-platform` dentro de
`python:3.12-slim`, sem exigir `jq` ou Python no agente. Erros mostram somente
o status HTTP ou a categoria de falha; segredo, token e corpo da resposta não
são registrados. Um HTTP 400/401 deve ser investigado no cliente/segredo/service
account; uma falha de conexão indica rede/DNS/disponibilidade do Keycloak.

## Proxy e visualização de estágios

A imagem inclui `pipeline-stage-view` (tabela de estágios no job) e
`pipeline-graph-view` (grafo de cada execução). Após atualizar a imagem,
recrie somente o Jenkins quando não houver builds em andamento; o volume
`jenkins_home` preserva jobs, usuários e histórico.

Se aparecer o aviso de proxy reverso, confirme que o certificado foi emitido
**também para o domínio Jenkins**:

```bash
sudo certbot --nginx --redirect -d jenkins-bookrush.jteodoro.tec.br
```

A URL em **Manage Jenkins → System → Jenkins Location** deve ser
`https://jenkins-bookrush.jteodoro.tec.br/`. No Cloudflare, use **Full (strict)**.
Com HTTPS no Nginx, `$scheme` e `$server_port` encaminham `https` e `443`
ao Jenkins. Apenas ter HTTPS entre o navegador e o Cloudflare não basta.

## Integração de storage

A pipeline executa scripts/test-storage.sh antes de publicar/deploy: banco e
SeaweedFS reais em projeto temporário, sem volumes/portas fixas da aplicação.
O script usa docker cp em vez de bind do workspace porque o daemon está no host.
Presigned GET externo usa container com rede do host Linux. Os dois Jenkinsfiles
devem permanecer iguais.

Antes do primeiro deploy da API com storage, configurar STORAGE_* e
ASSET_ADMIN_TOKEN no .env do host e provisionar SeaweedFS conforme
docs/storage/operations.md. A pipeline executa infrastructure/jenkins/deploy-compose.sh da branch selecionada,
sem depender da cópia antiga em /opt/bookrush. Ela recusa deploy se storage não estiver
saudável. As alterações precisam estar publicadas na branch remota selecionada.
O deploy Compose exige as imagens `BACKEND_IMAGE`, `INGESTION_IMAGE`,
`ANALYTICS_IMAGE`, `READER_PROFILE_IMAGE` e `FRONTEND_IMAGE`; o Jenkinsfile
constrói/publica todas elas antes de executar o script de deploy. Essa matriz
também é refletida em `infrastructure/compose.yaml`, evitando que uma imagem
obrigatória fique apenas com o fallback `:local`.

Quando `FEED_PERSONALIZED_MODE=ON`, `deploy-compose.sh` resolve o segredo
vigente de `bookrush-recommendation-behavior-s2s` no realm
`bookrush-platform` e o injeta somente na interpolação protegida do Compose.
Se o segredo não puder ser resolvido, o deploy falha antes de subir uma
revisão que cairia silenciosamente no fallback global.

Os jobs de social, publisher, behavior e admin devem executar `mvn verify` e
construir as imagens correspondentes depois de uma alteração. O admin-web usa
`VITE_USE_MOCKS=false`; o build falha deliberadamente se o modo mock for
ativado em produção. O `admin-service` só habilita o ciclo de vida Keycloak
quando `KEYCLOAK_ADMIN_CLIENT_SECRET` está presente no ambiente protegido e o
cliente possui `query-users`/`manage-users` no realm-management.

Na primeira ativação do `admin-service`, provisionar e validar o cliente sem
exibir ou versionar o segredo:

```bash
infrastructure/keycloak/provision-admin-service-client.sh --env-file .env
infrastructure/keycloak/reconcile.sh --env-file .env
bash scripts/test-keycloak-admin-service-client.sh .env
```

O provisionamento é idempotente, mantém o segredo somente no `.env` protegido
e concede apenas `query-users` e `manage-users` à conta de serviço. O teste
valida token, roles e acesso à API de usuários sem imprimir credenciais.

O usuário permanente `codex-jenkins-agent` também permanece nos grupos
`operators` e `platform-operators`; a associação é reconciliada no realm e é
necessária para que a sessão OIDC obtenha permissão de disparar jobs Jenkins.
O cliente `bookrush-jenkins` também publica a audience `bookrush-ingestion`,
mantendo os tokens emitidos para smoke tests compatíveis com os serviços
de plataforma. O mapper `jenkins-subject` e o client scope `profile` também
emitem a claim OIDC `sub`, necessária para associar o actor autenticado às
ações administrativas; após alterar o realm, gere token novo e valide `iss`,
`aud`, `sub` e `groups` antes do smoke.
protegidos.

O histórico de releases usa uma credencial S2S separada do login humano do
Jenkins. Configure `JENKINS_RELEASE_REPORTING_CLIENT_SECRET` somente no `.env`
protegido e reconcilie o cliente declarativo `bookrush-jenkins-release-s2s`
com `bash infrastructure/keycloak/reconcile.sh --env-file .env`. O client
recebe audience `bookrush-admin-reporting` e scope
`bookrush.reporting.release.write`; o Compose injeta o mesmo segredo no
container Jenkins. Após alterar o `.env`, recrie somente o container Jenkins
em janela controlada para carregar o novo valor. O endpoint exige audience e
scope dedicados. Não reutilize cookies, crumbs ou o client OIDC interativo.

O `Jenkinsfile` registra o resultado final do build. `deploy-compose.sh`
registra por serviço os estados do deploy e, se a restauração das imagens
anteriores terminar com sucesso, o evento de rollback com as referências e
digests correspondentes. O envio usa `scripts/publish-release-event.sh`; falha
na telemetria não altera o resultado do build nem interrompe deploy. O painel
Admin Web só começa a mostrar eventos depois que a migration V41 estiver
aplicada no Admin Service.

O dispatcher de behavior usa o sink persistente do `book-analytics-service`.
Provisionar no host com `infrastructure/operations/provision-behavior-outbox-sink.sh
.env`; o script mantém a URL e um token aleatório no `.env` protegido e nunca
imprime o token.

O deploy Compose preserva um Keycloak já ativo quando o container persistente
foi criado por uma instalação anterior e não possui os labels atuais do
Compose. Isso evita o conflito de nome `bookrush-keycloak-1` durante a
reconciliação ou rollback; o container continua na rede `bookrush_bookrush` e
os demais serviços são atualizados normalmente. Se o Keycloak não existir ou
estiver parado, o deploy volta a incluí-lo na operação.

A planta diária exige a imagem `READER_STATE_IMAGE` da mesma revisão do frontend; o deploy integrado atualiza o reader-state-service e preserva seu schema existente.

## Contrato da busca de pessoas

A etapa de contratos executa `scripts/test-profile-search-e2e.sh`, incluindo
`mvn verify` e imagem do reader-profile-service, migrations em PostgreSQL16 e
requisições autenticadas pelo Traefik/Keycloak25 descartáveis. O teste não
altera `.env`, realms ou volumes de produção e remove recursos da execução.
O build integrado continua entregando `READER_PROFILE_IMAGE` e `FRONTEND_IMAGE`;
nenhuma configuração extra do job ou do host é necessária para essa rota.

A integração com a planta diária inclui `READER_STATE_IMAGE` no teste de merge
Compose: as treze imagens da revisão são verificadas tanto com o Compose atual
quanto com um host antigo simulado, junto com a configuração administrativa.

### Contrato de avaliações de livros

A etapa de contratos executa `scripts/test-book-ratings-e2e.sh`: testes Java e
imagens do social/catalog, PostgreSQL 16, upgrade de migration, Keycloak e
gateway Traefik reais em rede descartável. Não publica portas nem usa volumes
ou credenciais existentes. O Compose passa `SOCIAL_CATALOG_URL` ao social-service
como `CATALOG_URL`, default `http://catalog-service:8080`, sem secret adicional.
Após publicar e implantar a branch, confirme no site a média e o CRUD da própria
nota com dois leitores. Testes locais não substituem esse smoke do deploy.

### Categorias e livros vistos

Os Jenkinsfiles executam `scripts/test-book-metadata-e2e.sh` nos contratos: Maven
verify de catalog/reader-state/reader-bff, suíte de integração de catálogo em
PostgreSQL16, migração V8→V9 com dados legados, imagens reais, dois usuários
Keycloak e chamadas pelo Traefik versionado. Cobrem categorias/proveniência,
CORS, isolamento, validação de lote, histórico >50, persistência após restart e
502 de dependência. Recursos são descartáveis, sem portas publicadas ou `.env`
de produção; não há variável, segredo ou serviço novo no Compose.
Após publicar a branch e implantar, o smoke público deve confirmar categorias
e “Visto” com duas sessões de leitor. Validação local não equivale a Jenkins
remoto ou produção validada.

O E2E de metadados inclui fixtures com MIME/Text/PR legados: o catálogo mantém
os registros mas não os expõe como categorias. A etapa de imagens executa
`mvn verify` da ingestão, incluindo regressões do parser RDF para contextos
LCSH/LCC/prateleira/idioma/formato e texto fragmentado. Para validar a correção
em produção, implante catálogo, ingestão e frontend da mesma revisão.

O preflight de storage do deploy integrado usa `wait-storage-ready.sh`: localiza
SeaweedFS pelas labels Compose (projeto `bookrush`, serviço `seaweedfs`) em vez
do nome físico do container. Aguarda até 180 segundos por `running|healthy`,
incluindo recuperação transitória de `starting`/`unhealthy`. O deploy chama o helper
com `180 bookrush true`: se o container identificado estiver inicialmente `exited`
e tiver healthcheck, tenta `docker start` uma única vez, limitado a 30s, preservando
imagem, configuração e volume existentes. Registra o estado anterior e aguarda
`running|healthy`; se parar novamente, não repete a tentativa. O helper sem o
terceiro argumento `true` permanece somente leitura. Não reinicia containers em
execução, não provisiona containers ausentes e não recupera estados `dead`,
`paused` ou sem healthcheck. Ausência, múltiplos containers, falha no start,
novo encerramento ou timeout continuam bloqueando o deploy.
Em caso de falha, o próprio console do build mostra identidade, estado,
exit code, OOM, motivo e horário do término, contador de reinícios, últimos resultados
do healthcheck e últimas 100 linhas do container. Cada consulta tem limite de 15s
e saída de 32KiB; requer `timeout` no agente (se ausente, registra a omissão).
Não imprime `Config.Env` nem comandos do healthcheck. Linhas com indícios de
credenciais são omitidas dos diagnósticos; confira os logs antes de compartilhá-los.
Mostra também `docker system df` do daemon e espaço/inodes do agente Jenkins,
identificados separadamente: com socket remoto, o disco do agente pode não ser o
disco do servidor Docker. Falha na coleta não libera o deploy nem impede as demais
consultas. Não recria containers, não limpa disco e não apaga storage/volumes. Falha persistente
exige inspecionar healthcheck, disco e a pipeline dedicada de SeaweedFS; aumentar
a espera não resolve falta real de infraestrutura. O log antigo do build325 não
permite distinguir essas causas por si só.

O contrato de metadados cobre também os filtros combinados de categoria, autor e
ano pelo gateway real, com paginação e ano de edição quando o ano da obra é ausente.

O E2E administrativo valida a pontuação no snapshot mais recente da configuração
de ranker da fixture. O relatório mantém buckets por minuto: uma execução que
atravessa a virada do minuto pode retornar mais de uma linha válida no período.
`scripts/test-reporting-rank-score-fixture.sh` cobre snapshots únicos/múltiplos,
ordem invertida, configuração distinta e rejeição de valores atuais incorretos.
A espera e a asserção final compartilham `scripts/assert-rank-score-fixture.jq`,
incluindo status, versão/hash, decil, mínimo/máximo e contagem esperados. Se falhar,
o console mostra somente os campos agregados usados na verificação.
Os percentis de duração são comparados numericamente, sem depender de a versão
do `jq` preservar a representação textual `120.0` ou normalizá-la para `120`.


## Publicação de livros próprios

`PUBLISHER_IMAGE` é versionada junto com as demais imagens. O Jenkins testa a
migração V18 e o fluxo de publicação com PostgreSQL/SeaweedFS e os serviços reais
em projeto descartável, antes do deploy. O override inclui publisher, habilita
staging por padrão e injeta a mesma credencial interna em publisher e ingestion.
A credencial configurada é preservada; se ausente, o deploy a gera num arquivo
0600 temporário, sem gravar no `.env` protegido ou log. O rollback reutiliza essa
configuração para ambos os serviços. URLs de storage seguem privadas/assinadas.

Instalações antigas fixadas em main precisam de reconciliação da definição SCM,
via revisão operacional do init ou `reconcile-publishing-pipeline.groovy` na
Script Console, que fixa a definição confiável em main após o merge. BRANCH
continua escolhendo o checkout construído. Confirme SHA e etapas de
publisher no log. Não remova jobs, usuários ou o volume Jenkins para isso.
# Demonstração Premium/Família em uma execução

O job `bookrush-deploy` está provisionado para carregar o `Jenkinsfile` da
branch `feature/premium-family`; o parâmetro `BRANCH` escolhe o checkout que
será construído e publicado. O pin do script da pipeline é intencional e deve
ser alterado somente junto da revisão operacional aprovada. Não use wildcard de
branch para o script que recebe credentials.

O Jenkins precisa estar iniciado com o profile `ci`. Com
`DEMO_ENV_CREDENTIAL_ID` vazio, o job gera segredos sintéticos na primeira
execução e os preserva no volume protegido do Jenkins. Para uma demo que já
usa uma credential própria, informe o ID da **Secret file** existente.
Os nomes obrigatórios são:

```text
POSTGRES_PASSWORD
STORAGE_ACCESS_KEY
STORAGE_SECRET_KEY
ASSET_ADMIN_TOKEN
KEYCLOAK_CONFIG_CLI_ADMIN_PASSWORD
INGESTION_ADMIN_CLIENT_SECRET
CATALOG_PRODUCT_ACCESS_CLIENT_SECRET
BOOK_CONTENT_PRODUCT_ACCESS_CLIENT_SECRET
READER_STATE_PRODUCT_ACCESS_CLIENT_SECRET
READER_PROFILE_PRODUCT_ACCESS_CLIENT_SECRET
SOCIAL_PRODUCT_ACCESS_CLIENT_SECRET
BEHAVIOR_PRODUCT_ACCESS_CLIENT_SECRET
BEHAVIOR_OPERATIONS_CLIENT_SECRET
READER_BFF_SESSION_CLIENT_SECRET
READER_BFF_SUPERVISION_CLIENT_SECRET
SUBSCRIPTION_FAMILY_CLIENT_SECRET
SUBSCRIPTION_BILLING_CLIENT_SECRET
FAMILY_IDENTITY_CLIENT_SECRET
FAMILY_SUPERVISION_ADMIN_SECRET
FAMILY_MEMBERSHIP_CLIENT_SECRET
DEMO_ADULT_USERNAME
DEMO_ADULT_PASSWORD
DEMO_MINOR_USERNAME
DEMO_MINOR_PASSWORD
```

O `KEYCLOAK_ADMIN_PASSWORD` usa o mesmo valor de
`KEYCLOAK_CONFIG_CLI_ADMIN_PASSWORD`. Mantenha a credential estável entre
execuções porque o Keycloak e os bancos da demo são persistentes. As contas
sintéticas não devem ser reutilizadas por pessoas reais. O reconciliador desliga
cadastro público neste realm. A simulação parental só fica no Compose isolado,
com endpoints técnicos fora do gateway.

Execute **Build with Parameters** com os seguintes valores.

| Parâmetro | Valor para demonstração |
| --- | --- |
| `BRANCH` | `feature/premium-family` |
| `DEPLOY_TARGET` | `compose` |
| `DEPLOY_ENVIRONMENT` | `demo` |
| `DEPLOY` | `true` |
| `REGISTRY` | vazio (imagens locais no daemon de deploy) |
| `RUN_INFRA_CONTRACTS` | `true` |
| `FEED_PERSONALIZED_MODE` | `ON` |
| `RUN_GUTENBERG_IMPORT` | `false` |
| `RUN_ANALYTICS_SAMPLE` | `false` |
| `DEMO_ENV_CREDENTIAL_ID` | vazio na primeira instalação |

O deploy demo usa o projeto Compose `bookrush-demo`, outro PostgreSQL/Keycloak,
volumes próprios e portas `127.0.0.1:19080–19432`. Não publique esses serviços
em interfaces externas. Em um host remoto, acesse a aplicação com túnel SSH:

```bash
ssh -L 19080:127.0.0.1:19080 -L 19088:127.0.0.1:19088 usuario@host-demo
```

Abra `http://localhost:19080`. O pipeline guarda `artifacts/premium-family-`
`demo-release.json`, screenshots sem credenciais e backup PostgreSQL no volume
`bookrush-demo_backups`. O rollback automático só troca imagens quando existe
uma release anterior completa; na primeira instalação ou em incompatibilidade
de schema, mantém o stack isolado para recuperação, sem apagar volumes nem
reverter migrations destrutivamente.

O ambiente não é uma URL pública. A publicação externa requer configurar
DNS/TLS e um ingresso dedicado para a demo; não aponte os domínios de produção
para as portas locais. A validação visual cobre OIDC de adulto gratuito e a
sessão restrita de menor sintético. Fluxos comerciais/supervisão adicionais
seguem cobertos pela suíte E2E integrada e por APIs; isso não significa que um
dashboard parental completo esteja disponível.

Para atualizar o ambiente de testes existente, use `DEPLOY_ENVIRONMENT=production`.
O job inclui os overlays de subscription e family no projeto `bookrush` e
verifica as credenciais de banco e S2S em `/run/bookrush.env` antes de
reconciliar o Keycloak. Os gateways dos overlays não são iniciados.

Família e Assinatura usam a rede `bookrush` dos serviços principais. Isso
mantém acessíveis os nomes internos `postgres`, `keycloak` e
`subscription-service` durante a implantação.

Em produção, o smoke Premium/Família usa a credencial de teste existente
`bookrush-product-e2e` para obter um JWT OIDC e consultar a assinatura,
os entitlements, os convites e a sessão da conta de teste pelo gateway público.

### Falha antecipada no E2E de metadados

O harness informa o serviço e a fase (build, Maven verify, integração PostgreSQL
ou gateway) e preserva o código de saída original. A limpeza só busca logs de
containers existentes: falhas de Maven anteriores ao bootstrap não devem gerar
`No such container` para state/BFF/catalog/Keycloak/gateway.
`python3 scripts/test-book-metadata-harness.py` cobre falhas de build e Maven.
O gateway usa uma credencial callback exclusivamente de fixture para satisfazer
o contrato Compose sem ler credenciais protegidas. O teste de upgrade isolado
PublisherIdentifierMigrationIT exige TEST_DATABASE_URL e não usa o banco da
suíte geral de catálogo. Ambos os cenários permanecem na pipeline.
O gateway de teste usa `--pull missing` para obter a imagem Traefik versionada
quando o agente está limpo; não depende de outro E2E ter aquecido o cache.

### Diagnóstico da integração PostgreSQL/S3

`test-storage.sh` publica a fase ativa e imprime `Storage E2E failed during: ...`
**depois** da limpeza, preservando o código original mesmo se a limpeza falhar.
Isso distingue build, prontidão, Maven, GET externo, recriação e restore, em vez
de deixar apenas as linhas de remoção no final do Stage Logs. Logs do storage e
do PostgreSQL são coletados antes da remoção em caso de falha.

O healthcheck descartável verifica master, filer e a API S3; 403 anônimo do S3
confirma que o serviço privado responde. Probes de loopback desabilitam proxy e
a rede interna de teste declara NO_PROXY explicitamente. O GET assinado externo
usa `curl --noproxy '*'` no namespace do host Docker, com a capacidade lida de um
arquivo, para testar a porta publicada sem enviar a URL ao proxy do agente.
`python3 scripts/test-storage-harness.py` cobre falhas de startup, Maven e GET,
incluindo limpeza com erro, preservação de status e resumo final visível. Após
restore físico, o diagnóstico consulta o container recriado e preserva o código
do curl, em vez de tentar ler logs do ID já removido.

## Bibliografia pública do catálogo

`CATALOG_SECURITY_PUBLIC_BIBLIOGRAPHY` vem `true` por padrão no compose. Com acesso de produto
ligado, o catálogo protege listagem e detalhes de livro; o recommendation-service busca candidatos
sem token de usuário, então o feed só monta com essa flag. Mídias continuam protegidas.

### Entrada de autor no build administrativo

A imagem admin-web contém `/admin/author` com autenticação produto e a entrada
editorial `/admin/publisher`. O client produto existente permite o callback do
host público `/admin/author`; não há nova migration nem concessão de privilégio.
O build executa quatro testes Chromium de publicação, incluindo a passagem da
console para a sessão de autor e o formulário após erro temporário da lista.
Os defaults VITE_AUTHOR_KEYCLOAK_REALM=bookrush e
VITE_AUTHOR_KEYCLOAK_CLIENT_ID=bookrush-web devem corresponder ao issuer/client
permitidos no publisher-service. Em outro host público, defina
VITE_PUBLIC_APP_URL no build. Valide a imagem administrativa e o frontend do
leitor juntos para atualizar também o link do menu.
