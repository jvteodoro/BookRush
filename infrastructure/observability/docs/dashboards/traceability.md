# Rastreabilidade: catálogo de painéis → Grafana

Cada ID do catálogo (`dashboard-panel-catalog.md`) tem destino no Grafana, ou o motivo de não migrar.

| ID | Pergunta do catálogo | Dashboard (uid) | Painel | Status |
|---|---|---|---|---|
| `EX-01` | Visão geral de atividade | bookrush-business-executive | EX-01 Atividade (identidades deduplicadas entre plataformas) | migrado |
| `EX-02` | Funil principal | bookrush-business-executive | EX-02 Funil de recomendação (mesma janela, somas de contagens) | migrado |
| `EX-03` | Saúde do produto | bookrush-business-executive | EX-03 Saúde do produto | migrado |
| `EX-04` | Evolução de engajamento | bookrush-business-executive | EX-04 Engajamento e minutos | migrado |
| `EX-05` | Conteúdo disponível | bookrush-business-executive | EX-05 Conteúdo disponível (snapshot mais recente) | migrado |
| `EX-06` | Comparação período anterior | bookrush-business-executive | Período atual × anterior (EX-06) | migrado |
| `OP-01` | Mapa de disponibilidade | bookrush-operations | OP-01 Disponibilidade dos alvos | migrado |
| `OP-02` | Taxa de requisições | bookrush-operations | Rotas (OP-02, OP-03, OP-04): filtre por serviço; top 10 | reestruturado |
| `OP-03` | Erros HTTP | bookrush-operations | Rotas (OP-02, OP-03, OP-04): filtre por serviço; top 10 | reestruturado |
| `OP-04` | Latência por serviço/rota | bookrush-operations | Rotas (OP-02, OP-03, OP-04): filtre por serviço; top 10 | reestruturado |
| `OP-05` | JVM e containers | bookrush-operations | Contêineres (OP-05) | reestruturado |
| `OP-06` | PostgreSQL | bookrush-operations | Dependências (OP-06 a OP-09) | reestruturado |
| `OP-07` | Redis | bookrush-operations | OP-07 Redis: acertos (%) e evicções/h | migrado |
| `OP-08` | SeaweedFS/S3 | bookrush-operations | OP-08 S3: operações por segundo | migrado |
| `OP-09` | Gateway/Keycloak | bookrush-operations | Dependências (OP-06 a OP-09) | reestruturado |
| `OP-10` | Jenkins e releases | bookrush-operations | Releases e rastreamento (OP-10, OP-11) | reestruturado |
| `OP-11` | Dependency tracing | bookrush-operations | Releases e rastreamento (OP-10, OP-11) | reestruturado |
| `OP-12` | Incidentes/SLO | bookrush-operations | OP-12 Alertas ativos | migrado |
| `PL-01` | Ingestão | bookrush-operations | Pipelines técnicas (PL-01 a PL-06) | reestruturado |
| `PL-02` | Fila de ingestão | bookrush-operations | PL-02 Fila de ingestão por estado | migrado |
| `PL-03` | Pipeline de analytics | bookrush-operations | PL-03 Resultados de analytics | migrado |
| `PL-04` | Tempo por fase | bookrush-operations | PL-04 Latência por fase (p95) | migrado |
| `PL-05` | Erros de analytics | bookrush-operations | PL-05 Falhas de analytics | migrado |
| `PL-06` | Infra ML | bookrush-operations | Pipelines técnicas (PL-01 a PL-06) | reestruturado |
| `PL-07` | Produção de excerpts | bookrush-business-content | PL-07 Produção de trechos (último snapshot) | migrado |
| `PL-08` | Cobertura de corpus | bookrush-business-content | PL-08 Cobertura do corpus (último snapshot) | migrado |
| `PL-09` | Qualidade editorial | bookrush-business-content | PL-09 e PL-10 Qualidade editorial e de importação | migrado |
| `PL-10` | Qualidade de importação | bookrush-business-content | PL-09 e PL-10 Qualidade editorial e de importação | migrado |
| `PL-11` | Frescor e backlog | bookrush-business-content | PL-11 Backlog e frescor (último snapshot por fila) | migrado |
| `GR-01` | Usuários únicos | bookrush-business-growth | GR-01 Usuários únicos (deduplicados entre plataformas) | migrado |
| `GR-02` | Novos e recorrentes | bookrush-business-growth | GR-02 Novos e recorrentes | migrado |
| `GR-03` | Retenção cohorts | bookrush-business-growth | GR-03 Retenção por coorte (só coortes maduras) | migrado |
| `GR-04` | Engajamento de leitores | bookrush-business-growth | GR-04 Engajamento de leitores | migrado |
| `GR-05` | Distribuição de leitura | bookrush-business-growth | GR-05 e GR-06 Progresso e marcos | migrado |
| `GR-06` | Progresso | bookrush-business-growth | GR-05 e GR-06 Progresso e marcos | migrado |
| `GR-07` | Biblioteca | bookrush-business-growth | GR-07 Biblioteca | migrado |
| `GR-08` | Streaks e hábitos | bookrush-business-growth | GR-08 Streaks e hábitos | migrado |
| `GR-09` | Web x Mobile | bookrush-business-growth | GR-09 Web x Mobile | migrado |
| `GR-10` | Top books e idioma | bookrush-business-growth | GR-10 Top obras e idiomas (amostra mínima de 5 leitores) | migrado |
| `FD-01` | Funnel de recomendação | bookrush-business-feed | FD-01 Funil de recomendação (soma de contagens no período) | migrado |
| `FD-02` | CTR viewable→open | bookrush-business-feed | FD-02 e FD-04 Conversão madura por dia | migrado |
| `FD-03` | Dwell de excerpt | bookrush-business-feed | FD-03 Tempo médio de exposição (s) | migrado |
| `FD-04` | Taxa de abertura/leitura | bookrush-business-feed | FD-02 e FD-04 Conversão madura por dia | migrado |
| `FD-05` | Comparação de estratégia | bookrush-business-feed | FD-05 Estratégias (sem inferir causa) | migrado |
| `FD-06` | PFV1 caminhos | bookrush-operations | Feed técnico (FD-06, FD-07, FD-08/12, FD-11) | reestruturado |
| `FD-07` | Performance do ranking | bookrush-operations | Feed técnico (FD-06, FD-07, FD-08/12, FD-11) | reestruturado |
| `FD-08` | Coverage e diversidade | bookrush-operations | Feed técnico (FD-06, FD-07, FD-08/12, FD-11) | reestruturado |
| `FD-09` | Relevância por posição | bookrush-business-feed | FD-09 Relevância por posição (coorte madura) | migrado |
| `FD-10` | Experimentos | bookrush-business-feed | FD-10 Experimentos (sem causalidade sem validação) | migrado |
| `FD-11` | Shadow overlap | bookrush-operations | Feed técnico (FD-06, FD-07, FD-08/12, FD-11) | reestruturado |
| `FD-12` | Qualidade do perfil | bookrush-business-feed | FD-12 Qualidade do perfil | migrado |
| `FD-13` | Livro/excerpt | bookrush-business-feed | FD-13 Obras e trechos (mínimo de 5 leitores) | migrado |
| `SO-01` | Interações sociais | bookrush-business-content | SO-01 Interações sociais | migrado |
| `SO-02` | Engajamento de obras | bookrush-business-content | SO-02 Engajamento por obra | migrado |
| `SO-03` | Moderação | bookrush-business-content | SO-03 e SO-04 Moderação | migrado |
| `SO-04` | Tempo de resolução | bookrush-business-content | SO-03 e SO-04 Moderação | migrado |
| `SO-05` | Funil editorial/publisher | bookrush-business-content | SO-05 Funil editorial por data de submissão | migrado |
| `SO-06` | Desempenho publisher | — | — | mantido no admin-web (fora do escopo; sem endpoint /reporting consumido) |
| `SO-07` | Direitos/licenças | bookrush-business-content | SO-07 Direitos e licenças (último dia) | migrado |
| `DQ-01` | Qualidade dos eventos | bookrush-operations | Dados técnicos (DQ-01, DQ-02, DQ-05, DQ-07) | reestruturado |
| `DQ-02` | Outbox | bookrush-operations | Dados técnicos (DQ-01, DQ-02, DQ-05, DQ-07) | reestruturado |
| `DQ-03` | Atribuição | bookrush-operations | Dados e governança (DQ-03, DQ-04, DQ-06, DQ-08) | reestruturado |
| `DQ-04` | Reconciliação | bookrush-operations | Dados e governança (DQ-03, DQ-04, DQ-06, DQ-08) | reestruturado |
| `DQ-05` | Freshness | bookrush-operations | Dados técnicos (DQ-01, DQ-02, DQ-05, DQ-07) | reestruturado |
| `DQ-06` | Schema/telemetria | bookrush-operations | Dados e governança (DQ-03, DQ-04, DQ-06, DQ-08) | reestruturado |
| `DQ-07` | Observabilidade overhead | bookrush-operations | Dados técnicos (DQ-01, DQ-02, DQ-05, DQ-07) | reestruturado |
| `DQ-08` | Compliance e acesso | bookrush-operations | Dados e governança (DQ-03, DQ-04, DQ-06, DQ-08) | reestruturado |

