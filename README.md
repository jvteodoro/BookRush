# BookRush

Base de monorepo para microsserviços Java e frontend React, executável tanto
localmente com Docker Compose quanto em Kubernetes.

## Estrutura

- `services/`: microsserviços Java independentes.
- `frontend/`: aplicação React cliente, responsiva, entregue pelo Nginx; usa OIDC e o catálogo real.
- `mobile/`: aplicação React Native/Expo para Android/iOS, com o mesmo contrato de catálogo.
- `admin-web/`: console administrativa React para catálogo, ingestão, analytics e Feed Lab.
- `infrastructure/compose.yaml`: ambiente local completo (PostgreSQL, Redis,
  backend, frontend e Jenkins).
- `infrastructure/kubernetes/`: manifests Kubernetes gerenciados por Kustomize.
- `Jenkinsfile`: pipeline de teste, build, publicação e deploy.

## Reproduzir a plataforma do zero

Este é o caminho para subir o sistema inteiro a partir de um clone, em Linux, macOS ou Windows
(pelo WSL2). Um único comando faz o resto:

```bash
git clone https://github.com/jvteodoro/BookRush.git
cd BookRush
bash scripts/bookrush-setup.sh
```

O script verifica os pré-requisitos, cria o `.env` a partir de `.env.example` (somente quando ele
não existe) e executa, na mesma ordem da produção:

1. a plataforma principal, pelo `infrastructure/bootstrap/start-environment.sh`, aguardando os healthchecks;
2. a reconciliação do Keycloak (`infrastructure/keycloak/reconcile.sh`), que cria realms, clientes e escopos;
3. o papel somente leitura do Grafana no PostgreSQL (`infrastructure/database/provision-grafana-readonly.sh`);
4. a observabilidade (Grafana, Prometheus, Loki, Tempo, Alloy e exporters), pelo `deploy-observability.sh`.

Opções são repassadas ao início da plataforma, por exemplo `--no-build` para reutilizar imagens já construídas,
`--without-ci` para não subir o Jenkins. Use `--without-observability` para não subir o stack de métricas.

### Requisitos por sistema

| Item | Linux | macOS | Windows (WSL2) |
| --- | --- | --- | --- |
| Git | `git` | `git` (Xcode CLT ou Homebrew) | `git` dentro do Ubuntu no WSL |
| Docker | Docker Engine | Docker Desktop | Docker Desktop com integração do WSL |
| Docker Compose v2 | plugin `docker-compose-plugin` | incluso no Docker Desktop | incluso no Docker Desktop |
| Docker Buildx | plugin `docker-buildx-plugin` | incluso no Docker Desktop | incluso no Docker Desktop |
| Espaço em disco | cerca de 70 GB para imagens e volumes | cerca de 70 GB | cerca de 70 GB, dentro do VHD do WSL |

**Linux (Ubuntu/Debian):** instale o Docker Engine seguindo a documentação oficial, inclusive o plugin
Compose e o Buildx. Adicione seu usuário ao grupo `docker` (`sudo usermod -aG docker $USER`) e abra uma nova
sessão antes de rodar o script.

**macOS:** instale o Docker Desktop e aguarde o ícone indicar que o Docker está rodando. Em
Settings → Resources, reserve memória suficiente para o stack (recomendamos ao menos 12 GB).

**Windows:** instale o WSL2 com Ubuntu (`wsl --install` em um PowerShell como administrador), instale o
Docker Desktop e, em Settings → Resources → WSL Integration, habilite a sua distribuição. Depois abra o
terminal do Ubuntu e faça o clone **dentro do sistema de arquivos do Linux** (`~/`), não em `/mnt/c`: é
muito mais rápido e evita problemas de permissão e de fim de linha. Antes do clone, configure o Git para
não converter fim de linha:

```bash
git config --global core.autocrlf input
```

O repositório já força LF nos scripts (`.gitattributes`), mas essa configuração evita arquivos CRLF no
seu checkout.

Os callbacks de login do localhost (frontend `18080`, Grafana `13000`, Jenkins `18082`, Backstage `17007`)
estão registrados no realm versionado em `infrastructure/keycloak/`. Não é preciso configurá-los no `.env`.

O primeiro boot é lento: o Keycloak migra o schema, e em um host novo isso pode levar vários minutos.
O script espera até `BOOKRUSH_WAIT_TIMEOUT` segundos (padrão 900) por cada etapa. Se o host for mais lento,
aumente esse valor no `.env`.

