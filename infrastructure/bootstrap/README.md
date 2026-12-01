# Bootstrap Ubuntu

O host precisa apenas de um clone do repositório e de um `.env` privado. Java,
Maven, Node, Python de documentação e as dependências dos microsserviços são
obtidos pelos Dockerfiles; não há instalação manual dessas ferramentas.

## Instalação

No Ubuntu 22.04 ou 24.04:

```bash
git clone https://github.com/jvteodoro/BookRush.git
cd BookRush
cp /caminho/seguro/bookrush.env .env
chmod 600 .env
sudo bash infrastructure/bootstrap/install-ubuntu.sh
```

O instalador instala Docker Engine + Compose v2, Git, Nginx, Certbot,
OpenSSL, `jq`, Python e ferramentas auxiliares. O usuário que executa o script
é adicionado ao grupo `docker`; abra uma nova sessão após a instalação.
O instalador também garante o plugin Buildx, necessário para os Dockerfiles.
Se aparecer `permission denied` no socket, encerre e abra a sessão novamente
ou execute com um usuário que pertença ao grupo `docker`.

## Configuração e subida

```bash
bash infrastructure/bootstrap/configure-ubuntu.sh
```

O script valida os dois Compose, calcula o caminho absoluto do clone para os
mounts do daemon Docker, deriva apenas `BACKSTAGE_POSTGRES_PASSWORD` a partir
de `POSTGRES_PASSWORD` em um arquivo temporário e inicia PostgreSQL, Redis,
SeaweedFS, Keycloak, catálogo, ingestão, frontend, Jenkins e Backstage.

```bash
bash infrastructure/bootstrap/configure-ubuntu.sh --no-up
bash infrastructure/bootstrap/configure-ubuntu.sh --without-ci --without-auth
bash infrastructure/bootstrap/configure-ubuntu.sh --no-build
```

O `.env` nunca é copiado para uma imagem nem versionado. Os dados ficam nos
volumes Docker nomeados `postgres_data`, `seaweedfs_data`, `redis_data`,
`pgadmin_data`, `keycloak_data`, `jenkins_home`, `backstage_postgres_data` e
`backstage_techdocs`. Não use `docker compose down --volumes` em uma instalação
que contenha dados.

Quando o host usar SOPS+age em vez de um `.env` protegido, instale versões
fixadas de `sops` e `age` conforme a política da equipe e execute
`scripts/secrets.sh`; a chave privada permanece fora do clone. O instalador
Ubuntu não gera nem registra essa chave.

O ciclo de vida também possui comandos dedicados:

```bash
# Iniciar/recriar somente o Jenkins e aguardar o endpoint /login
bash infrastructure/bootstrap/start-jenkins.sh

# Iniciar toda a plataforma, incluindo Jenkins, Keycloak e Backstage
bash infrastructure/bootstrap/start-environment.sh
```

`start-environment.sh` inicia o Compose principal com os perfis de autenticação,
aguarda os healthchecks, sobe o portal em seu Compose próprio e por último
chama `start-jenkins.sh`. Ambos aceitam `--no-build`, `--env-file FILE` e as
opções para omitir CI, autenticação ou portal. O Jenkins possui healthcheck
próprio para que `docker compose --wait` não retorne antes de estar acessível.
Antes da subida, o script reconcilia containers antigos dos projetos Compose
`bookrush` e `bookrush-portal`. Se um daemon não conseguir removê-los pela
operação normal do Compose, ele remove somente os containers com esses labels;
volumes nomeados nunca são removidos. Assim, uma implantação anterior com
imagens diferentes não deixa nomes conflitantes nem impede a recriação.

## Nginx e HTTPS

Depois da configuração, instale os virtual hosts no Nginx do host:

```bash
sudo bash infrastructure/nginx/install-bookrush-vhosts.sh
sudo certbot --nginx --redirect \
  -d bookrush.jteodoro.tec.br \
  -d jenkins-bookrush.jteodoro.tec.br \
  -d admin-bookrush.jteodoro.tec.br \
  -d keycloak-bookrush.jteodoro.tec.br \
  -d docs-bookrush.jteodoro.tec.br
```

DNS e certificados continuam sendo responsabilidade do operador; remova os
domínios que não apontarem para o host.
## Lifecycle

`start-environment.sh` executa bootstrap completo e pode ser usado antes do
Jenkins. `reconcile-environment.sh` reaplica configuração alterada sem derrubar
o projeto nem tocar volumes; ambos validam Compose e aguardam healthchecks com
timeout. `start-jenkins.sh` é o lifecycle isolado do Jenkins.

O `start-environment.sh` faz até três tentativas controladas para o stack
principal quando um serviço falha durante a janela de inicialização. A primeira
tentativa usa as opções solicitadas, incluindo `--build` quando aplicável; as
seguintes reutilizam as imagens já construídas, exibem o estado e os últimos
logs do `book-analytics-service` e aguardam cinco segundos antes de tentar
novamente. O limite pode ser ajustado com `BOOKRUSH_START_RETRIES`, sem remover
volumes ou executar migrations manualmente.

```bash
bash infrastructure/bootstrap/start-environment.sh --env-file .env
bash infrastructure/bootstrap/reconcile-environment.sh --env-file .env
bash infrastructure/bootstrap/start-jenkins.sh --env-file .env --no-build
```

Alterações de Keycloak/JCasC devem chamar o reconciliador correspondente quando
ele estiver provisionado. `docker compose restart` não aplica arquivos de
configuração e não substitui reconcile. Nenhum script remove volumes ou restaura
dados; rebuild e restore são procedimentos distintos documentados em
`docs/platform/lifecycle.md`.

## Primeiro boot lento

O Keycloak migra o schema no primeiro boot, o que pode levar vários minutos em um host novo. O healthcheck
do Keycloak tem `start_period: 600s`, e o script de inicialização espera até `BOOKRUSH_WAIT_TIMEOUT` segundos
(padrão 900) por etapa. Ajuste a variável no `.env` se o host for mais lento.
