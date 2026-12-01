# Keycloak — realms e callbacks

O realm `bookrush-platform` é reconciliado por `infrastructure/keycloak/reconcile.sh`, tanto na
produção quanto no localhost.

## Callbacks locais

O realm aceita os callbacks de login do localhost: Jenkins (`http://127.0.0.1:18082/*`) e Backstage
(`http://localhost:17007/api/auth/oidc/handler/frame`), além dos domínios de produção. O Grafana local usa
`GRAFANA_OIDC_REDIRECT_URI` do `.env`, que o exemplo define com `127.0.0.1:13000`.

O passo que concede papéis ao admin-service roda dentro da rede `bookrush_bookrush` (container Alpine com
`curl` e `jq`), porque o nome `keycloak` só resolve dentro da rede do Docker, e não no host.

## Autoridade OIDC do frontend

O frontend recebe `VITE_OIDC_AUTHORITY` como argumento de build (compose: `frontend.build.args`). O padrão do compose
é o Keycloak de produção; o `.env.example` define o Keycloak local (`http://localhost:18088/realms/bookrush`).
Uma imagem construída com outro valor redireciona o login para o endereço errado, então reconstrua o frontend ao mudar o `.env`.

## Imagem e flags do Keycloak

Produção usa uma imagem do Keycloak com o provider de perfil de idade (`infrastructure/keycloak/age-provider`).
O exemplo aponta `KEYCLOAK_IMAGE` para `bookrush/keycloak:local`, e o `bookrush-setup.sh` constrói essa imagem antes
de subir o stack. Os flags de sessão, supervisão de leitura, cliente de estado do leitor e perfil de idade ficam
ativos, como na produção; sem eles o realm não tem os escopos `session.view` e `supervision.read`.

## Acesso de produto da comunidade

`COMMUNITY_PRODUCT_ACCESS_ENABLED` é lido por vários serviços com padrões diferentes. O social-service usa
`SOCIAL_COMMUNITY_PRODUCT_ACCESS_ENABLED` (padrão `true`, como na produção), e os demais usam o valor compartilhado (padrão `false`).

Quando o reconcile roda dentro do container do Jenkins, o passo de concessão compartilha os volumes desse container
(`--volumes-from`), como os demais scripts de deploy; no host, monta o repositório diretamente.

O social-service também tem `SOCIAL_COMMUNITY_PRODUCT_ACCESS_ALLOW_INSECURE_HTTP` (padrão `true`), porque fala HTTP interno com o
family-service; os demais serviços mantêm o valor compartilhado (`false`).

## Entrada da aplicação no localhost

A aplicação completa é acessada por `http://localhost:18081` (gateway, que roteia `/api/...` para cada serviço).
A porta `18080` serve somente o frontend, com proxy para o catálogo, e não atende as demais rotas de API. O
realm `bookrush` aceita o callback do `bookrush-web` nas duas origens.

## Administrador da console

`ADMIN_WEB_ADMIN_USERNAME` (padrão `admin`) é o administrador humano da console, no realm `bookrush-platform`, com o
grupo `platform-admins`. Quando `ADMIN_WEB_ADMIN_PASSWORD` está definido, o reconcile cria esse usuário se ele não existir.
Produção não define essa variável no reconcile local; o deploy concede o acesso ao usuário que já existir.

A console administrativa local é acessada por `http://localhost:18081/admin/`; o cliente `labsoft-admin-web` aceita esse
callback no realm `bookrush-platform`.

A rota `/admin` do gateway aceita `localhost` além do domínio de produção, para que a console seja servida na porta
local `18081`. O gateway só é alcançado por essa porta de loopback ou pelo domínio.

As rotas de API administrativa (`/api/admin`, `/api/v1/admin`) e a console (`/admin`) também aceitam `localhost` no gateway local,
pelo mesmo motivo; sem isso a requisição cai numa rota genérica e o token de administrador é recusado.