### Verificação e solução de problemas

- `docker info` precisa responder sem erro antes do script.
- Se uma porta estiver ocupada, libere-a ou altere a porta correspondente no `.env` (as portas locais
  começam com `BOOKRUSH_`).
- Para repetir a subida depois de um reinício do computador, rode `bash scripts/bookrush-setup.sh --no-build`.
  O script preserva volumes, bancos e dados.
- Para ver o estado: `docker compose --project-name bookrush ps`.

### Colocar em produção

O `.env.example` foi preenchido com valores de desenvolvimento, inclusive senhas. Para uma instalação de
produção, copie-o para `.env` e troque, no mínimo: todas as senhas e segredos (`*_PASSWORD`, `*_SECRET`,
`*_TOKEN`, `*_KEY`), os endereços públicos (`BOOKRUSH_PUBLIC_URL`, `KEYCLOAK_PUBLIC_URL`,
`INGESTION_PUBLIC_URL`, `STORAGE_PUBLIC_ENDPOINT` e as origens CORS) e os hosts
`*_OIDC_ISSUER` quando o Keycloak for publicado em outro domínio. Não versione o `.env`.

## Desenvolvimento local

1. Crie a configuração local:

   ```bash
   cp .env.example .env
   ```

2. Suba os serviços:

   ```bash
   docker compose -f infrastructure/compose.yaml --env-file .env --profile ci up --build
   ```

Para reproduzir o ambiente em um Ubuntu novo, use o bootstrap versionado:

```bash
bash infrastructure/bootstrap/install-ubuntu.sh
bash infrastructure/bootstrap/configure-ubuntu.sh
```

O primeiro comando instala as dependências do host; o segundo valida e sobe
todos os Compose. Consulte [o guia de bootstrap](infrastructure/bootstrap/README.md)
para copiar um `.env` privado, opções de perfis e volumes persistentes.

Para controlar o ciclo de vida depois da instalação, use
`infrastructure/bootstrap/start-jenkins.sh` para iniciar somente o Jenkins ou
`infrastructure/bootstrap/start-environment.sh` para iniciar toda a plataforma
na ordem correta.

O gateway fica restrito a `http://127.0.0.1:18081`; o frontend fica em
`http://127.0.0.1:18080` para desenvolvimento direto, o Jenkins em
`http://127.0.0.1:18082`, o pgAdmin em `http://127.0.0.1:18083` e o serviço de
ingestão em `http://127.0.0.1:18090`. PostgreSQL, Redis e o catálogo não são
publicados diretamente no host.
Para expor a aplicação e os serviços auxiliares, execute
`sudo bash infrastructure/nginx/install-bookrush-vhosts.sh`. O instalador
coloca os módulos em `/etc/nginx/conf.d/`, cria backup, valida a configuração e
recarrega o Nginx somente após aprovação.

Com o modelo Nginx aplicado, todas as requisições seguem para o gateway
containerizado. Ele atende o frontend em `/`, o catálogo em `/api/...` e a
ingestão em `/ingestion/api/...`; o prefixo `/ingestion/` é removido pelo
gateway antes de encaminhar ao serviço interno.

As interfaces OpenAPI são geradas automaticamente pelo Springdoc: catálogo em
`/swagger-ui.html` (especificação `/v3/api-docs`) e ingestão em
`/ingestion-docs/swagger-ui.html` (especificação `/ingestion-docs/v3/api-docs`).
As rotas de documentação são públicas para consulta; endpoints administrativos
continuam protegidos pela segurança de cada serviço.

Antes de subir o Jenkins em Linux, configure `DOCKER_GID` no `.env` com o grupo
do socket Docker: `stat -c '%g' /var/run/docker.sock`.

## Administração do banco

O pgAdmin é publicado pelo Nginx exclusivamente em
`admin-bookrush.jteodoro.tec.br`. O instalador modulariza esse virtual host;
crie antes o usuário da camada adicional de Basic Auth:

```bash
sudo htpasswd -c /etc/nginx/.htpasswd-bookrush-admin seu-usuario-admin
sudo nginx -t && sudo systemctl reload nginx
```

