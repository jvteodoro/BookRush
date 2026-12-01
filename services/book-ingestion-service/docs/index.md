# book-ingestion-service

Adquire RDF e EPUB do Gutenberg, persiste snapshots RAW e coordena jobs, normalização TXT e chapters.json.

Leia [arquitetura](architecture/overview.md), [desenvolvimento](development/local-development.md), [API](api.md) e [runbook](operations/runbook.md).

Documentação transversal detalhada: [handbook](https://github.com/jvteodoro/BookRush/tree/main/docs).

## Resiliência do catálogo Gutenberg

Consultas ao catálogo recebem uma única repetição após falha de I/O, com espera
curta. Respostas HTTP não bem-sucedidas e interrupções não são repetidas: a
interrupção restaura o estado da thread e a falha sobe para o workflow de jobs,
que permanece responsável pela política durável de tentativas.

## Assuntos RDF Gutenberg

O parser respeita namespaces e o contexto RDF: idioma vem de dcterms:language, assuntos de dcterms:subject (LCSH ou sem vocabulário declarado) e categorias de pgterms:bookshelf. Classificação LCC, tipo de conteúdo e formatos MIME não são assuntos. Valores XML fragmentados/CDATA são concatenados antes de interpretar título/assunto. Mantém bloqueio de DTD/entidades externas e preferência EPUB sem imagens. O catálogo filtra também representações técnicas já importadas, preservando dados e proveniência.

## Publicação editorial após upload

A ingestão verifica SHA-256 antes de criar a referência canônica do upload.
`POST /api/internal/v1/ingestion/publisher-submissions/{submissionId}/publication`
exige X-BookRush-Ingestion-Token e recebe bookId, reviewId, reviewer e action
PUBLISH/WITHDRAW. Encaminha o comando ao catálogo usando a identidade S2S de
assets existente, sem encaminhar o bearer humano. Retorna 200, 400 ou 401; uma
falha do catálogo não é convertida em aprovação local. A credencial é a mesma
configurada privadamente no publisher; nunca é persistida no livro nem em logs.

## Descrição de livros Gutenberg

A importação Gutenberg não envia sinopse. O aviso de direitos (`dc:rights`, por exemplo
"Public domain in the USA.") fica apenas em `metadata.rights` e não é mais gravado como
`description`. A migração `V19` do catálogo limpa as descrições já gravadas com esse aviso.
