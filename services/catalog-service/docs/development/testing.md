# Testes

Na raiz:

```bash
docker build --target build -t bookrush/catalog-service-test services/catalog-service
docker run --rm bookrush/catalog-service-test mvn -B test
bash scripts/test-storage.sh
```

Integração usa ambiente descartável. Fixtures não são seeds de produção. Testes online controlados exigem autorização operacional e ficam fora da CI padrão.

`-Pintegration-tests verify` usa o banco configurado em DB_HOST/DB_NAME e aplica
as migrations de boot. `PublisherIdentifierMigrationIT` pertence ao cenário
isolado de publicação: só executa com TEST_DATABASE_URL definido, no banco vazio
de fixture/fixture-only provisionado pelo harness de publicação. Não forneça essa
variável para a suíte geral; ela já valida V18 no boot. O Jenkins continua
executando a prova de upgrade V17→V18 explicitamente antes do E2E de publicação.
