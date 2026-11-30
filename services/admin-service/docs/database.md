# Banco

Flyway cria o schema `admin` e a tabela append-only `audit_log`. O serviço é o único escritor desse schema.

A migration V5 também cria o schema de leitura `reporting`, mantido pelo
`ReportingProjection` do admin-service. Ele materializa somente agregados
versionados a partir da fronteira de eventos do behavior-service; não expõe
payloads, subjects ou IDs de entidades na API. Enquanto a população dos eventos
não estiver classificada, os snapshots usam `UNCLASSIFIED` e a API responde
`UNTRUSTED`, nunca `PRODUCT` ou zero implícito.

A V50 permite até 120 caracteres em `reporting.projection_health.definition_version`,
para comportar as definições versionadas e manter isoladas falhas recuperáveis
de uma projeção durante a atualização periódica das demais.

A migration V6 adiciona `reporting.feed_daily`, derivado do ledger de
recomendações e de `behavior.outcome_attribution`, e
`reporting.pipeline_snapshot`, derivado dos estados de jobs e fases do
analytics. Ambos são reprocessáveis por janela e preservam `calculation_version`
e `source_watermark`. Dwell permanece nulo até existir fato validado; o painel
deve mostrá-lo como `NOT_INSTRUMENTED`.

A V7 adiciona `reporting.attribution_daily` e
`reporting.reconciliation_daily`. A primeira conserva a classificação explícita
dos outcomes; a segunda compara IDs de impressão do ledger com a telemetria de
viewability e calcula duplicidades sem apagar o histórico bruto.

A V8 amplia `reporting.reader_day` com `weekly_active_users`,
`monthly_active_users` e `returning_users`. Novos leitores são definidos pelo
primeiro evento significativo observado; WAU/MAU são contagens distintas em
janelas móveis, nunca somas de DAU.

A V9 adiciona `reporting.social_daily` e `reporting.publisher_daily`, derivados
respectivamente dos bounded contexts social e publisher. São agregados de
leitura, com watermark e versão, sem expor subject, texto ou IDs na API.

A V10 adiciona `reporting.content_supply_snapshot` e
`reporting.ingestion_daily`. A primeira mede a oferta efetiva para o feed
(livros ativos, assets disponíveis, assets analisados e excerpts elegíveis ou
rankeados); a segunda preserva o estado operacional da ingestão por dia. Ambas
são rebuildáveis, agregadas, versionadas e mantêm `NO_DATA` quando não há fonte,
sem inventar zeros no frontend.

A V10 adiciona `reporting.daily_identities`, a contagem diária de identidades distintas
deduplicada entre plataformas, usada pelos painéis executivos do Grafana.