Proteja também o subdomínio com uma Application no Cloudflare Access e use
TLS no origin (modo **Full (strict)**). No pgAdmin, entre com as credenciais
`PGADMIN_*` do `.env` e registre o servidor com host `postgres`, porta `5432`
e as credenciais `POSTGRES_*` do mesmo arquivo.

## Kubernetes

Copie o secret de exemplo e substitua os valores antes do deploy:

```bash
cp infrastructure/kubernetes/base/db-secret.example.yaml infrastructure/kubernetes/base/db-secret.yaml
kubectl apply -k infrastructure/kubernetes/base
```

As imagens padrão são exemplos. O Jenkins substitui as imagens pelos artefatos
publicados. Veja `infrastructure/kubernetes/README.md` para configurar o
registro e o acesso ao cluster.

## Teste de conexão da aplicação

Suba a aplicação e aguarde os checks de saúde (Jenkins é opcional):

```bash
docker compose -f infrastructure/compose.yaml --env-file .env up -d --build --wait
```

Abra `http://127.0.0.1:18080` no servidor ou o domínio configurado no proxy
reverso. O frontend React autentica com Keycloak e consulta o catálogo em
`GET /api/internal/v1/catalog/books`. A busca, a estante local e os detalhes
funcionam diretamente sobre os dados publicados pelo catálogo; a API continua
sendo responsável por autorização. O aplicativo mobile equivalente está em
`mobile/` e pode gerar um APK com Expo.

```bash
curl --fail http://127.0.0.1:18080/api/status
docker compose -f infrastructure/compose.yaml --env-file .env ps
docker compose -f infrastructure/compose.yaml --env-file .env logs --tail=100 catalog-service frontend
```

Resposta esperada: `{"service":"catalog-service","status":"ok","database":"up"}`
(a ordem dos campos pode variar). Redis e pgAdmin sobem junto; esse teste
verifica apenas React, proxy, Java e PostgreSQL. As credenciais locais ficam
no `.env`, ignorado pelo Git. Os testes da API rodam durante o build Java.
Para desenvolver com Vite fora do Docker, `/api` é encaminhado para o gateway
Compose em `http://localhost:18081` (padrão de `frontend/vite.config.ts`). Para
outro destino, defina `BOOKRUSH_API_PROXY_TARGET`.

## Deploy pelo Jenkins

O painel usa `https://jenkins-bookrush.jteodoro.tec.br`. O job `bookrush-deploy`
permite informar a branch e executar build/deploy no Compose deste servidor,
com tentativa de restauração das imagens anteriores em caso de falha.
Veja [instalação e uso do Jenkins](infrastructure/jenkins/README.md).

## Agentes de IA e Beads

O fluxo de desenvolvimento dos agentes está em [AGENTS.md](AGENTS.md).
Use Beads (`bd`) para tarefas e dependências; veja [configuração e uso](docs/beads.md).
Após clonar, instale os hooks que exigem documentação e validam os contratos
Jenkins antes de commits e pushes:

```bash
bash scripts/install-hooks.sh
```

O gate autoritativo também roda no Jenkins; consulte a
[política de documentação](docs/documentation-policy.md).

## Schema PostgreSQL

O catálogo usa migrations Flyway no schema `catalog`, com validação Hibernate.
Veja [documentação do banco](docs/database/README.md) e execute os testes isolados
com `bash scripts/test-database.sh`.

## Arquivos dos livros

Os arquivos ficam no object storage SeaweedFS, acessado por API S3; PostgreSQL
armazena referências e metadados. Configure as variáveis STORAGE_* e
ASSET_ADMIN_TOKEN do .env.example e suba o Compose normalmente. Veja
[documentação de storage](docs/storage/README.md); a suíte completa é
`bash scripts/test-storage.sh`. Todos os buckets começam privados.

## Developer Portal

O [Backstage](backstage/README.md) é o portal oficial de consulta de serviços, APIs,
ADRs e TechDocs. Git continua sendo a fonte canônica; a
[política de documentação](docs/documentation-policy.md) define o fluxo de revisão.

## Console administrativa

O job Jenkins `bookrush-admin-web` valida e empacota a console em uma imagem
independente. Para desenvolvimento local, execute `npm ci && npm run dev` em
`admin-web/`; para o Compose, configure o client público
`labsoft-admin-web` no realm `bookrush-platform` e suba `admin-web`. O gateway
publica a console em `https://bookrush.jteodoro.tec.br/admin/` e a porta
loopback 18084 permanece restrita ao host.
