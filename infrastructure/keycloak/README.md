# Keycloak — realms e callbacks

O realm `bookrush-platform` é reconciliado por `infrastructure/keycloak/reconcile.sh`, tanto na
produção quanto no localhost.

## Callbacks locais

O realm aceita os callbacks de login do localhost: Jenkins (`http://127.0.0.1:18082/*`) e Backstage
(`http://localhost:17007/api/auth/oidc/handler/frame`), além dos domínios de produção. O Grafana local usa
`GRAFANA_OIDC_REDIRECT_URI` do `.env`, que o exemplo define com `127.0.0.1:13000`.

O passo que concede papéis ao admin-service roda dentro da rede `bookrush_bookrush` (container Alpine com
`curl` e `jq`), porque o nome `keycloak` só resolve dentro da rede do Docker, e não no host.
