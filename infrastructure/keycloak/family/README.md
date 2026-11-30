
## Cliente de acesso de produto do catálogo

`catalog.fragment.json` define `bookrush-catalog-product-access-s2s`, provisionado por
padrão pelo renderizador (`KEYCLOAK_CATALOG_PRODUCT_ACCESS_CLIENT_ENABLED`, padrão `true`).
O catálogo usa esse cliente para pedir decisões de acesso de produto ao family-service
(`PRODUCT_USE` sobre `CATALOG` e `ASSET`). O segredo não é versionado: o deploy o lê ao vivo
do Keycloak e interrompe a implantação se ele não existir.
