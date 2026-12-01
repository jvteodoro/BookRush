# Migrations

Flyway no catalog-service é o único mecanismo. Não edite migrations aplicadas; crie nova versão. A inicialização do catálogo executa migração antes do Hibernate. Teste instalação limpa e upgrade em banco descartável. Nunca faça repair sem confrontar DDL e histórico.

V16 cria a extensão `pg_trgm` e índices de busca textual/parcial para obras,
autores e assuntos. A consulta paginada usa esses índices sem alterar o
modelo bibliográfico. A extensão é instalada explicitamente no schema `public`
e os índices usam `public.gin_trgm_ops`, para que os schemas temporários usados
pelos testes de upgrade encontrem o mesmo operador. O índice de texto usa uma
concatenação com `coalesce`, em vez de `concat_ws`, porque expressões de índice
no PostgreSQL precisam ser imutáveis.

V17 cria `catalog.book_review_audit`, o ledger append-only das decisões
editoriais de aprovação e revogação de livros. Cada evento guarda o livro, os
estados anterior e novo, o subject autenticado, motivo opcional e timestamp;
essa tabela sustenta o histórico administrativo e não deve ser apagada quando
uma aprovação for revogada.

## Leitura das categorias

A exibição de categorias reutiliza V14 (`subject`/`book_subject`), sem nova
migration no catálogo. O DTO usa id/nome/esquema e ignora subjects INACTIVE;
`DISTINCT` elimina associações repetidas por fontes diferentes. O E2E de
metadados cobre múltiplas fontes, subject inativo, livro sem categorias, detalhe,
listagem e busca por categoria no PostgreSQL 16 real.

## V18 — identidade das submissões do publicador

Adiciona PUBLISHER_SUBMISSION à constraint de tipos e exige edition_id e um UUID
válido como valor. Os tipos e as regras anteriores permanecem válidos. Não altera
migrations já aplicadas nem reescreve livros existentes. O teste da publicação
valida banco vazio até V17, upgrade V18, preservação de registro anterior e replay.

## V19 — limpeza de avisos de direitos em descrições

`V19__clear_rights_notice_descriptions.sql` define `description = NULL` apenas quando a descrição é
exatamente o aviso de direitos importado do Gutenberg ("Public domain in the USA."). Não altera
nenhuma outra descrição e não toca em metadados de direitos.