## Endpoints GET sem consumidor no admin-web

Depois da remoção da camada de dashboards, nenhum endpoint `/api/admin/v1/reporting/*` é chamado pelo admin-web.
Os endpoints e as projeções continuam ativos: alimentam o datasource do Grafana e a auditoria.

- `GET /api/admin/v1/reporting/release-events`
- `GET /api/admin/v1/reporting/export/{dataset}`
- `GET /api/admin/v1/reporting/reader-day`
- `GET /api/admin/v1/reporting/executive-summary`
- `GET /api/admin/v1/reporting/health`
- `GET /api/admin/v1/reporting/feed-daily`
- `GET /api/admin/v1/reporting/recommendation-daily`
- `GET /api/admin/v1/reporting/recommendation-profile-quality-daily`
- `GET /api/admin/v1/reporting/recommendation-quality-daily`
- `GET /api/admin/v1/reporting/recommendation-position-daily`
- `GET /api/admin/v1/reporting/recommendation-position-funnel-daily`
- `GET /api/admin/v1/reporting/excerpt-performance`
- `GET /api/admin/v1/reporting/experiment-daily`
- `GET /api/admin/v1/reporting/quality/access-audit`
- `GET /api/admin/v1/reporting/pipeline`
- `GET /api/admin/v1/reporting/pipeline-phases`
- `GET /api/admin/v1/reporting/editorial-quality-daily`
- `GET /api/admin/v1/reporting/quality/attribution`
- `GET /api/admin/v1/reporting/quality/events`
- `GET /api/admin/v1/reporting/quality/event-schema`
- `GET /api/admin/v1/reporting/quality/reconciliation`
- `GET /api/admin/v1/reporting/reading-daily`
- `GET /api/admin/v1/reporting/reading-progress-daily`
- `GET /api/admin/v1/reporting/library-state`
- `GET /api/admin/v1/reporting/reading-habits-daily`
- `GET /api/admin/v1/reporting/retention-cohort`
- `GET /api/admin/v1/reporting/social-daily`
- `GET /api/admin/v1/reporting/moderation-daily`
- `GET /api/admin/v1/reporting/publisher-workflow-daily`
- `GET /api/admin/v1/reporting/editorial-submission-funnel-daily`
- `GET /api/admin/v1/reporting/rights-daily`
- `GET /api/admin/v1/reporting/rights-status-daily`
- `GET /api/admin/v1/reporting/publisher-daily`
- `GET /api/admin/v1/reporting/book-engagement`
- `GET /api/admin/v1/reporting/book-engagement-trends`
- `GET /api/admin/v1/reporting/content-supply`
- `GET /api/admin/v1/reporting/content-coverage`
- `GET /api/admin/v1/reporting/content-rank-scores`
- `GET /api/admin/v1/reporting/excerpt-production`
- `GET /api/admin/v1/reporting/import-quality-daily`
- `GET /api/admin/v1/reporting/backlog`
- `GET /api/admin/v1/reporting/ingestion-daily`
- `GET /api/admin/v1/reporting/ingestion-queue`

Os POST de `release-events` são usados pelo Jenkins e não entram nesta lista.
