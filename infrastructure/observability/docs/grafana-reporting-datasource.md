# Datasource de relatórios do Grafana

O Grafana lê os KPIs de negócio do schema `reporting` do PostgreSQL pelo datasource
`bookrush-reporting`. A conta é somente leitura e não tem acesso a nenhum outro schema.

## Provisionamento

1. Defina no ambiente protegido (`.env`, nunca versionado): `OBS_GRAFANA_REPORTING_USER` e
   `OBS_GRAFANA_REPORTING_PASSWORD`. Não há valor padrão para a senha.
2. Reconcilie a conta: `bash infrastructure/database/provision-grafana-readonly.sh`.
3. Suba a observabilidade: o Grafana exige as duas variáveis e `POSTGRES_DB`.

## Garantias da conta

- `SELECT` apenas em `reporting`; `behavior`, `catalog`, `reader_state` e demais são negados.
- Transações somente leitura (`default_transaction_read_only = on`).
- `statement_timeout` de 10 segundos e limite de 5 conexões.

## Verificação

- `SELECT` em `reporting` funciona; `SELECT` em `behavior` retorna "permission denied".
- `CREATE TABLE` falha por transação somente leitura.

## Pastas de dashboards

- `dashboards/business/` → pasta Grafana "BookRush · Negócio" (Viewer lê; Editor/Admin editam).
- `dashboards/operations/` → pasta Grafana "BookRush · Operações".

Cada pasta tem um provider próprio em `provisioning/dashboards/dashboards.yml`. O deploy copia a
pasta `infrastructure/observability` inteira para o volume de configuração, com as subpastas.

## Dashboards de negócio

- `business/executive.json` (uid `bookrush-business-executive`): EX-01 a EX-06, além de
  confiabilidade das projeções, funil de recomendação, conteúdo disponível e releases.
- `business/growth.json` (uid `bookrush-business-growth`): GR-01 a GR-10. Retenção mostra
  D1, D7 e D30 apenas para coortes maduras; outras aparecem como "imaturo".

Todo dashboard de negócio mostra no topo a idade da projeção mais antiga; acima de 15 minutos
o valor fica vermelho. Livros e idiomas com menos de 5 leitores distintos são suprimidos.
- `business/feed.json` (uid `bookrush-business-feed`): FD-01 a FD-13 de decisão. A taxa de
  abertura madura usa só dias com 7 dias fechados; estratégias são comparadas sem causalidade.
- `business/content.json` (uid `bookrush-business-content`): PL-07 a PL-11, SO-01 a SO-05 e SO-07.
  Snapshots mostram só o último `collected_at`; contagens aninhadas não são somadas entre linhas.

## Dashboards técnicos

- `operations/operations.json` (uid `bookrush-operations`): visão técnica. Linha de estado no topo
  (disponibilidade, 5xx, alertas, feeds vazios/erro/timeout de `bookrush_feed_requests_total`),
  rotas com `$service` e top 10, 4xx e 5xx separados, dependências, feed, dados, pipelines e os
  relatórios operacionais que o Prometheus não cobre, lidos por SQL do schema `reporting`.
- `operations/diagnostics.json` (uid `bookrush-operations-diagnostics`): JVM, GC, threads,
  p50/p99 por rota e custo do TSDB.


## Screenshots

`infrastructure/observability/docs/dashboards/screenshots/` guarda capturas dos dashboards de
negócio e técnicos, renderizadas no Grafana 11.3 com dados de teste pela role somente leitura.
Os painéis Prometheus aparecem sem dados nessas capturas, porque o ambiente de teste não tem Prometheus.

## Origem dos valores em produção

O pipeline de observabilidade lê `OBS_GRAFANA_REPORTING_USER`, `OBS_GRAFANA_REPORTING_PASSWORD` e
`POSTGRES_DB` do ambiente protegido da aplicação (`/run/bookrush.env`), como o deploy já faz para
os demais segredos. Não há credencial do Jenkins para esse valor. A role é reconciliada no Postgres
de produção com `infrastructure/database/provision-grafana-readonly.sh`.

A validação de compose do pipeline (`scripts/validate-observability-compose.sh`) usa valores de
fixture para as três variáveis, sem tocar nos valores reais.

O dashboard `operations/operations.json` mantém os painéis que o validador de observabilidade exige:
5xx por serviço com guarda de tráfego (OP-03), commits e rollbacks do PostgreSQL (OP-06) e
resultados HTTP do Keycloak (OP-09). O validador aponta para o novo caminho do arquivo.
